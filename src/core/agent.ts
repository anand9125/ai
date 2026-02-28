import { generateId } from "@/lib/utils";
import { logger } from "@/lib/logger";
import { AgentAbortedError, toErrorMessage } from "@/lib/errors";
import { createPlan, decideNextStep, synthesizeAnswerStream } from "./planner";
import { executeTool } from "./executor";
import { emptyUsage, addUsage } from "@/types";
import type {
  AgentStep,
  AgentResult,
  AgentEvent,
  AgentOptions,
  AgentState,
  AgentPlan,
  TokenUsage,
} from "@/types";

const log = logger.child({ module: "agent" });

export interface AgentRunResult {
  result: AgentResult;
  usage: TokenUsage;
}

export async function runAgent(
  options: AgentOptions,
  emit: (event: AgentEvent) => void
): Promise<AgentRunResult> {
  const {
    task,
    maxSteps = 10,
    signal,
    runId = generateId(),
    previousTurns,
  } = options;
  const steps: AgentStep[] = [];
  const startTime = Date.now();
  let currentState: AgentState = "idle";
  let usage = emptyUsage();

  const agentLog = log.child({ runId });

  function transition(state: AgentState): void {
    const prev = currentState;
    currentState = state;
    agentLog.info("State transition", { from: prev, to: state });
    emit({ type: "state_change", state });
  }

  function checkAborted(): void {
    if (signal?.aborted) {
      throw new AgentAbortedError();
    }
  }

  agentLog.info("Agent run started", { task: task.slice(0, 100), maxSteps });

  try {
    // ── Planning ──────────────────────────────────────────────────────
    transition("planning");
    emit({ type: "thinking", content: "Analyzing task and creating a plan..." });

    checkAborted();
    let plan: AgentPlan;
    try {
      const planResult = await createPlan(task, runId, previousTurns);
      plan = planResult.plan;
      usage = addUsage(usage, planResult.usage.promptTokens, planResult.usage.completionTokens);
    } catch (err) {
      agentLog.error("Planning failed", { error: toErrorMessage(err) });
      throw err;
    }
    emit({ type: "plan", plan });

    const needsTools = plan.steps.some((s) => s.tool !== null);

    if (!needsTools) {
      agentLog.info("Plan requires no tools — fast-completing");
      transition("synthesizing");
      emit({ type: "thinking", content: "Generating answer..." });

      const { action: decision, usage: fastUsage } = await decideNextStep(
        task, plan, steps, runId, previousTurns
      );
      usage = addUsage(usage, fastUsage.promptTokens, fastUsage.completionTokens);

      const answer = decision.type === "complete"
        ? decision.answer
        : decision.reasoning;

      const completionStep: AgentStep = {
        id: generateId(),
        index: 0,
        reasoning: decision.reasoning,
        action: null,
        result: { success: true, data: { answer } },
        timestamp: Date.now(),
      };
      steps.push(completionStep);
      emit({ type: "step_complete", step: completionStep });

      for (const ch of answer.match(/.{1,20}/g) ?? [answer]) {
        emit({ type: "answer_chunk", content: ch });
      }

      const agentResult: AgentResult = {
        answer,
        citations: [],
        steps,
        totalSteps: 1,
        durationMs: Date.now() - startTime,
        status: "completed",
      };

      transition("completed");
      emit({ type: "complete", result: agentResult, usage });

      agentLog.info("Fast completion done", { durationMs: agentResult.durationMs, usage });
      return { result: agentResult, usage };
    }

    // ── Execution Loop ────────────────────────────────────────────────
    for (let stepIndex = 0; stepIndex < maxSteps; stepIndex++) {
      checkAborted();

      transition("deciding");
      emit({
        type: "thinking",
        content: `Deciding next action (step ${stepIndex + 1}/${maxSteps})...`,
      });

      const { action: decision, usage: decideUsage } = await decideNextStep(
        task, plan, steps, runId, previousTurns
      );
      usage = addUsage(usage, decideUsage.promptTokens, decideUsage.completionTokens);

      if (decision.type === "complete") {
        const completionStep: AgentStep = {
          id: generateId(),
          index: steps.length,
          reasoning: decision.reasoning,
          action: null,
          result: { success: true, data: { answer: decision.answer } },
          timestamp: Date.now(),
        };
        steps.push(completionStep);
        emit({ type: "step_complete", step: completionStep });

        agentLog.info("Agent decided to complete", { step: stepIndex + 1 });
        break;
      }

      // ── Tool Execution ──────────────────────────────────────────────
      transition("executing");

      const step: AgentStep = {
        id: generateId(),
        index: steps.length,
        reasoning: decision.reasoning,
        action: { tool: decision.tool, args: decision.args ?? {} },
        result: null,
        timestamp: Date.now(),
      };

      emit({ type: "step_start", step });

      const toolStart = Date.now();
      const result = await executeTool(decision.tool, decision.args ?? {}, runId);
      step.result = result;
      step.durationMs = Date.now() - toolStart;

      steps.push(step);
      emit({ type: "step_complete", step });

      agentLog.info("Step completed", {
        step: stepIndex + 1,
        tool: decision.tool,
        success: result.success,
        durationMs: step.durationMs,
      });
    }

    // ── Streaming Synthesis ───────────────────────────────────────────
    checkAborted();
    transition("synthesizing");
    emit({ type: "thinking", content: "Synthesizing final answer..." });

    const { result: synthesis, usage: synthUsage } = await synthesizeAnswerStream(
      task,
      steps,
      (chunk) => emit({ type: "answer_chunk", content: chunk }),
      runId
    );
    usage = addUsage(usage, synthUsage.promptTokens, synthUsage.completionTokens);

    const reachedLimit =
      steps.length >= maxSteps && steps[steps.length - 1]?.action !== null;

    const agentResult: AgentResult = {
      answer: synthesis.answer,
      citations: synthesis.citations,
      steps,
      totalSteps: steps.length,
      durationMs: Date.now() - startTime,
      status: reachedLimit ? "step_limit" : "completed",
    };

    transition("completed");
    emit({ type: "complete", result: agentResult, usage });

    agentLog.info("Agent run completed", {
      totalSteps: agentResult.totalSteps,
      status: agentResult.status,
      durationMs: agentResult.durationMs,
      usage,
    });

    return { result: agentResult, usage };
  } catch (err) {
    const isAborted = err instanceof AgentAbortedError;
    const errorMessage = toErrorMessage(err);
    const status = isAborted ? "aborted" as const : "error" as const;

    transition(isAborted ? "aborted" : "error");
    emit({ type: "error", error: errorMessage });

    agentLog.error("Agent run failed", { error: errorMessage, status });

    return {
      result: {
        answer: isAborted
          ? "The request was cancelled."
          : `An error occurred while processing your request: ${errorMessage}`,
        citations: [],
        steps,
        totalSteps: steps.length,
        durationMs: Date.now() - startTime,
        status,
      },
      usage,
    };
  }
}
