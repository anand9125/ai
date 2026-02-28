import { describe, it, expect, beforeEach } from "vitest";

describe("Rate Limiter", () => {
  beforeEach(() => {
    process.env.OPENAI_API_KEY = "test-key";
    process.env.RATE_LIMIT_WINDOW_MS = "60000";
    process.env.RATE_LIMIT_MAX_REQUESTS = "3";
  });

  it("allows requests within limit", async () => {
    const { checkRateLimit } = await import("@/lib/rate-limit");
    const key = `test-${Date.now()}`;

    const r1 = checkRateLimit(key);
    expect(r1.allowed).toBe(true);
    expect(r1.remaining).toBe(2);

    const r2 = checkRateLimit(key);
    expect(r2.allowed).toBe(true);
    expect(r2.remaining).toBe(1);
  });

  it("blocks requests beyond limit", async () => {
    const { checkRateLimit } = await import("@/lib/rate-limit");
    const key = `block-test-${Date.now()}`;

    checkRateLimit(key);
    checkRateLimit(key);
    checkRateLimit(key);

    const r4 = checkRateLimit(key);
    expect(r4.allowed).toBe(false);
    expect(r4.remaining).toBe(0);
  });
});
