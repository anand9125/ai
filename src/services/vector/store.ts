import { createEmbedding, createEmbeddings } from "@/services/llm/client";
import { chunkText, generateId } from "@/lib/utils";
import { getConfig } from "@/lib/config";
import { logger } from "@/lib/logger";
import { VectorStoreError } from "@/lib/errors";
import type {
  VectorDocument,
  VectorSearchResult,
  VectorSearchOptions,
  VectorStoreStats,
} from "@/types";
import fs from "fs/promises";
import path from "path";

// ── Vector Store Interface ──────────────────────────────────────────────

export interface IVectorStore {
  addDocuments(
    items: { content: string; metadata: Record<string, string> }[]
  ): Promise<string[]>;
  search(query: string, options?: VectorSearchOptions): Promise<VectorSearchResult[]>;
  ingestText(
    text: string,
    metadata: Record<string, string>,
    chunkSize?: number,
    overlap?: number
  ): Promise<number>;
  getStats(): Promise<VectorStoreStats>;
  hasDocumentsFromSource(sourceId: string): Promise<boolean>;
  deleteBySource(sourceId: string): Promise<number>;
}

// ── Cosine Similarity ───────────────────────────────────────────────────

function cosineSimilarity(a: number[], b: number[]): number {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i]! * b[i]!;
    normA += a[i]! * a[i]!;
    normB += b[i]! * b[i]!;
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : dot / denom;
}

// ── Query Cache ─────────────────────────────────────────────────────────

interface CacheEntry {
  results: VectorSearchResult[];
  timestamp: number;
}

class QueryCache {
  private cache = new Map<string, CacheEntry>();
  private readonly ttlMs: number;
  private readonly maxSize: number;

  constructor(ttlMs = 60_000, maxSize = 100) {
    this.ttlMs = ttlMs;
    this.maxSize = maxSize;
  }

  get(key: string): VectorSearchResult[] | null {
    const entry = this.cache.get(key);
    if (!entry) return null;
    if (Date.now() - entry.timestamp > this.ttlMs) {
      this.cache.delete(key);
      return null;
    }
    return entry.results;
  }

  set(key: string, results: VectorSearchResult[]): void {
    if (this.cache.size >= this.maxSize) {
      const oldest = this.cache.keys().next().value as string;
      this.cache.delete(oldest);
    }
    this.cache.set(key, { results, timestamp: Date.now() });
  }

  invalidate(): void {
    this.cache.clear();
  }
}

// ── File-Persisted Vector Store ─────────────────────────────────────────

const VECTORS_DIR = path.join(process.cwd(), ".data", "vectors");

/** Sanitize userId for use in file path (prevent path traversal). */
function sanitizeUserId(userId: string): string {
  if (!userId || !/^[a-zA-Z0-9_-]+$/.test(userId)) {
    throw new VectorStoreError("Invalid userId for vector store");
  }
  return userId;
}

export function getStorePath(userId: string): string {
  return path.join(VECTORS_DIR, `${sanitizeUserId(userId)}.json`);
}

export function getVectorStore(userId: string): IVectorStore {
  return new FileVectorStore(getStorePath(userId));
}

class FileVectorStore implements IVectorStore {
  private readonly storePath: string;
  private documents: VectorDocument[] = [];
  private loaded = false;
  private readonly queryCache = new QueryCache();
  private readonly log = logger.child({ service: "vector-store" });

  constructor(storePath: string) {
    this.storePath = storePath;
  }

  private async ensureLoaded(): Promise<void> {
    if (this.loaded) return;
    try {
      const raw = await fs.readFile(this.storePath, "utf-8");
      this.documents = JSON.parse(raw) as VectorDocument[];
      this.log.info("Vector store loaded", { path: this.storePath, documents: this.documents.length });
    } catch {
      this.documents = [];
      this.log.info("Vector store initialized empty", { path: this.storePath });
    }
    this.loaded = true;
  }

