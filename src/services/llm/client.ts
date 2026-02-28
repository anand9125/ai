import OpenAI from "openai";
import type { ChatCompletionMessageParam } from "openai/resources/chat/completions";
import { type ZodType } from "zod";
import { getConfig } from "@/lib/config";
import { logger } from "@/lib/logger";
import { LLMError, LLMRateLimitError, LLMParseError, toErrorMessage } from "@/lib/errors";

// ── Client Singleton ────────────────────────────────────────────────────

let client: OpenAI | null = null;

function getClient(): OpenAI {
  if (!client) {
    client = new OpenAI({ apiKey: getConfig().OPENAI_API_KEY });
  }
  return client;
}

// ── Circuit Breaker ─────────────────────────────────────────────────────

interface CircuitBreakerState {
  failures: number;
  lastFailure: number;
  isOpen: boolean;
}

const circuitBreaker: CircuitBreakerState = {
  failures: 0,
  lastFailure: 0,
  isOpen: false,
};

const CIRCUIT_BREAKER_THRESHOLD = 5;
const CIRCUIT_BREAKER_RESET_MS = 60_000;

function checkCircuitBreaker(): void {
  if (!circuitBreaker.isOpen) return;

  if (Date.now() - circuitBreaker.lastFailure > CIRCUIT_BREAKER_RESET_MS) {
    circuitBreaker.isOpen = false;
    circuitBreaker.failures = 0;
    logger.info("LLM circuit breaker reset");
    return;
  }

  throw new LLMError("LLM service circuit breaker is open — too many recent failures");
}

function recordSuccess(): void {
  circuitBreaker.failures = 0;
  circuitBreaker.isOpen = false;
}

function recordFailure(): void {
  circuitBreaker.failures++;
  circuitBreaker.lastFailure = Date.now();

  if (circuitBreaker.failures >= CIRCUIT_BREAKER_THRESHOLD) {
    circuitBreaker.isOpen = true;
    logger.error("LLM circuit breaker opened", { failures: circuitBreaker.failures });
  }
}

// ── Retry Logic ─────────────────────────────────────────────────────────

async function withRetry<T>(
  fn: () => Promise<T>,
  maxAttempts: number,
  label: string
): Promise<T> {
  let lastError: Error | undefined;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      checkCircuitBreaker();
      const result = await fn();
      recordSuccess();
      return result;
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(toErrorMessage(err));

      if (err instanceof LLMRateLimitError) {
        const delay = err.retryAfterMs || 2 ** attempt * 1000;
        logger.warn(`LLM rate limited, retrying in ${delay}ms`, { attempt, label });
        await sleep(delay);
        continue;
      }

      recordFailure();

      if (attempt < maxAttempts) {
        const delay = 2 ** attempt * 500;
        logger.warn(`LLM call failed, retrying in ${delay}ms`, {
          attempt,
          label,
          error: lastError.message,
        });
        await sleep(delay);
      }
    }
  }

  throw new LLMError(`${label} failed after ${maxAttempts} attempts`, { cause: lastError });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// ── Types ───────────────────────────────────────────────────────────────

export interface ChatOptions {
  messages: ChatCompletionMessageParam[];
  model?: string;
  temperature?: number;
  maxTokens?: number;
  responseFormat?: "text" | "json_object";
}

export interface LLMUsage {
  promptTokens: number;
  completionTokens: number;
}

export interface ChatResult {
  content: string;
  usage: LLMUsage;
}

// ── Chat Completion ─────────────────────────────────────────────────────

