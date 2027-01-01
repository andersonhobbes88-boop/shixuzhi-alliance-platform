import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/auth/admin";
import { polishDescription } from "@/lib/ai/loadout-assist";
import { z } from "zod";

/** 草稿润色：无需已保存方案，按 memberId 每日限 5 次 */
const DRAFT_POLISH_LIMIT = 5;
const DRAFT_POLISH_WINDOW_MS = 24 * 60 * 60 * 1000;
const draftPolishCounts = new Map<number, { count: number; resetAt: number }>();

const bodySchema = z.object({
  name: z.string().max(35).optional(),
  description: z.string().max(2000).optional(),
  items: z.array(z.string().max(60)).max(200).optional(),
});

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "未登录" }, { status: 401 });

  const body = await req.json().catch(() => ({}));
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "参数错误" }, { status: 400 });

  const now = Date.now();
  const record = draftPolishCounts.get(session.id) ?? { count: 0, resetAt: now + DRAFT_POLISH_WINDOW_MS };
  if (now > record.resetAt) record.count = 0;
  if (record.count >= DRAFT_POLISH_LIMIT) {
    return NextResponse.json({ error: `今日草稿润色次数已用完（${DRAFT_POLISH_LIMIT}次/日），请明日再试` }, { status: 429 });
  }

  const result = await polishDescription(req, {
    name: parsed.data.name ?? "",
    description: parsed.data.description ?? "",
    items: parsed.data.items ?? [],
  });
  if (!result.ok) return NextResponse.json({ error: result.reason ?? "AI 润色失败" }, { status: 400 });

  record.count += 1;
  draftPolishCounts.set(session.id, record);
  return NextResponse.json({ data: { description: result.description, remaining: DRAFT_POLISH_LIMIT - record.count } });
}
