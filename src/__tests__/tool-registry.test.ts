import { describe, it, expect, beforeEach } from "vitest";

describe("Tool Registry", () => {
  beforeEach(() => {
    process.env.OPENAI_API_KEY = "test-key";
  });

  it("registers default tools", async () => {
    const { getToolRegistry } = await import("@/tools/registry");
    const registry = getToolRegistry();
    expect(registry.getNames()).toContain("web_search");
    expect(registry.getNames()).toContain("web_scrape");
    expect(registry.getNames()).toContain("drive_search");
    expect(registry.getNames()).toContain("vector_search");
  });

  it("validates tool existence", async () => {
    const { isValidTool } = await import("@/tools/registry");
    expect(isValidTool("web_search")).toBe(true);
    expect(isValidTool("hallucinated_tool")).toBe(false);
  });

  it("returns tool definitions", async () => {
    const { getAllTools } = await import("@/tools/registry");
    const tools = getAllTools();
    expect(tools.length).toBe(4);
    for (const tool of tools) {
      expect(tool.name).toBeDefined();
      expect(tool.description).toBeDefined();
      expect(tool.execute).toBeTypeOf("function");
    }
  });

  it("generates formatted descriptions", async () => {
    const { getToolDescriptions } = await import("@/tools/registry");
    const desc = getToolDescriptions();
    expect(desc).toContain("web_search:");
    expect(desc).toContain("Parameters:");
  });

  it("throws ToolNotFoundError for missing tool", async () => {
    const { getToolRegistry } = await import("@/tools/registry");
    const registry = getToolRegistry();
    expect(() => registry.get("nonexistent")).toThrow("Unknown tool");
  });
});
