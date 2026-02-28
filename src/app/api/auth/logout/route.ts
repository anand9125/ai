import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { disconnect } from "@/services/drive/auth";
import { getSession, deleteSession, SESSION_COOKIE_NAME } from "@/lib/session";

export async function POST(): Promise<Response> {
  try {
    const cookieStore = await cookies();
    const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
    if (token) {
      const session = await getSession();
      if (session) await disconnect(session.userId);
      await deleteSession(token);
    }
    const res = NextResponse.json({ success: true });
    res.cookies.set(SESSION_COOKIE_NAME, "", {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: 0,
    });
    return res;
  } catch {
    return NextResponse.json({ success: false, error: "Failed to log out" }, { status: 500 });
  }
}
