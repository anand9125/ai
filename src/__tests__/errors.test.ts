import { describe, it, expect } from "vitest";
import {
  AppError,
  LLMError,
  ToolNotFoundError,
  ToolTimeoutError,
  ToolValidationError,
  DriveAuthError,
  RateLimitError,
  AgentAbortedError,
  toErrorMessage,
} from "@/lib/errors";

describe("AppError", () => {
  it("creates error with defaults", () => {
    const err = new AppError("test error");
    expect(err.message).toBe("test error");
    expect(err.code).toBe("INTERNAL_ERROR");
    expect(err.statusCode).toBe(500);
    expect(err.isOperational).toBe(true);
  });

  it("accepts custom options", () => {
    const err = new AppError("custom", {
      code: "CUSTOM",
      statusCode: 418,
      isOperational: false,
    });
    expect(err.code).toBe("CUSTOM");
    expect(err.statusCode).toBe(418);
    expect(err.isOperational).toBe(false);
  });
});

describe("ToolNotFoundError", () => {
  it("includes available tools in message", () => {
    const err = new ToolNotFoundError("fake_tool", ["web_search", "web_scrape"]);
    expect(err.message).toContain("fake_tool");
    expect(err.message).toContain("web_search");
    expect(err.toolName).toBe("fake_tool");
  });
});

describe("ToolTimeoutError", () => {
  it("includes timeout duration", () => {
    const err = new ToolTimeoutError("web_search", 5000);
    expect(err.message).toContain("5000ms");
    expect(err.toolName).toBe("web_search");
  });
});

describe("ToolValidationError", () => {
  it("includes tool name and message", () => {
    const err = new ToolValidationError("web_search", "missing query");
    expect(err.message).toContain("web_search");
    expect(err.message).toContain("missing query");
  });
});

describe("DriveAuthError", () => {
  it("has correct defaults", () => {
    const err = new DriveAuthError();
    expect(err.message).toBe("Google Drive is not connected");
    expect(err.code).toBe("DRIVE_AUTH_ERROR");
    expect(err.statusCode).toBe(401);
  });
});

describe("RateLimitError", () => {
  it("has 429 status code", () => {
    const err = new RateLimitError(60000);
    expect(err.statusCode).toBe(429);
    expect(err.code).toBe("RATE_LIMIT_ERROR");
  });
});

describe("AgentAbortedError", () => {
  it("has correct code", () => {
    const err = new AgentAbortedError();
    expect(err.code).toBe("AGENT_ABORTED");
    expect(err.message).toContain("aborted");
  });
});

describe("LLMError", () => {
  it("has correct code", () => {
    const err = new LLMError("model unavailable");
    expect(err.code).toBe("LLM_ERROR");
    expect(err.statusCode).toBe(502);
  });
});

describe("toErrorMessage", () => {
  it("extracts Error message", () => {
    expect(toErrorMessage(new Error("test"))).toBe("test");
  });

  it("returns string directly", () => {
    expect(toErrorMessage("string error")).toBe("string error");
  });

  it("returns fallback for unknown types", () => {
    expect(toErrorMessage(42)).toBe("Unknown error");
  });
});
