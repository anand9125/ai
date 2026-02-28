import { z } from "zod";
import { searchFiles, getFileContent, listFiles } from "@/services/drive/client";
import { isConnected } from "@/services/drive/auth";
import { logger } from "@/lib/logger";
import { ToolValidationError } from "@/lib/errors";
import { truncate } from "@/lib/utils";
import type { ToolDefinition, ToolResult } from "@/types";

const inputSchema = z.object({
  query: z.string().default(""),
  fileId: z.string().optional(),
  offset: z.coerce.number().int().min(0).default(0),
  limit: z.coerce.number().int().min(1).max(20).default(10),
});

const log = logger.child({ tool: "drive_search" });

async function execute(args: Record<string, unknown>): Promise<ToolResult> {
  const parsed = inputSchema.safeParse(args);
  if (!parsed.success) {
    const msg = parsed.error.issues.map((i) => i.message).join("; ");
    throw new ToolValidationError("drive_search", msg);
  }

  const { query: rawQuery, fileId, offset, limit } = parsed.data;
  const query = rawQuery.trim();

  const connected = await isConnected();
  if (!connected) {
    return {
      success: false,
      data: null,
      error: "Google Drive is not connected. Ask the user to connect their Drive first.",
    };
  }

  const start = Date.now();

  if (fileId) {
    log.debug("Reading single Drive file", { fileId });
    try {
      const content = await getFileContent(fileId, "auto");
      return {
        success: true,
        data: {
          fileId,
          content: truncate(content, 8000),
          fullLength: content.length,
        },
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Unknown error";
      return { success: false, data: null, error: `Failed to read file: ${msg}` };
    }
  }

  log.debug("Searching Drive", { query: query || "(recent files)", offset, limit });

  try {
    let allFiles;
    if (query) {
      allFiles = await searchFiles(query);
    } else {
      const pages = [];
      let pageToken: string | undefined;
      do {
        const result = await listFiles(pageToken);
        pages.push(...result.files);
        pageToken = result.nextPageToken;
      } while (pageToken && pages.length < 200);
      allFiles = pages;
    }

    const totalFiles = allFiles.length;

    if (totalFiles === 0) {
      return {
        success: true,
        data: { results: [], query: query || "(all files)", totalFiles: 0, message: "No files found" },
      };
    }

    const paged = allFiles.slice(offset, offset + limit);
    const results = [];

    for (const file of paged) {
      try {
        const content = await getFileContent(file.id, file.mimeType);
        results.push({
          fileName: file.name,
          fileId: file.id,
          mimeType: file.mimeType,
          content: truncate(content, 4000),
          modifiedTime: file.modifiedTime,
        });
      } catch {
        results.push({
          fileName: file.name,
          fileId: file.id,
          error: "Could not read file content",
        });
      }
    }

    log.debug("Drive search completed", {
      query: query || "(all files)",
      results: results.length,
      totalFiles,
      durationMs: Date.now() - start,
    });

    return {
      success: true,
      data: {
        results,
        query: query || "(all files)",
        totalFiles,
        offset,
        limit,
        hasMore: offset + limit < totalFiles,
      },
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Unknown error";
    log.error("Drive search failed", { query, error: msg });
    return { success: false, data: null, error: `Drive search failed: ${msg}` };
  }
}

export const driveSearchTool: ToolDefinition = {
  name: "drive_search",
  description:
    "Search the user's connected Google Drive for documents. Returns file names, IDs, and content. Supports pagination via offset/limit to iterate through all files. Use fileId to read a specific file's full content.",
  parameters: {
    query: {
      type: "string",
      description:
        "Search query for Google Drive files. Use empty string to list all files.",
      required: false,
    },
    fileId: {
      type: "string",
      description:
        "If provided, reads this specific file's content directly (ignores query/offset/limit).",
      required: false,
    },
    offset: {
      type: "number",
      description:
        "Skip the first N files in results. Use with limit to paginate through all files (default: 0).",
      required: false,
    },
    limit: {
      type: "number",
      description:
        "Max number of files to return per call, 1-20 (default: 10).",
      required: false,
    },
  },
  execute,
};
