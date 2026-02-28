import { z } from "zod";
import { getConfig } from "@/lib/config";
import { logger } from "@/lib/logger";
import { ToolError, ToolValidationError } from "@/lib/errors";
import type { ToolDefinition, ToolResult } from "@/types";

const inputSchema = z.object({
  query: z.string().min(1, "Search query is required"),
  numResults: z.coerce.number().int().min(1).max(20).default(5),
});

const log = logger.child({ tool: "web_search" });

async function execute(args: Record<string, unknown>): Promise<ToolResult> {
  const parsed = inputSchema.safeParse(args);
  if (!parsed.success) {
    const msg = parsed.error.issues.map((i) => i.message).join("; ");
    throw new ToolValidationError("web_search", msg);
  }

  const { query, numResults } = parsed.data;
  const config = getConfig();

  if (!config.SERPER_API_KEY) {
    return { success: false, data: null, error: "SERPER_API_KEY not configured" };
  }

  const start = Date.now();
  log.debug("Executing web search", { query, numResults });

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10_000);

    const response = await fetch("https://google.serper.dev/search", {
      method: "POST",
      headers: {
        "X-API-KEY": config.SERPER_API_KEY,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ q: query, num: numResults }),
      signal: controller.signal,
    });

    clearTimeout(timeout);

    if (!response.ok) {
      return { success: false, data: null, error: `Search API error: ${response.status}` };
    }

    const data = await response.json();

    const results = (data.organic ?? []).map(
      (r: Record<string, string>) => ({
        title: r.title,
        url: r.link,
        snippet: r.snippet,
      })
    );

    const answerBox = data.answerBox
      ? { answer: data.answerBox.answer ?? data.answerBox.snippet, title: data.answerBox.title }
      : null;

    log.debug("Web search completed", {
      query,
      results: results.length,
      durationMs: Date.now() - start,
    });

    return { success: true, data: { results, answerBox, query } };
  } catch (err) {
    if (err instanceof ToolError) throw err;
    const msg = err instanceof Error ? err.message : "Unknown error";
    log.error("Web search failed", { query, error: msg });
    return { success: false, data: null, error: `Search failed: ${msg}` };
  }
}

export const webSearchTool: ToolDefinition = {
  name: "web_search",
  description:
    "Search the web using Google to find current information, articles, documentation, or answers. Best for factual queries, recent events, or exploring a topic.",
  parameters: {
    query: { type: "string", description: "The search query", required: true },
    numResults: { type: "number", description: "Number of results to return (default: 5)" },
  },
  execute,
};