  private async persist(): Promise<void> {
    try {
      await fs.mkdir(path.dirname(this.storePath), { recursive: true });
      await fs.writeFile(this.storePath, JSON.stringify(this.documents));
    } catch (err) {
      throw new VectorStoreError(
        "Failed to persist vector store",
        err instanceof Error ? err : undefined
      );
    }
  }

  async addDocuments(
    items: { content: string; metadata: Record<string, string> }[]
  ): Promise<string[]> {
    await this.ensureLoaded();

    const texts = items.map((i) => i.content);
    const embeddings = await createEmbeddings(texts);

    const ids: string[] = [];
    for (let i = 0; i < items.length; i++) {
      const doc: VectorDocument = {
        id: generateId(),
        content: items[i]!.content,
        embedding: embeddings[i]!,
        metadata: items[i]!.metadata,
        createdAt: Date.now(),
      };
      this.documents.push(doc);
      ids.push(doc.id);
    }

    await this.persist();
    this.queryCache.invalidate();

    this.log.debug("Documents added", { count: items.length });
    return ids;
  }

  async search(
    query: string,
    options: VectorSearchOptions = {}
  ): Promise<VectorSearchResult[]> {
    await this.ensureLoaded();

    const config = getConfig();
    const topK = options.topK ?? config.VECTOR_DEFAULT_TOP_K;
    const threshold = options.threshold ?? config.VECTOR_SIMILARITY_THRESHOLD;
    const metadataFilter = options.metadataFilter;

    const cacheKey = JSON.stringify({ query, topK, threshold, metadataFilter });
    const cached = this.queryCache.get(cacheKey);
    if (cached) {
      this.log.debug("Query cache hit", { query: query.slice(0, 50) });
      return cached;
    }

    if (this.documents.length === 0) return [];

    const queryEmbedding = await createEmbedding(query);

    let candidates = this.documents;
    if (metadataFilter) {
      candidates = candidates.filter((doc) =>
        Object.entries(metadataFilter).every(
          ([key, value]) => doc.metadata[key] === value
        )
      );
    }

    const scored = candidates.map((doc) => ({
      document: doc,
      score: cosineSimilarity(queryEmbedding, doc.embedding),
    }));

    scored.sort((a, b) => b.score - a.score);
    const results = scored.slice(0, topK).filter((r) => r.score > threshold);

    this.queryCache.set(cacheKey, results);
    this.log.debug("Vector search completed", {
      query: query.slice(0, 50),
      candidates: candidates.length,
      results: results.length,
    });

    return results;
  }

  async ingestText(
    text: string,
    metadata: Record<string, string>,
    chunkSize?: number,
    overlap?: number
  ): Promise<number> {
    const config = getConfig();
    const chunks = chunkText(
      text,
      chunkSize ?? config.VECTOR_CHUNK_SIZE,
      overlap ?? config.VECTOR_CHUNK_OVERLAP
    );

    const items = chunks.map((chunk, i) => ({
      content: chunk,
      metadata: { ...metadata, chunkIndex: String(i) },
    }));

    await this.addDocuments(items);
    return chunks.length;
  }

  async getStats(): Promise<VectorStoreStats> {
    await this.ensureLoaded();
    const sources: Record<string, number> = {};
    for (const doc of this.documents) {
      const source = doc.metadata.source ?? "unknown";
      sources[source] = (sources[source] ?? 0) + 1;
    }
    return { totalDocuments: this.documents.length, sources };
  }

  async hasDocumentsFromSource(sourceId: string): Promise<boolean> {
    await this.ensureLoaded();
    return this.documents.some((d) => d.metadata.fileId === sourceId);
  }

  async deleteBySource(sourceId: string): Promise<number> {
    await this.ensureLoaded();
    const before = this.documents.length;
    this.documents = this.documents.filter((d) => d.metadata.fileId !== sourceId);
    const deleted = before - this.documents.length;

    if (deleted > 0) {
      await this.persist();
      this.queryCache.invalidate();
      this.log.debug("Documents deleted", { sourceId, deleted });
    }

    return deleted;
  }
}
