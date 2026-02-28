import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireSession } from "@/lib/session";

export async function GET(req: NextRequest): Promise<Response> {
  const session = await requireSession().catch(() => null);
  if (!session) {
    return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  }

  const { searchParams } = req.nextUrl;
  const limit = Math.min(Number(searchParams.get("limit") ?? 20), 100);
  const cursor = searchParams.get("cursor") ?? undefined;
  const search = searchParams.get("search") ?? undefined;
  const withStats = searchParams.get("stats") === "true";

  const where = {
    userId: session.userId,
    ...(search ? { task: { contains: search, mode: "insensitive" as const } } : {}),
  };

  const runs = await prisma.queryRun.findMany({
    where,
    take: limit + 1,
    ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      task: true,
      answer: true,
      status: true,
      totalSteps: true,
      durationMs: true,
      promptTokens: true,
      completionTokens: true,
      estimatedCost: true,
      conversationId: true,
      createdAt: true,
      user: { select: { id: true, name: true, email: true } },
    },
  });

  const hasMore = runs.length > limit;
  const items = hasMore ? runs.slice(0, limit) : runs;
  const nextCursor = hasMore ? items[items.length - 1]?.id : null;

  if (withStats) {
    const [totalRuns, aggregates] = await Promise.all([
      prisma.queryRun.count({ where }),
      prisma.queryRun.aggregate({
        where,
        _avg: { durationMs: true, estimatedCost: true },
        _sum: { promptTokens: true, completionTokens: true, estimatedCost: true },
      }),
    ]);
    const completedRuns = await prisma.queryRun.count({
      where: { ...where, status: "completed" },
    });

    return NextResponse.json({
      items,
      nextCursor,
      stats: {
        totalRuns,
        completedRuns,
        successRate: totalRuns > 0 ? completedRuns / totalRuns : 0,
        avgDurationMs: Math.round(aggregates._avg.durationMs ?? 0),
        totalTokens:
          (aggregates._sum.promptTokens ?? 0) +
          (aggregates._sum.completionTokens ?? 0),
        totalCost: aggregates._sum.estimatedCost ?? 0,
      },
    });
  }

  return NextResponse.json({ items, nextCursor });
}
