import { NextRequest } from "next/server";
import { z, type ZodType } from "zod";
import { generateId } from "@/lib/utils";
import { logger } from "@/lib/logger";
import { checkRateLimit, getRateLimitHeaders } from "@/lib/rate-limit";

export function getRequestId(req: NextRequest): string {
  return req.headers.get("x-request-id") ?? generateId();
}

export function getClientIp(req: NextRequest): string {
  return (
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
    req.headers.get("x-real-ip") ??
    "unknown"
  );
}

export function applyRateLimit(
  req: NextRequest
): { error: Response; headers: Record<string, string> } | { error: null; headers: Record<string, string> } {
  const ip = getClientIp(req);
  const result = checkRateLimit(ip);
  const headers = getRateLimitHeaders(result);

  if (!result.allowed) {
    return {
      error: Response.json(
        { error: "Rate limit exceeded. Please try again later." },
        { status: 429, headers }
      ),
      headers,
    };
  }

  return { error: null, headers };
}

export async function parseBody<T>(
  req: NextRequest,
  schema: ZodType<T>
): Promise<{ data: T; error: null } | { data: null; error: Response }> {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return {
      data: null,
      error: Response.json({ error: "Invalid JSON body" }, { status: 400 }),
    };
  }

  const result = schema.safeParse(body);
  if (!result.success) {
    const issues = result.error.issues
      .map((i) => `${i.path.join(".")}: ${i.message}`)
      .join("; ");
    return {
      data: null,
      error: Response.json({ error: `Validation failed: ${issues}` }, { status: 400 }),
    };
  }

  return { data: result.data, error: null };
}

export function createSSEStream(): {
  stream: ReadableStream<Uint8Array>;
  send: (event: unknown) => void;
  close: () => void;
} {
  const encoder = new TextEncoder();
  let controller: ReadableStreamDefaultController<Uint8Array>;

  const stream = new ReadableStream<Uint8Array>({
    start(c) {
      controller = c;
    },
  });

  return {
    stream,
    send: (event: unknown) => {
      try {
        const data = `data: ${JSON.stringify(event)}\n\n`;
        controller.enqueue(encoder.encode(data));
      } catch {
        // stream already closed
      }
    },
    close: () => {
      try {
        controller.close();
      } catch {
        // already closed
      }
    },
  };
}

export function sseResponse(
  readable: ReadableStream,
  extraHeaders: Record<string, string> = {}
): Response {
  return new Response(readable, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
      ...extraHeaders,
    },
  });
}

export function withRequestLog(
  req: NextRequest,
  handler: (req: NextRequest, requestId: string) => Promise<Response>
): Promise<Response> {
  const requestId = getRequestId(req);
  const start = Date.now();

  logger.info("API request", {
    requestId,
    method: req.method,
    path: new URL(req.url).pathname,
    ip: getClientIp(req),
  });

  return handler(req, requestId).then((res) => {
    logger.info("API response", {
      requestId,
      status: res.status,
      durationMs: Date.now() - start,
    });
    return res;
  });
}
