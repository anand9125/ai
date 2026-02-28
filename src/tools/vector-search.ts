import { z } from "zod";
import { getVectorStore } from "@/services/vector/store";
import { getRequestUserId } from "@/lib/request-context";
import { logger } from "@/lib/logger";
import { ToolValidationError } from "@/lib/errors";
import type { ToolDefinition, ToolResult } from "@/types";

const inputSchema = z.object({
  query: z.string().min(1, "Search query is required"),
  topK: z.coerce.number().int().min(1).max(20).default(5),
});

const log = logger.child({ tool: "vector_search" });

async function execute(args: Record<string, unknown>): Promise<ToolResult> {
  const parsed = inputSchema.safeParse(args);
  if (!parsed.success) {
    const msg = parsed.error.issues.map((i) => i.message).join("; ");
    throw new ToolValidationError("vector_search", msg);
  }

  const userId = getRequestUserId();
  if (!userId) {
    return {
      success: false,
      data: null,
      error: "Not authenticated. Vector search is only available for signed-in users.",
    };
  }

  const vectorStore = getVectorStore(userId);
  const { query, topK } = parsed.data;
  const start = Date.now();
  log.debug("Executing vector search", { userId, query: query.slice(0, 80), topK });

  try {
    const results = await vectorStore.search(query, { topK });

    if (results.length === 0) {
      return {
        success: true,
        data: {
          results: [],
          query,
          message: "No relevant documents found. Drive files may not be ingested yet.",
        },
      };
    }

    const formatted = results.map((r) => ({
      content: r.document.content,
      score: Math.round(r.score * 100) / 100,
      source: r.document.metadata.fileName ?? r.document.metadata.source ?? "unknown",
      fileId: r.document.metadata.fileId,
      chunkIndex: r.document.metadata.chunkIndex,
    }));

    log.debug("Vector search completed", {
      query: query.slice(0, 80),
      results: formatted.length,
      durationMs: Date.now() - start,
    });

    return { success: true, data: { results: formatted, query } };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Unknown error";
    log.error("Vector search failed", { query, error: msg });
    return { success: false, data: null, error: `Vector search failed: ${msg}` };
  }
}

export const vectorSearchTool: ToolDefinition = {
  name: "vector_search",
  description:
    "Search through ingested Google Drive documents using semantic similarity. Finds relevant passages even when exact keywords don't match. Use for conceptual or meaning-based queries over the user's documents.",
  parameters: {
    query: { type: "string", description: "The semantic search query", required: true },
    topK: { type: "number", description: "Number of results to return (default: 5)" },
  },
  execute,
};
