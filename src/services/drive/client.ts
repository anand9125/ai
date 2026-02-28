import { google, type drive_v3 } from "googleapis";
import { requireAuthenticatedClient } from "./auth";
import { logger } from "@/lib/logger";
import { DriveError, DriveAuthError } from "@/lib/errors";
import type { DriveFile } from "@/types";

const log = logger.child({ service: "drive-client" });

async function getDrive(): Promise<drive_v3.Drive> {
  const auth = await requireAuthenticatedClient();
  return google.drive({ version: "v3", auth });
}

function wrapDriveError(err: unknown, context: string): never {
  if (err instanceof DriveAuthError) throw err;
  const msg = err instanceof Error ? err.message : String(err);
  if (msg.includes("No access") && msg.includes("refresh token")) {
    log.warn("Drive credentials missing during API call", { context, error: msg });
    throw new DriveAuthError(
      "Google Drive session expired or invalid. Please disconnect and sign in again from the Drive panel."
    );
  }
  throw new DriveError(context, err instanceof Error ? err : undefined);
}

const SUPPORTED_TYPES = [
  "application/vnd.google-apps.document",
  "application/pdf",
  "text/plain",
  "text/markdown",
  "text/csv",
  "application/vnd.google-apps.spreadsheet",
];

export async function listFiles(
  pageToken?: string
): Promise<{ files: DriveFile[]; nextPageToken?: string }> {
  try {
    const drive = await getDrive();
    const mimeQuery = SUPPORTED_TYPES.map((t) => `mimeType='${t}'`).join(" or ");
    const response = await drive.files.list({
      q: `(${mimeQuery}) and trashed=false`,
      fields: "nextPageToken, files(id, name, mimeType, modifiedTime, size)",
      pageSize: 100,
      orderBy: "modifiedTime desc",
      pageToken,
    });

    const files = (response.data.files ?? []) as DriveFile[];
    log.debug("Listed Drive files", { count: files.length, hasMore: !!response.data.nextPageToken });

    return {
      files,
      nextPageToken: response.data.nextPageToken ?? undefined,
    };
  } catch (err) {
    wrapDriveError(err, "Failed to list Drive files");
  }
}

export async function getFileContent(fileId: string, mimeType: string): Promise<string> {
  try {
    const drive = await getDrive();

    if (mimeType === "auto") {
      const meta = await drive.files.get({ fileId, fields: "mimeType" });
      mimeType = meta.data.mimeType ?? "application/octet-stream";
    }

    if (mimeType === "application/vnd.google-apps.document") {
      const response = await drive.files.export({ fileId, mimeType: "text/plain" });
      return response.data as string;
    }

    if (mimeType === "application/vnd.google-apps.spreadsheet") {
      const response = await drive.files.export({ fileId, mimeType: "text/csv" });
      return response.data as string;
    }

    if (mimeType === "application/pdf") {
      const response = await drive.files.get(
        { fileId, alt: "media" },
        { responseType: "arraybuffer" }
      );
      const buffer = Buffer.from(response.data as ArrayBuffer);
      return extractTextFromPDF(buffer);
    }

    const response = await drive.files.get(
      { fileId, alt: "media" },
      { responseType: "text" }
    );
    return response.data as string;
  } catch (err) {
    if (err instanceof DriveAuthError) throw err;
    wrapDriveError(err, `Failed to read file ${fileId}`);
  }
}

function extractTextFromPDF(buffer: Buffer): string {
  const text = buffer.toString("utf-8");
  const extracted = text
    .replace(/[^\x20-\x7E\n\r\t]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (extracted.length < 50) {
    return "[PDF content could not be fully extracted - binary content]";
  }

  return extracted;
}

export async function searchFiles(query: string): Promise<DriveFile[]> {
  try {
    const drive = await getDrive();
    const sanitizedQuery = query.replace(/'/g, "\\'");
    const response = await drive.files.list({
      q: `fullText contains '${sanitizedQuery}' and trashed=false`,
      fields: "files(id, name, mimeType, modifiedTime, size)",
      pageSize: 10,
    });

    return (response.data.files ?? []) as DriveFile[];
  } catch (err) {
    wrapDriveError(err, "Failed to search Drive files");
  }
}
