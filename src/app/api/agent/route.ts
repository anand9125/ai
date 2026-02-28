import { NextRequest } from "next/server";
import { runAgent } from "@/core/agent";
import { agentRequestSchema } from "@/types";
import type { AgentEvent } from "@/types";
import {
  withRequestLog,
  applyRateLimit,
  parseBody,
  createSSEStream,
  sseResponse,
} from "@/lib/api-utils";
import { generateId } from "@/lib/utils";
import { prisma } from "@/lib/db";
import { requireSession } from "@/lib/session";
import { runWithRequestUserIdAsync } from "@/lib/request-context";

export const maxDuration = 120;

export async function POST(req: NextRequest): Promise<Response> {
  return withRequestLog(req, async (_req, requestId) => {
    const session = await requireSession().catch(() => null);
    if (!session) {
      return Response.json({ error: "Not authenticated" }, { status: 401 });
    }

    const rateCheck = applyRateLimit(_req);
    if (rateCheck.error) return rateCheck.error;

    const parsed = await parseBody(_req, agentRequestSchema);
    if (parsed.error) return parsed.error;

    const { task, maxSteps, conversationId } = parsed.data;
    const runId = generateId();
    const convId = conversationId ?? generateId();
    const { stream, send, close } = createSSEStream();

    const dbRun = await prisma.queryRun.create({
      data: {
        id: runId,
        task,
        status: "running",
        userId: session.userId,
        conversationId: convId,
      },
    });

    let previousTurns: Array<{ task: string; answer: string }> = [];
    if (conversationId) {
      const prev = await prisma.queryRun.findMany({
        where: {
          conversationId,
          userId: session.userId,
          id: { not: runId },
          status: "completed",
        },
        orderBy: { createdAt: "asc" },
        select: { task: true, answer: true },
        take: 10,
      });
      previousTurns = prev
        .filter((r): r is typeof r & { answer: string } => r.answer !== null)
        .map((r) => ({ task: r.task, answer: r.answer }));
    }

    send({ type: "conversation_id", conversationId: convId });

    const emitEvent = (event: AgentEvent): void => {
      send(event);
    };

    void runWithRequestUserIdAsync(session.userId, async () => {
      try {
        const { result, usage } = await runAgent(
          { task, maxSteps, runId, conversationId: convId, previousTurns },
          emitEvent
        );

        await prisma.$transaction([
          ...result.steps
            .filter((s) => s.action)
            .map((s) =>
              prisma.queryStep.create({
                data: {
                  id: s.id,
                  runId: dbRun.id,
                  index: s.index,
                  reasoning: s.reasoning,
                  tool: s.action?.tool ?? null,
                  args: (s.action?.args as Record<string, string>) ?? undefined,
                  success: s.result?.success ?? null,
                  result: (s.result?.data as object) ?? undefined,
                  durationMs: s.durationMs ?? null,
                  timestamp: new Date(s.timestamp),
                },
              })
            ),
          prisma.queryRun.update({
            where: { id: dbRun.id },
            data: {
              answer: result.answer,
              status: result.status,
              totalSteps: result.totalSteps,
              durationMs: result.durationMs,
              promptTokens: usage.promptTokens,
              completionTokens: usage.completionTokens,
              estimatedCost: usage.estimatedCost,
            },
          }),
        ]);
      } catch (err) {
        await prisma.queryRun
          .update({
            where: { id: dbRun.id },
            data: {
              status: "error",
              answer: err instanceof Error ? err.message : "Unknown error",
            },
          })
          .catch(() => {});

        send({
          type: "error",
          error: err instanceof Error ? err.message : "Unknown error",
        });
      } finally {
        close();
      }
    });

    return sseResponse(stream, {
      ...rateCheck.headers,
      "X-Request-Id": requestId,
      "X-Run-Id": runId,
      "X-Conversation-Id": convId,
    });
  });
}
