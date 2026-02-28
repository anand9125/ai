import { z } from "zod";

const envSchema = z.object({
  OPENAI_API_KEY: z.string().min(1, "OPENAI_API_KEY is required"),
  SERPER_API_KEY: z.string().min(1, "SERPER_API_KEY is required").optional(),
  DATABASE_URL: z.string().url("DATABASE_URL must be a valid connection string"),
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  GOOGLE_REDIRECT_URI: z.string().url().optional(),
  NEXT_PUBLIC_APP_URL: z.string().url().optional(),
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),

  LLM_MODEL: z.string().default("gpt-4o-mini"),
  LLM_TEMPERATURE: z.coerce.number().min(0).max(2).default(0.3),
  LLM_MAX_TOKENS: z.coerce.number().int().positive().default(4096),
  EMBEDDING_MODEL: z.string().default("text-embedding-3-small"),
  EMBEDDING_BATCH_SIZE: z.coerce.number().int().positive().default(100),

  AGENT_MAX_STEPS: z.coerce.number().int().min(1).max(30).default(10),
  AGENT_STEP_TIMEOUT_MS: z.coerce.number().int().positive().default(30_000),
  AGENT_LLM_RETRY_ATTEMPTS: z.coerce.number().int().min(0).max(5).default(3),

  VECTOR_SIMILARITY_THRESHOLD: z.coerce.number().min(0).max(1).default(0.3),
  VECTOR_DEFAULT_TOP_K: z.coerce.number().int().positive().default(5),
  VECTOR_CHUNK_SIZE: z.coerce.number().int().positive().default(1000),
  VECTOR_CHUNK_OVERLAP: z.coerce.number().int().min(0).default(200),

  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60_000),
  RATE_LIMIT_MAX_REQUESTS: z.coerce.number().int().positive().default(20),

  WEB_SCRAPE_TIMEOUT_MS: z.coerce.number().int().positive().default(15_000),
  WEB_SCRAPE_MAX_LENGTH: z.coerce.number().int().positive().default(8000),
});

export type EnvConfig = z.infer<typeof envSchema>;

let cachedConfig: EnvConfig | null = null;

export function getConfig(): EnvConfig {
  if (cachedConfig) return cachedConfig;

  const result = envSchema.safeParse(process.env);
  if (!result.success) {
    const formatted = result.error.issues
      .map((i) => `  ${i.path.join(".")}: ${i.message}`)
      .join("\n");
    throw new Error(`Invalid environment configuration:\n${formatted}`);
  }

  cachedConfig = result.data;
  return cachedConfig;
}

export function getAppUrl(): string {
  return getConfig().NEXT_PUBLIC_APP_URL ?? "http://localhost:3000";
}

export function getRedirectUri(): string {
  return (
    getConfig().GOOGLE_REDIRECT_URI ??
    `${getAppUrl()}/api/drive/callback`
  );
}

export function isDev(): boolean {
  return getConfig().NODE_ENV === "development";
}

export function isProd(): boolean {
  return getConfig().NODE_ENV === "production";
}
