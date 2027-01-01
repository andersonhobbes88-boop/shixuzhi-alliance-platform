import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/auth/admin";
import { reviewLoadoutContent } from "@/lib/ai/loadout-assist";
import { z } from "zod";

/** 草稿审核：无需已保存方案，按 memberId 每日限 10 次 */
const DRAFT_REVIEW_LIMIT = 10;
const DRAFT_REVIEW_WINDOW_MS = 24 * 60 * 60 * 1000;
const draftReviewCounts = new Map<number, { count: number; resetAt: number }>();

const bodySchema = z.object({
  name: z.string().max(35).optional(),
  description: z.string().max(2000).optional(),
  items: z.array(z.string().max(60)).max(200).optional(),
  tags: z.array(z.string().max(20)).max(10).optional(),
});

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "未登录" }, { status: 401 });

  const body = await req.json().catch(() => ({}));
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "参数错误" }, { status: 400 });

  const now = Date.now();
  const record = draftReviewCounts.get(session.id) ?? { count: 0, resetAt: now + DRAFT_REVIEW_WINDOW_MS };
  if (now > record.resetAt) record.count = 0;
  if (record.count >= DRAFT_REVIEW_LIMIT) {
    return NextResponse.json({ error: `今日草稿审核次数已用完（${DRAFT_REVIEW_LIMIT}次/日），请明日再试` }, { status: 429 });
  }

  const result = await reviewLoadoutContent(req, {
    name: parsed.data.name ?? "",
    description: parsed.data.description ?? "",
    items: parsed.data.items ?? [],
    tags: parsed.data.tags ?? [],
  });
  if (!result) return NextResponse.json({ error: "AI 审核服务繁忙，请稍后重试" }, { status: 503 });

  record.count += 1;
  draftReviewCounts.set(session.id, record);
  return NextResponse.json({
    data: {
      passed: result.result === "safe",
      level: result.result,
      summary: result.summary,
      issues: result.issues,
      advice: result.advice,
      remaining: DRAFT_REVIEW_LIMIT - record.count,
    },
  });
}