export async function chat(options: ChatOptions): Promise<ChatResult> {
  const config = getConfig();
  const maxAttempts = config.AGENT_LLM_RETRY_ATTEMPTS;

  return withRetry(async () => {
    const start = Date.now();
    const model = options.model ?? config.LLM_MODEL;

    const response = await getClient().chat.completions.create({
      model,
      messages: options.messages,
      temperature: options.temperature ?? config.LLM_TEMPERATURE,
      max_tokens: options.maxTokens ?? config.LLM_MAX_TOKENS,
      ...(options.responseFormat === "json_object" && {
        response_format: { type: "json_object" },
      }),
    });

    const content = response.choices[0]?.message?.content ?? "";
    const raw = response.usage;
    const usage: LLMUsage = {
      promptTokens: raw?.prompt_tokens ?? 0,
      completionTokens: raw?.completion_tokens ?? 0,
    };

    logger.debug("LLM chat completion", {
      model,
      durationMs: Date.now() - start,
      ...usage,
    });

    return { content, usage };
  }, maxAttempts, "chat");
}

// ── Structured JSON Output ──────────────────────────────────────────────

export interface ChatJSONResult<T> {
  data: T;
  usage: LLMUsage;
}

export async function chatJSON<T>(
  options: ChatOptions,
  schema?: ZodType<T>
): Promise<ChatJSONResult<T>> {
  const { content: raw, usage } = await chat({ ...options, responseFormat: "json_object" });

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new LLMParseError("LLM returned invalid JSON", raw);
  }

  if (schema) {
    const result = schema.safeParse(parsed);
    if (!result.success) {
      const issues = result.error.issues
        .map((i) => `${i.path.join(".")}: ${i.message}`)
        .join("; ");
      logger.warn("LLM output schema validation failed", { issues, raw: raw.slice(0, 300) });
      throw new LLMParseError(`LLM output schema validation failed: ${issues}`, raw);
    }
    return { data: result.data, usage };
  }

  return { data: parsed as T, usage };
}

// ── Streaming Chat Completion ───────────────────────────────────────────

export async function chatStream(
  options: ChatOptions,
  onChunk: (text: string) => void
): Promise<ChatResult> {
  const config = getConfig();

  return withRetry(async () => {
    const model = options.model ?? config.LLM_MODEL;
    const start = Date.now();

    const stream = await getClient().chat.completions.create({
      model,
      messages: options.messages,
      temperature: options.temperature ?? config.LLM_TEMPERATURE,
      max_tokens: options.maxTokens ?? config.LLM_MAX_TOKENS,
      stream: true,
      stream_options: { include_usage: true },
    });

    let content = "";
    let usage: LLMUsage = { promptTokens: 0, completionTokens: 0 };

    for await (const chunk of stream) {
      const delta = chunk.choices[0]?.delta?.content;
      if (delta) {
        content += delta;
        onChunk(delta);
      }
      if (chunk.usage) {
        usage = {
          promptTokens: chunk.usage.prompt_tokens ?? 0,
          completionTokens: chunk.usage.completion_tokens ?? 0,
        };
      }
    }

    logger.debug("LLM stream completion", {
      model,
      durationMs: Date.now() - start,
      ...usage,
    });

    return { content, usage };
  }, config.AGENT_LLM_RETRY_ATTEMPTS, "chatStream");
}

// ── Embeddings ──────────────────────────────────────────────────────────

export async function createEmbedding(text: string): Promise<number[]> {
  const config = getConfig();

  return withRetry(async () => {
    const response = await getClient().embeddings.create({
      model: config.EMBEDDING_MODEL,
      input: text,
    });
    return response.data[0]!.embedding;
  }, 2, "createEmbedding");
}

export async function createEmbeddings(texts: string[]): Promise<number[][]> {
  if (texts.length === 0) return [];

  const config = getConfig();
  const batchSize = config.EMBEDDING_BATCH_SIZE;
  const allEmbeddings: number[][] = [];

  for (let i = 0; i < texts.length; i += batchSize) {
    const batch = texts.slice(i, i + batchSize);

    const embeddings = await withRetry(async () => {
      const response = await getClient().embeddings.create({
        model: config.EMBEDDING_MODEL,
        input: batch,
      });
      return response.data.map((d) => d.embedding);
    }, 2, `createEmbeddings batch ${Math.floor(i / batchSize)}`);

    allEmbeddings.push(...embeddings);
  }

  return allEmbeddings;
}

export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}
