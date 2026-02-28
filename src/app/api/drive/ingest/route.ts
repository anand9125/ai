import { NextRequest } from "next/server";
import { requireSession } from "@/lib/session";
import { runWithRequestUserIdAsync } from "@/lib/request-context";
import { isConnected } from "@/services/drive/auth";
import { ingestAllFiles } from "@/services/drive/ingest";
import { ingestRequestSchema } from "@/types";
import {
  withRequestLog,
  parseBody,
  createSSEStream,
  sseResponse,
} from "@/lib/api-utils";

export const maxDuration = 300;

export async function POST(req: NextRequest): Promise<Response> {
  return withRequestLog(req, async (_req, requestId) => {
    const session = await requireSession().catch(() => null);
    if (!session) {
      return Response.json({ error: "Not authenticated" }, { status: 401 });
    }

    const connected = await runWithRequestUserIdAsync(session.userId, () => isConnected());
    if (!connected) {
      return Response.json({ error: "Not connected to Google Drive" }, { status: 401 });
    }

    const parsed = await parseBody(_req, ingestRequestSchema);
    if (parsed.error) return parsed.error;

    const { incremental } = parsed.data;
    const { stream, send, close } = createSSEStream();

    void runWithRequestUserIdAsync(session.userId, async () => {
      try {
        const result = await ingestAllFiles(
          session.userId,
          (progress) => {
            send({ type: "progress", ...progress });
          },
          incremental
        );

        send({ type: "complete", ...result });
      } catch (err) {
        send({
          type: "error",
          error: err instanceof Error ? err.message : "Ingestion failed",
        });
      } finally {
        close();
      }
    });

    return sseResponse(stream, { "X-Request-Id": requestId });
  });
}
