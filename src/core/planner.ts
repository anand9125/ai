import { chatJSON, chatStream } from "@/services/llm/client";
import type { LLMUsage } from "@/services/llm/client";
import { getToolDescriptions, isValidTool } from "@/tools/registry";
import { logger } from "@/lib/logger";
import { agentPlanSchema, nextActionSchema } from "@/types";
import type { AgentStep, AgentPlan, NextAction, Citation, SynthesisResult } from "@/types";

const log = logger.child({ module: "planner" });

const PLAN_SYSTEM_PROMPT = `You are an autonomous AI research agent called Archon. You plan and execute multi-step tasks using available tools.

When given a task, create a plan with clear steps. For each step, decide which tool to use (if any).

Available tools:
{TOOLS}

Respond in JSON with this exact structure:
{
  "analysis": "Brief analysis of the task and what information is needed",
  "steps": [
    {
      "description": "What this step does",
      "tool": "tool_name or null if this is a reasoning step",
      "reasoning": "Why this step is needed"
    }
  ]
}

Rules:
- Keep plans concise (1-15 steps, use more for Drive-heavy tasks)
- For simple greetings, chitchat, or questions you can answer directly, use just 1 step with tool: null
- Only use tools when the task genuinely needs external information
- Use vector_search when the user likely has relevant documents ingested
- Use web_search for current/general information
- Use web_scrape to get details from specific URLs found via search
- Use drive_search for direct file lookups in the user's Google Drive
- drive_search supports pagination: use offset and limit to iterate through all files (e.g. offset=0 limit=10, then offset=10 limit=10, etc.)
- drive_search with fileId reads a specific file's full content directly
- When the user asks to search or analyze their whole Drive, plan MULTIPLE drive_search calls with increasing offsets to cover all files
- When the user asks about "latest", "recent", or "my files", start with drive_search using empty query to browse their files
- Always provide valid, non-empty arguments for required tool parameters
- Always end with a synthesis/answer step (tool: null)`;

export async function createPlan(
  task: string,
  runId?: string,
  previousTurns?: Array<{ task: string; answer: string }>
): Promise<{ plan: AgentPlan; usage: LLMUsage }> {
  const toolDescriptions = getToolDescriptions();
  let systemPrompt = PLAN_SYSTEM_PROMPT.replace("{TOOLS}", toolDescriptions);

  if (previousTurns?.length) {
    const context = previousTurns
      .map((t, i) => `Turn ${i + 1}:\nQ: ${t.task}\nA: ${t.answer.slice(0, 500)}`)
      .join("\n\n");
    systemPrompt += `\n\nPrevious conversation context (use to understand follow-up questions):\n${context}`;
  }

  log.info("Creating plan", { task: task.slice(0, 100), runId });

  const { data: plan, usage } = await chatJSON<AgentPlan>(
    {
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: `Task: ${task}` },
      ],
      temperature: 0.3,
    },
    agentPlanSchema
  );

  log.info("Plan created", { steps: plan.steps.length, runId });
  return { plan, usage };
}

const DECIDE_SYSTEM_PROMPT = `You are Archon, an autonomous AI research agent executing a task step by step.

Given the task, your plan, and results from previous steps, decide the next action.

Available tools:
{TOOLS}

Respond in JSON with one of:

For a tool call:
{
  "type": "tool_call",
  "reasoning": "Why this action is needed given what we know so far",
  "tool": "tool_name",
  "args": { "param": "value" }
}

When you have enough information to answer:
{
  "type": "complete",
  "reasoning": "Why we have enough information",
  "answer": "The comprehensive answer with all relevant details"
}

Rules:
- For simple greetings, chitchat, or questions answerable from general knowledge, immediately choose "complete" with a helpful response — do NOT use any tools
- Adapt the plan based on intermediate results — don't blindly follow the original plan
- If a search returned no results, try alternative queries or different tools
- If you have enough information before all planned steps, finish early
- Always cite sources and be specific in the final answer
- Never make up information — only use what the tools return
- IMPORTANT: Always provide valid arguments. For drive_search, use "" (empty string) to list all files or use keywords.
- For drive_search: if the response says hasMore=true, call drive_search again with a higher offset to get the next batch of files
- Use drive_search with fileId to read a specific file when you need its full content
- For web_search, always provide a specific search query string
- Never pass null or undefined as argument values`;

