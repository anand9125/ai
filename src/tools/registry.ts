import { logger } from "@/lib/logger";
import { ToolNotFoundError } from "@/lib/errors";
import type { ToolDefinition } from "@/types";
import { webSearchTool } from "./web-search";
import { webScrapeTool } from "./web-scrape";
import { driveSearchTool } from "./drive-search";
import { vectorSearchTool } from "./vector-search";

const log = logger.child({ module: "tool-registry" });

class ToolRegistry {
  private tools = new Map<string, ToolDefinition>();

  register(tool: ToolDefinition): void {
    if (this.tools.has(tool.name)) {
      log.warn("Tool already registered, overwriting", { tool: tool.name });
    }
    this.tools.set(tool.name, tool);
    log.debug("Tool registered", { tool: tool.name });
  }

  unregister(name: string): boolean {
    return this.tools.delete(name);
  }

  get(name: string): ToolDefinition {
    const tool = this.tools.get(name);
    if (!tool) {
      throw new ToolNotFoundError(name, this.getNames());
    }
    return tool;
  }

  has(name: string): boolean {
    return this.tools.has(name);
  }

  getAll(): ToolDefinition[] {
    return Array.from(this.tools.values());
  }

  getNames(): string[] {
    return Array.from(this.tools.keys());
  }

  getDescriptions(): string {
    return this.getAll()
      .map((t) => {
        const params = Object.entries(t.parameters)
          .map(
            ([k, v]) =>
              `    - ${k} (${v.type}${v.required ? ", required" : ""}): ${v.description}`
          )
          .join("\n");
        return `${t.name}: ${t.description}\n  Parameters:\n${params}`;
      })
      .join("\n\n");
  }

  validateToolName(name: string): boolean {
    return this.tools.has(name);
  }
}

const registry = new ToolRegistry();

registry.register(webSearchTool);
registry.register(webScrapeTool);
registry.register(driveSearchTool);
registry.register(vectorSearchTool);

export function getToolRegistry(): ToolRegistry {
  return registry;
}

export function getToolByName(name: string): ToolDefinition | undefined {
  return registry.has(name) ? registry.get(name) : undefined;
}

export function getAllTools(): ToolDefinition[] {
  return registry.getAll();
}

export function getToolDescriptions(): string {
  return registry.getDescriptions();
}

export function isValidTool(name: string): boolean {
  return registry.has(name);
}
