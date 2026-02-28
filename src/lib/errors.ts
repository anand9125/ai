export class AppError extends Error {
  public readonly code: string;
  public readonly statusCode: number;
  public readonly isOperational: boolean;
  public readonly context?: Record<string, unknown>;

  constructor(
    message: string,
    opts: {
      code?: string;
      statusCode?: number;
      isOperational?: boolean;
      cause?: Error;
      context?: Record<string, unknown>;
    } = {}
  ) {
    super(message, { cause: opts.cause });
    this.name = this.constructor.name;
    this.code = opts.code ?? "INTERNAL_ERROR";
    this.statusCode = opts.statusCode ?? 500;
    this.isOperational = opts.isOperational ?? true;
    this.context = opts.context;
  }
}

export class ConfigError extends AppError {
  constructor(message: string, cause?: Error) {
    super(message, { code: "CONFIG_ERROR", statusCode: 500, cause });
  }
}

export class LLMError extends AppError {
  constructor(message: string, opts?: { cause?: Error; context?: Record<string, unknown> }) {
    super(message, { code: "LLM_ERROR", statusCode: 502, ...opts });
  }
}

export class LLMRateLimitError extends LLMError {
  public readonly retryAfterMs: number;

  constructor(retryAfterMs: number, cause?: Error) {
    super("LLM rate limit exceeded", { cause, context: { retryAfterMs } });
    this.retryAfterMs = retryAfterMs;
  }
}

export class LLMParseError extends LLMError {
  constructor(message: string, rawOutput: string) {
    super(message, { context: { rawOutput: rawOutput.slice(0, 500) } });
  }
}

export class ToolError extends AppError {
  public readonly toolName: string;

  constructor(toolName: string, message: string, cause?: Error) {
    super(message, {
      code: "TOOL_ERROR",
      statusCode: 502,
      cause,
      context: { toolName },
    });
    this.toolName = toolName;
  }
}

export class ToolNotFoundError extends ToolError {
  constructor(toolName: string, availableTools: string[]) {
    super(toolName, `Unknown tool: ${toolName}. Available: ${availableTools.join(", ")}`);
  }
}

export class ToolTimeoutError extends ToolError {
  constructor(toolName: string, timeoutMs: number) {
    super(toolName, `Tool '${toolName}' timed out after ${timeoutMs}ms`);
  }
}

export class ToolValidationError extends ToolError {
  constructor(toolName: string, message: string) {
    super(toolName, `Validation failed for '${toolName}': ${message}`);
  }
}

export class DriveError extends AppError {
  constructor(message: string, cause?: Error) {
    super(message, { code: "DRIVE_ERROR", statusCode: 502, cause });
  }
}

export class DriveAuthError extends AppError {
  constructor(message = "Google Drive is not connected") {
    super(message, { code: "DRIVE_AUTH_ERROR", statusCode: 401 });
  }
}

export class VectorStoreError extends AppError {
  constructor(message: string, cause?: Error) {
    super(message, { code: "VECTOR_STORE_ERROR", statusCode: 500, cause });
  }
}

export class ValidationError extends AppError {
  constructor(message: string, context?: Record<string, unknown>) {
    super(message, { code: "VALIDATION_ERROR", statusCode: 400, context });
  }
}

export class RateLimitError extends AppError {
  constructor(retryAfterMs: number) {
    super("Rate limit exceeded", {
      code: "RATE_LIMIT_ERROR",
      statusCode: 429,
      context: { retryAfterMs },
    });
  }
}

export class AgentError extends AppError {
  constructor(message: string, opts?: { cause?: Error; context?: Record<string, unknown> }) {
    super(message, { code: "AGENT_ERROR", statusCode: 500, ...opts });
  }
}

export class AgentAbortedError extends AppError {
  constructor() {
    super("Agent execution was aborted", { code: "AGENT_ABORTED", statusCode: 499 });
  }
}

export function toErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === "string") return err;
  return "Unknown error";
}
