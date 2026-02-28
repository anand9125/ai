import { NextRequest, NextResponse } from "next/server";
import {
  exchangeCodeForTokens,
  saveTokensForUser,
} from "@/services/drive/auth";
import { getAppUrl } from "@/lib/config";
import { prisma } from "@/lib/db";
import { createSession, sessionCookieHeader } from "@/lib/session";

export async function GET(req: NextRequest): Promise<Response> {
  const code = req.nextUrl.searchParams.get("code");

  if (!code) {
    return Response.json({ error: "Missing authorization code" }, { status: 400 });
  }

  try {
    const { tokens, email, name } = await exchangeCodeForTokens(code);

    const user = await prisma.user.upsert({
      where: { email },
      create: { email, name },
      update: { name: name ?? undefined },
    });

    await saveTokensForUser(user.id, tokens);

    const token = await createSession(user.id);
    const cookie = sessionCookieHeader(token);
    const redirect = NextResponse.redirect(`${getAppUrl()}/drive/callback`);
    redirect.cookies.set(cookie.name, cookie.value, {
      httpOnly: cookie.options.httpOnly as boolean,
      secure: cookie.options.secure as boolean,
      sameSite: cookie.options.sameSite as "lax",
      path: cookie.options.path as string,
      maxAge: cookie.options.maxAge as number,
    });
    return redirect;
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : "OAuth callback failed" },
      { status: 500 }
    );
  }
}
