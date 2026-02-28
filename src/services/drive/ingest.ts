import { listFiles, getFileContent } from "./client";
import { getVectorStore } from "@/services/vector/store";
import { logger } from "@/lib/logger";
import { toErrorMessage } from "@/lib/errors";
import type { DriveFile, IngestProgress } from "@/types";

const log = logger.child({ service: "drive-ingest" });

export async function ingestAllFiles(
  userId: string,
  onProgress?: (progress: IngestProgress) => void,
  incremental = true
): Promise<IngestProgress> {
  const vectorStore = getVectorStore(userId);
  const allFiles: DriveFile[] = [];
  let pageToken: string | undefined;

  do {
    const result = await listFiles(pageToken);
    allFiles.push(...result.files);
    pageToken = result.nextPageToken;
  } while (pageToken);

  log.info("Starting file ingestion", { userId, total: allFiles.length, incremental });

  const progress: IngestProgress = {
    total: allFiles.length,
    processed: 0,
    errors: [],
  };

  for (const file of allFiles) {
    progress.current = file.name;
    onProgress?.(progress);

    try {
      if (incremental && (await vectorStore.hasDocumentsFromSource(file.id))) {
        progress.processed++;
        continue;
      }

      await vectorStore.deleteBySource(file.id);

      const content = await getFileContent(file.id, file.mimeType);

      if (content.length < 10) {
        progress.processed++;
        continue;
      }

      const chunks = await vectorStore.ingestText(content, {
        source: "google-drive",
        fileId: file.id,
        fileName: file.name,
        mimeType: file.mimeType,
        modifiedTime: file.modifiedTime,
      });

      log.debug("File ingested", { file: file.name, chunks });
      progress.processed++;
    } catch (err) {
      const errorMsg = toErrorMessage(err);
      progress.errors.push({ file: file.name, error: errorMsg });
      progress.processed++;
      log.warn("File ingestion failed", { file: file.name, error: errorMsg });
    }

    onProgress?.(progress);
  }

  progress.current = undefined;
  log.info("Ingestion complete", {
    userId,
    processed: progress.processed,
    errors: progress.errors.length,
  });

  return progress;
}

export async function ingestSingleFile(userId: string, file: DriveFile): Promise<number> {
  const vectorStore = getVectorStore(userId);
  await vectorStore.deleteBySource(file.id);

  const content = await getFileContent(file.id, file.mimeType);
  if (content.length < 10) return 0;

  return vectorStore.ingestText(content, {
    source: "google-drive",
    fileId: file.id,
    fileName: file.name,
    mimeType: file.mimeType,
    modifiedTime: file.modifiedTime,
  });
}
