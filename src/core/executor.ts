import { getToolRegistry } from "@/tools/registry";
import { getConfig } from "@/lib/config";
import { logger } from "@/lib/logger";
import { ToolNotFoundError, ToolTimeoutError, toErrorMessage } from "@/lib/errors";
import type { ToolResult } from "@/types";

const log = logger.child({ module: "executor" });

export async function executeTool(
  toolName: string,
  args: Record<string, unknown>,
  runId?: string
): Promise<ToolResult> {
  const registry = getToolRegistry();

  if (!registry.has(toolName)) {
    const available = registry.getNames();
    log.warn("Attempted to use unknown tool", { toolName, available, runId });
    return {
      success: false,
      data: null,
      error: new ToolNotFoundError(toolName, available).message,
    };
  }

  const tool = registry.get(toolName);
  const config = getConfig();
  const timeoutMs = config.AGENT_STEP_TIMEOUT_MS;
  const startTime = Date.now();

  log.info("Executing tool", { tool: toolName, args: summarizeArgs(args), runId });

  try {
    const result = await Promise.race([
      tool.execute(args),
      createTimeout(timeoutMs, toolName),
    ]);

    const durationMs = Date.now() - startTime;
    log.info("Tool execution completed", {
      tool: toolName,
      success: result.success,
      durationMs,
      runId,
    });

    return {
      ...result,
      data: {
        ...(typeof result.data === "object" && result.data !== null
          ? result.data
          : { value: result.data }),
        _meta: { tool: toolName, durationMs },
      },
    };
  } catch (err) {
    const durationMs = Date.now() - startTime;

    if (err instanceof ToolTimeoutError) {
      log.error("Tool timed out", { tool: toolName, timeoutMs, runId });
      return { success: false, data: null, error: err.message };
    }

    const errorMsg = toErrorMessage(err);
    log.error("Tool execution failed", {
      tool: toolName,
      error: errorMsg,
      durationMs,
      runId,
    });

    return { success: false, data: null, error: `Tool execution failed: ${errorMsg}` };
  }
}

function createTimeout(ms: number, toolName: string): Promise<never> {
  return new Promise((_, reject) =>
    setTimeout(() => reject(new ToolTimeoutError(toolName, ms)), ms)
  );
}

function summarizeArgs(args: Record<string, unknown>): Record<string, unknown> {
  const summary: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(args)) {
    if (typeof value === "string" && value.length > 100) {
      summary[key] = value.slice(0, 100) + "...";
    } else {
      summary[key] = value;
    }
  }
  return summary;
}
