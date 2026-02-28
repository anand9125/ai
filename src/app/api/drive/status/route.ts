import { requireSession } from "@/lib/session";
import { runWithRequestUserIdAsync } from "@/lib/request-context";
import { isConnected } from "@/services/drive/auth";
import { getVectorStore } from "@/services/vector/store";

export async function GET(): Promise<Response> {
  const session = await requireSession().catch(() => null);
  if (!session) {
    return Response.json({ error: "Not authenticated" }, { status: 401 });
  }

  try {
    const connected = await runWithRequestUserIdAsync(session.userId, () => isConnected());
    const email = connected ? session.user.email : null;
    const stats = await getVectorStore(session.userId).getStats();

    return Response.json({ connected, email, vectorStore: stats });
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : "Failed to get status" },
      { status: 500 }
    );
  }
}
