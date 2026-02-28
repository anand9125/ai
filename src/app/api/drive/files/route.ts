import { requireSession } from "@/lib/session";
import { runWithRequestUserIdAsync } from "@/lib/request-context";
import { isConnected } from "@/services/drive/auth";
import { listFiles } from "@/services/drive/client";

export async function GET(): Promise<Response> {
  const session = await requireSession().catch(() => null);
  if (!session) {
    return Response.json({ error: "Not authenticated" }, { status: 401 });
  }

  try {
    const connected = await runWithRequestUserIdAsync(session.userId, () => isConnected());
    if (!connected) {
      return Response.json({ error: "Not connected to Google Drive" }, { status: 401 });
    }

    const result = await runWithRequestUserIdAsync(session.userId, () => listFiles());
    return Response.json({ files: result.files });
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : "Failed to list files" },
      { status: 500 }
    );
  }
}