export async function decideNextStep(
  task: string,
  plan: AgentPlan,
  steps: AgentStep[],
  runId?: string,
  previousTurns?: Array<{ task: string; answer: string }>
): Promise<{ action: NextAction; usage: LLMUsage }> {
  const toolDescriptions = getToolDescriptions();
  let systemPrompt = DECIDE_SYSTEM_PROMPT.replace("{TOOLS}", toolDescriptions);

  if (previousTurns?.length) {
    const context = previousTurns
      .map((t, i) => `Turn ${i + 1}:\nQ: ${t.task}\nA: ${t.answer.slice(0, 500)}`)
      .join("\n\n");
    systemPrompt += `\n\nPrevious conversation context:\n${context}`;
  }

  const stepSummary = steps
    .map((s, i) => {
      const resultStr = s.result
        ? s.result.success
          ? JSON.stringify(s.result.data).slice(0, 6000)
          : `ERROR: ${s.result.error}`
        : "no result";
      return `Step ${i + 1}: [${s.action?.tool ?? "reasoning"}] ${s.reasoning}\nResult: ${resultStr}`;
    })
    .join("\n\n");

  const userMessage = `Task: ${task}

Original Plan:
${plan.analysis}
${plan.steps.map((s, i) => `${i + 1}. ${s.description} (tool: ${s.tool ?? "none"})`).join("\n")}

Steps completed so far:
${stepSummary || "None yet — this is the first step."}

Decide the next action.`;

  const { data: action, usage } = await chatJSON<NextAction>(
    {
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userMessage },
      ],
      temperature: 0.2,
    },
    nextActionSchema
  );

  if (action.type === "tool_call" && !isValidTool(action.tool)) {
    log.warn("LLM hallucinated invalid tool, converting to complete", {
      tool: action.tool,
      runId,
    });
    return {
      action: {
        type: "complete",
        reasoning: `Attempted to use invalid tool '${action.tool}'. Completing with available information.`,
        answer: action.reasoning,
      },
      usage,
    };
  }

  return { action, usage };
}

// ── Streaming Synthesis ─────────────────────────────────────────────────

const STREAM_SYNTH_PROMPT = `You are Archon, an AI research agent. Synthesize a clear, comprehensive answer from the research steps you've completed.

Rules:
- Be thorough but concise
- Use markdown formatting for readability
- Cite sources inline using [Source Title](url) format where available
- If information came from Google Drive, mention the file name
- If information is uncertain, say so
- Structure the answer with headers if appropriate

Output ONLY the markdown answer. Do not wrap in JSON or code blocks.`;

export async function synthesizeAnswerStream(
  task: string,
  steps: AgentStep[],
  onChunk: (text: string) => void,
  runId?: string
): Promise<{ result: SynthesisResult; usage: LLMUsage }> {
  const stepDetails = steps
    .map((s, i) => {
      const resultStr = s.result
        ? s.result.success
          ? JSON.stringify(s.result.data).slice(0, 6000)
          : `ERROR: ${s.result.error}`
        : "no result";
      return `Step ${i + 1} [${s.action?.tool ?? "reasoning"}]: ${s.reasoning}\nResult: ${resultStr}`;
    })
    .join("\n\n");

  log.info("Synthesizing answer (streaming)", { steps: steps.length, runId });

  const { content: answer, usage } = await chatStream(
    {
      messages: [
        { role: "system", content: STREAM_SYNTH_PROMPT },
        {
          role: "user",
          content: `Task: ${task}\n\nResearch steps and results:\n${stepDetails}\n\nSynthesize the final answer.`,
        },
      ],
      temperature: 0.3,
      maxTokens: 4096,
    },
    onChunk
  );

  const citations = extractCitationsFromSteps(steps);

  return { result: { answer, citations }, usage };
}

function extractCitationsFromSteps(steps: AgentStep[]): Citation[] {
  const citations: Citation[] = [];
  const seen = new Set<string>();

  for (const step of steps) {
    if (!step.result?.success || !step.action) continue;
    const data = step.result.data as Record<string, unknown>;
    const tool = step.action.tool;

    if (tool === "web_search" && Array.isArray(data.results)) {
      for (const r of data.results as Record<string, string>[]) {
        const key = r.url || r.title;
        if (key && !seen.has(key)) {
          seen.add(key);
          citations.push({
            title: r.title ?? "Web result",
            url: r.url,
            source: "web_search",
            snippet: r.snippet,
          });
        }
      }
    } else if (tool === "web_scrape") {
      const key = data.url as string;
      if (key && !seen.has(key)) {
        seen.add(key);
        citations.push({
          title: (data.title as string) ?? "Webpage",
          url: key,
          source: "web_scrape",
          snippet: (data.description as string) ?? undefined,
        });
      }
    } else if (tool === "drive_search" && Array.isArray(data.files)) {
      for (const f of data.files as Record<string, string>[]) {
        const key = f.name || f.id;
        if (key && !seen.has(key)) {
          seen.add(key);
          citations.push({
            title: f.name ?? "Drive file",
            source: "drive_search",
            snippet: f.snippet,
          });
        }
      }
    } else if (tool === "vector_search" && Array.isArray(data.results)) {
      for (const r of data.results as Array<Record<string, unknown>>) {
        const doc = (r.document ?? r) as Record<string, unknown>;
        const meta = doc.metadata as Record<string, string> | undefined;
        const key = (doc.id as string) || meta?.source;
        if (key && !seen.has(key)) {
          seen.add(key);
          citations.push({
            title: meta?.source ?? "Document",
            source: "vector_search",
            snippet: typeof doc.content === "string" ? doc.content.slice(0, 200) : undefined,
          });
        }
      }
    }
  }

  return citations;
}

export { extractCitationsFromSteps };
