import { describe, it, expect, beforeEach } from "vitest";

describe("Executor", () => {
  beforeEach(() => {
    process.env.OPENAI_API_KEY = "test-key";
  });

  it("returns error for unknown tool", async () => {
    const { executeTool } = await import("@/core/executor");
    const result = await executeTool("fake_tool", {});
    expect(result.success).toBe(false);
    expect(result.error).toContain("Unknown tool");
  });

  it("returns error for web_search missing query", async () => {
    const { executeTool } = await import("@/core/executor");
    const result = await executeTool("web_search", {});
    expect(result.success).toBe(false);
    expect(result.error).toContain("Validation failed");
  });

  it("returns error for web_scrape with invalid URL", async () => {
    const { executeTool } = await import("@/core/executor");
    const result = await executeTool("web_scrape", { url: "not-a-url" });
    expect(result.success).toBe(false);
  });

  it("blocks SSRF attempts on web_scrape", async () => {
    const { executeTool } = await import("@/core/executor");
    const result = await executeTool("web_scrape", { url: "http://localhost:3000/admin" });
    expect(result.success).toBe(false);
    expect(result.error).toContain("blocked");
  });

  it("blocks internal IP in web_scrape", async () => {
    const { executeTool } = await import("@/core/executor");
    const result = await executeTool("web_scrape", {
      url: "http://169.254.169.254/latest/meta-data/",
    });
    expect(result.success).toBe(false);
  });
});
