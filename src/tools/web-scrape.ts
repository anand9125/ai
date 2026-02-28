import * as cheerio from "cheerio";
import { z } from "zod";
import { getConfig } from "@/lib/config";
import { logger } from "@/lib/logger";
import { ToolError, ToolValidationError } from "@/lib/errors";
import { truncate } from "@/lib/utils";
import type { ToolDefinition, ToolResult } from "@/types";

const inputSchema = z.object({
  url: z.string().url("A valid URL is required"),
  maxLength: z.coerce.number().int().min(100).max(50_000).optional(),
});

const log = logger.child({ tool: "web_scrape" });

const BLOCKED_HOSTS = new Set([
  "localhost",
  "127.0.0.1",
  "0.0.0.0",
  "169.254.169.254", // AWS metadata
  "[::1]",
]);

function isSafeUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
    if (BLOCKED_HOSTS.has(parsed.hostname)) return false;
    if (parsed.hostname.endsWith(".internal") || parsed.hostname.endsWith(".local")) return false;
    if (/^(10\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.)/.test(parsed.hostname)) return false;
    return true;
  } catch {
    return false;
  }
}

async function execute(args: Record<string, unknown>): Promise<ToolResult> {
  const parsed = inputSchema.safeParse(args);
  if (!parsed.success) {
    const msg = parsed.error.issues.map((i) => i.message).join("; ");
    throw new ToolValidationError("web_scrape", msg);
  }

  const { url, maxLength } = parsed.data;
  const config = getConfig();
  const maxLen = maxLength ?? config.WEB_SCRAPE_MAX_LENGTH;
  const timeoutMs = config.WEB_SCRAPE_TIMEOUT_MS;

  if (!isSafeUrl(url)) {
    return { success: false, data: null, error: "URL is not allowed (blocked host or protocol)" };
  }

  const start = Date.now();
  log.debug("Scraping URL", { url });

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);

    const response = await fetch(url, {
      signal: controller.signal,
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; ArchonBot/1.0; +https://archon.dev)",
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      },
      redirect: "follow",
    });

    clearTimeout(timeout);

    if (!response.ok) {
      return { success: false, data: null, error: `HTTP ${response.status}` };
    }

    const contentType = response.headers.get("content-type") ?? "";
    if (!contentType.includes("text/html") && !contentType.includes("text/plain")) {
      return { success: false, data: null, error: `Unsupported content type: ${contentType}` };
    }

    const html = await response.text();
    const $ = cheerio.load(html);

    $("script, style, nav, footer, header, aside, iframe, noscript, svg").remove();

    const title = $("title").text().trim();
    const metaDescription = $('meta[name="description"]').attr("content") ?? "";

    const mainSelectors = ["article", "main", '[role="main"]', ".content", "#content"];
    let mainContent = "";

    for (const selector of mainSelectors) {
      const el = $(selector);
      if (el.length) {
        mainContent = el.text().trim();
        break;
      }
    }

    if (!mainContent) {
      mainContent = $("body").text().trim();
    }

    const cleanText = mainContent.replace(/\s+/g, " ").trim();

    log.debug("Scrape completed", {
      url,
      contentLength: cleanText.length,
      durationMs: Date.now() - start,
    });

    return {
      success: true,
      data: {
        url,
        title,
        description: metaDescription,
        content: truncate(cleanText, maxLen),
        contentLength: cleanText.length,
      },
    };
  } catch (err) {
    if (err instanceof ToolError) throw err;
    const msg = err instanceof Error ? err.message : "Unknown error";
    log.error("Scrape failed", { url, error: msg });
    return { success: false, data: null, error: `Scrape failed: ${msg}` };
  }
}

export const webScrapeTool: ToolDefinition = {
  name: "web_scrape",
  description:
    "Fetch and extract text content from a specific webpage URL. Use after web_search to get detailed content from a promising result.",
  parameters: {
    url: { type: "string", description: "The URL to scrape", required: true },
    maxLength: { type: "number", description: "Max characters of content to return (default: 8000)" },
  },
  execute,
};
