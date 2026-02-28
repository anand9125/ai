import { google } from "googleapis";
import { getConfig, getRedirectUri } from "@/lib/config";
import { logger } from "@/lib/logger";
import { DriveAuthError } from "@/lib/errors";
import { prisma } from "@/lib/db";
import { getRequestUserId } from "@/lib/request-context";

const log = logger.child({ service: "drive-auth" });

const SCOPES = [
  "https://www.googleapis.com/auth/drive.readonly",
  "https://www.googleapis.com/auth/userinfo.email",
  "https://www.googleapis.com/auth/userinfo.profile",
];

const GOOGLE_PROVIDER = "google";

function createOAuth2Client() {
  const config = getConfig();
  return new google.auth.OAuth2(
    config.GOOGLE_CLIENT_ID,
    config.GOOGLE_CLIENT_SECRET,
    getRedirectUri()
  );
}

export function getAuthUrl(): string {
  const client = createOAuth2Client();
  return client.generateAuthUrl({
    access_type: "offline",
    scope: SCOPES,
    prompt: "consent",
  });
}

export interface ExchangeResult {
  tokens: {
    access_token?: string | null;
    refresh_token?: string | null;
    expiry_date?: number | null;
  };
  email: string;
  name: string | null;
}

export async function exchangeCodeForTokens(code: string): Promise<ExchangeResult> {
  const client = createOAuth2Client();
  const { tokens } = await client.getToken(code);

  if (!tokens.access_token && !tokens.refresh_token) {
    throw new Error("Google did not return access or refresh token. Try disconnecting and signing in again.");
  }
  client.setCredentials(tokens);

  const oauth2 = google.oauth2({ version: "v2", auth: client });
  const { data } = await oauth2.userinfo.get();
  return {
    tokens: {
      access_token: tokens.access_token ?? null,
      refresh_token: tokens.refresh_token ?? null,
      expiry_date: tokens.expiry_date ?? null,
    },
    email: data.email ?? "",
    name: data.name ?? null,
  };
}

export async function saveTokensForUser(
  userId: string,
  tokens: { access_token?: string | null; refresh_token?: string | null; expiry_date?: number | null }
): Promise<void> {
  const expiresAt = tokens.expiry_date ? Math.floor(tokens.expiry_date / 1000) : null;
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { email: true } });
  if (!user) return;

  const existing = await prisma.account.findUnique({
    where: {
      provider_providerAccountId: { provider: GOOGLE_PROVIDER, providerAccountId: user.email },
    },
    select: { refreshToken: true },
  });

  await prisma.account.upsert({
    where: {
      provider_providerAccountId: { provider: GOOGLE_PROVIDER, providerAccountId: user.email },
    },
    create: {
      userId,
      provider: GOOGLE_PROVIDER,
      providerAccountId: user.email,
      accessToken: tokens.access_token ?? null,
      refreshToken: tokens.refresh_token ?? null,
      expiresAt,
    },
    update: {
      accessToken: tokens.access_token ?? undefined,
      refreshToken: tokens.refresh_token !== undefined && tokens.refresh_token !== null
        ? tokens.refresh_token
        : existing?.refreshToken ?? undefined,
      expiresAt,
    },
  });
  log.info("Drive tokens saved for user", { userId });
}

export async function getAuthenticatedClient(userId?: string): Promise<InstanceType<
  typeof google.auth.OAuth2
> | null> {
  const uid = userId ?? getRequestUserId();
  if (!uid) return null;

  const account = await prisma.account.findFirst({
    where: { userId: uid, provider: GOOGLE_PROVIDER },
  });

  if (!account) return null;

  const accessToken =
    account.accessToken != null && String(account.accessToken).trim() !== ""
      ? String(account.accessToken).trim()
      : null;
  const refreshToken =
    account.refreshToken != null && String(account.refreshToken).trim() !== ""
      ? String(account.refreshToken).trim()
      : null;

  if (!accessToken && !refreshToken) {
    log.warn("Account has no valid tokens", { userId: uid });
    return null;
  }

  const client = createOAuth2Client();

  const expiryDateMs = account.expiresAt != null && account.expiresAt > 0 ? account.expiresAt * 1000 : 0;

  const credentials: { access_token?: string; refresh_token?: string; expiry_date?: number } = {};
  if (accessToken) credentials.access_token = accessToken;
  if (refreshToken) credentials.refresh_token = refreshToken;
  if (expiryDateMs > 0) credentials.expiry_date = expiryDateMs;

  client.setCredentials(credentials);

  const needsRefresh =
    (!credentials.access_token || (expiryDateMs > 0 && expiryDateMs < Date.now() + 60_000)) &&
    credentials.refresh_token;

  if (needsRefresh) {
    try {
      log.debug("Refreshing Drive token", { userId: uid });
      const { credentials: newCreds } = await client.refreshAccessToken();
      const nextExpiry =
        newCreds.expiry_date != null ? Math.floor(Number(newCreds.expiry_date) / 1000) : null;
      await prisma.account.update({
        where: { id: account.id },
        data: {
          accessToken: newCreds.access_token ?? undefined,
          refreshToken: newCreds.refresh_token ?? refreshToken ?? undefined,
          expiresAt: nextExpiry,
        },
      });
      client.setCredentials(newCreds);
      log.info("Drive token refreshed", { userId: uid });
    } catch (err) {
      log.warn("Drive token refresh failed", { userId: uid, err });
      return null;
    }
  }

  const creds = client.credentials as { access_token?: string; refresh_token?: string };
  if (!creds.access_token && !creds.refresh_token) {
    log.warn("Client has no credentials after setup", { userId: uid });
    return null;
  }

  return client;
}

export async function requireAuthenticatedClient(userId?: string): Promise<
  InstanceType<typeof google.auth.OAuth2>
> {
  const client = await getAuthenticatedClient(userId);
  if (!client) throw new DriveAuthError();
  return client;
}

export async function isConnected(userId?: string): Promise<boolean> {
  const uid = userId ?? getRequestUserId();
  if (!uid) return false;
  const client = await getAuthenticatedClient(uid);
  return client !== null;
}

export async function disconnect(userId: string): Promise<void> {
  await prisma.account.deleteMany({
    where: { userId, provider: GOOGLE_PROVIDER },
  });
  log.info("Drive disconnected", { userId });
}
