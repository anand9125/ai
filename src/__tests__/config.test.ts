import { describe, it, expect, beforeEach } from "vitest";

describe("Config", () => {
  beforeEach(() => {
    process.env.OPENAI_API_KEY = "test-key-123";
    (process.env as Record<string, string>).NODE_ENV = "test";
  });

  it("loads valid config from env", async () => {
    const { getConfig } = await import("@/lib/config");
    const config = getConfig();
    expect(config.OPENAI_API_KEY).toBe("test-key-123");
    expect(config.LLM_MODEL).toBe("gpt-4o-mini");
    expect(config.AGENT_MAX_STEPS).toBe(10);
  });

  it("applies defaults for optional values", async () => {
    const { getConfig } = await import("@/lib/config");
    const config = getConfig();
    expect(config.VECTOR_SIMILARITY_THRESHOLD).toBe(0.3);
    expect(config.EMBEDDING_BATCH_SIZE).toBe(100);
    expect(config.WEB_SCRAPE_TIMEOUT_MS).toBe(15000);
  });
});
