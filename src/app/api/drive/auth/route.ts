import { getAuthUrl } from "@/services/drive/auth";

export async function GET(): Promise<Response> {
  try {
    const url = getAuthUrl();
    return Response.json({ url });
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : "Failed to generate auth URL" },
      { status: 500 }
    );
  }
}
