import { describe, it, expect } from "vitest";
import { chunkText, truncate, formatDuration, generateId } from "@/lib/utils";

describe("chunkText", () => {
  it("returns single chunk for short text", () => {
    const chunks = chunkText("hello", 100, 10);
    expect(chunks).toEqual(["hello"]);
  });

  it("splits long text into overlapping chunks", () => {
    const text = "a".repeat(250);
    const chunks = chunkText(text, 100, 20);
    expect(chunks.length).toBe(3);
    expect(chunks[0]!.length).toBe(100);
    expect(chunks[1]!.length).toBe(100);
  });

  it("handles empty string", () => {
    expect(chunkText("", 100, 10)).toEqual([]);
  });

  it("respects custom overlap", () => {
    const text = "0123456789".repeat(3);
    const chunks = chunkText(text, 10, 5);
    expect(chunks.length).toBeGreaterThan(1);
    const overlap = chunks[0]!.slice(-5);
    expect(chunks[1]!.startsWith(overlap)).toBe(true);
  });
});

describe("truncate", () => {
  it("returns string unchanged if within limit", () => {
    expect(truncate("hello", 10)).toBe("hello");
  });

  it("truncates long strings with ellipsis", () => {
    expect(truncate("hello world this is long", 10)).toBe("hello w...");
  });

  it("handles exact length", () => {
    expect(truncate("hello", 5)).toBe("hello");
  });
});

describe("formatDuration", () => {
  it("formats milliseconds", () => {
    expect(formatDuration(500)).toBe("500ms");
  });

  it("formats seconds", () => {
    expect(formatDuration(3500)).toBe("3.5s");
  });

  it("formats minutes", () => {
    expect(formatDuration(125000)).toBe("2m 5s");
  });
});

describe("generateId", () => {
  it("returns a UUID string", () => {
    const id = generateId();
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-/);
  });

  it("returns unique values", () => {
    const ids = new Set(Array.from({ length: 100 }, () => generateId()));
    expect(ids.size).toBe(100);
  });
});
