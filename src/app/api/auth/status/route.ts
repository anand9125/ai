import { getSession } from "@/lib/session";

export async function GET(): Promise<Response> {
  const session = await getSession();
  if (!session) {
    return Response.json({ authenticated: false });
  }
  return Response.json({
    authenticated: true,
    email: session.user.email,
  });
}
