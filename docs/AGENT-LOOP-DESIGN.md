# Agent Loop Design

## State Machine

The agent operates as an explicit finite state machine:

```
┌──────┐    ┌──────────┐    ┌──────────┐    ┌───────────┐    ┌───────────────┐    ┌───────────┐
│ idle │───>│ planning │───>│ deciding │───>│ executing │───>│ synthesizing │───>│ completed │
└──────┘    └──────────┘    └─────┬────┘    └─────┬─────┘    └───────────────┘    └───────────┘
                                  │               │
                                  │               ├──> deciding (loop)
                                  │               │
                                  └──> complete ──┘
                                  
            Any state ───> error
            Any state ───> aborted (via AbortSignal)
```

### States

| State | Description |
|-------|-------------|
| `idle` | Initial state before execution |
| `planning` | LLM creates a multi-step research plan |
| `deciding` | LLM decides the next action based on context |
| `executing` | A tool is being executed |
| `synthesizing` | LLM synthesizes final answer from all step results |
| `completed` | Execution finished successfully |
| `error` | An unrecoverable error occurred |
| `aborted` | Execution was cancelled via AbortSignal |

## Execution Flow

1. **Planning Phase** — The LLM receives the task and available tools, producing a structured plan with 3-8 steps.

2. **Execution Loop** — For each step up to `maxSteps`:
   - The LLM receives the task, plan, and all previous step results
   - It decides either `tool_call` (execute a tool) or `complete` (enough info)
   - If `tool_call`: the tool is executed with timeout protection, result is recorded
   - If `complete`: early exit from the loop

3. **Synthesis Phase** — The LLM receives all step results and produces a final answer with citations.

## Safety Mechanisms

### Step Limit
Configurable via `maxSteps` (1-30, default 10). Prevents infinite loops.

### Tool Timeout
Each tool execution is wrapped in `Promise.race` with a configurable timeout (default 30s). Timed-out tools return a `ToolTimeoutError`.

### Tool Validation
Before execution, tool names are validated against the registry. If the LLM hallucinates a non-existent tool, the agent gracefully converts it to a completion step.

### Abort Support
An `AbortSignal` can be passed to cancel execution. Checked before every phase transition.

### LLM Retries
All LLM calls use exponential backoff (up to 3 attempts by default). Rate limit errors trigger longer delays.

### Circuit Breaker
After 5 consecutive LLM failures within 60 seconds, the circuit breaker opens and rejects all calls until the reset window passes.

### Schema Validation
All LLM JSON outputs are validated against Zod schemas:
- `agentPlanSchema` for planning output
- `nextActionSchema` for step decisions
- `synthesisResultSchema` for final synthesis

Invalid outputs throw `LLMParseError` with the raw output for debugging.

## Event Stream

The agent emits events via SSE for real-time UI updates:

| Event | Payload | When |
|-------|---------|------|
| `state_change` | `{ state }` | Every state transition |
| `thinking` | `{ content }` | Agent is processing |
| `plan` | `{ plan }` | Plan created |
| `step_start` | `{ step }` | Tool execution begins |
| `step_complete` | `{ step }` | Tool execution completes |
| `complete` | `{ result }` | Final result ready |
| `error` | `{ error }` | Error occurred |
