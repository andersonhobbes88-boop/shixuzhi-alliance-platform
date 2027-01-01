import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth/admin";
import { silverToPoints } from "@/lib/alliance-domain/points-ledger";
import { getSupabase } from "@/storage/database/supabase-client";
import { checkRateLimit, getClientIp } from "@/lib/auth/rate-limit";
import { rejectCrossOriginRequest } from "@/lib/auth/request-security";
import { readAllianceMember } from "@/lib/alliance-domain/alliance-account-store";

export const dynamic = "force-dynamic";

const issueSchema = z.object({
  action: z.enum(["issue_silver", "issue_material", "redeem", "service_fee"]),
  points: z.number().int().positive().max(9_000_000_000_000_000).optional(),
  silver: z.number().int().nonnegative().max(9_000_000_000_000_000).optional(),
  quantity: z.number().int().positive().max(9_000_000).optional(),
  unitSilver: z.number().int().positive().max(9_000_000_000).optional(),
  itemKey: z.string().trim().max(128).optional(),
  sourceRef: z.string().trim().min(1).max(128),
  memo: z.string().trim().max(255).default(""),
  idempotencyKey: z.string().trim().min(8).max(160),
  // 管理员可为指定会员记账。targetAccountId 只接受纯数字会员键或 member:<id>，
  // 不接受任意账户字符串，避免把积分流水写到无法审计的账户。
  targetMemberId: z.number().int().positive().optional(),
  targetAccountId: z.string().trim().regex(/^(?:member:)?\d+$/).optional(),
  metadata: z.record(z.string(), z.unknown()).default({}),
});

type EntryRow = {
  id: string;
  account_id: string;
  kind: string;
  direction: "credit" | "debit";
  points: number | string;
  silver_value: number | string;
  source_ref: string;
  idempotency_key: string;
  memo: string;
  metadata: Record<string, unknown>;
  created_at: string;
};

function snapshot(rows: EntryRow[]) {
  let credited = 0;
  let debited = 0;
  for (const row of rows) {
    const points = Number(row.points) || 0;
    if (row.direction === "credit") credited += points;
    else debited += points;
  }
  return { balance: credited - debited, credited, debited, entryCount: rows.length };
}

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "请先登录联盟平台" }, { status: 401 });
  const client = getSupabase();
  const [{ data, error }, { data: summary, error: summaryError }] = await Promise.all([client.from("alliance_point_entries").select(
    "id,account_id,kind,direction,points,silver_value,source_ref,idempotency_key,memo,metadata,created_at",
  ).eq("account_id", String(session.id)).order("created_at", { ascending: false }).limit(200), client.rpc("alliance_point_snapshot", { p_account_id: String(session.id) })]);
  if (error || summaryError) return NextResponse.json({ error: "读取积分台账失败，请确认联盟台账迁移已执行" }, { status: 503 });
  const rows = (data ?? []) as unknown as EntryRow[];
  const row = Array.isArray(summary) ? summary[0] : summary;
  return NextResponse.json({ data: { accountId: String(session.id), snapshot: row ? { balance: Number(row.balance) || 0, credited: Number(row.credited) || 0, debited: Number(row.debited) || 0, entryCount: Number(row.entry_count) || 0 } : snapshot(rows), entries: rows } });
}

export async function POST(request: NextRequest) {
  const originError = rejectCrossOriginRequest(request);
  if (originError) return originError;
  const rate = checkRateLimit(`alliance-points:${getClientIp(request)}`, { windowMs: 60_000, max: 30, blockMs: 60_000 });
  if (!rate.allowed) return NextResponse.json({ error: "积分操作过于频繁，请稍后再试" }, { status: 429, headers: { "Retry-After": String(rate.retryAfterSec) } });
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "请先登录联盟平台" }, { status: 401 });
  if (!session.admin) return NextResponse.json({ error: "积分发行和扣除需要平台管理权限" }, { status: 403 });
  const parsed = issueSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message || "积分流水参数有误" }, { status: 400 });
  const input = parsed.data;
  const targetAccountId = input.targetAccountId || (input.targetMemberId ? String(input.targetMemberId) : String(session.id));
  const targetMemberMatch = /^(?:member:)?(\d+)$/.exec(targetAccountId);
  if (!targetMemberMatch) return NextResponse.json({ error: "目标积分账户格式有误" }, { status: 400 });
  const targetMemberId = input.targetMemberId ?? Number(targetMemberMatch[1]);
  if (!Number.isSafeInteger(targetMemberId) || targetMemberId <= 0 || (input.targetAccountId && Number(targetMemberMatch[1]) !== targetMemberId)) {
    return NextResponse.json({ error: "目标会员 ID 与积分账户不一致" }, { status: 400 });
  }
  if (targetMemberId !== session.id) {
    const { data: target, error: targetError } = await readAllianceMember(getSupabase(), targetMemberId);
    if (targetError) return NextResponse.json({ error: "读取目标会员失败" }, { status: 503 });
    if (!target || !target.active) return NextResponse.json({ error: "目标会员不存在或已停用" }, { status: 404 });
  }
  let kind: string;
  let direction: "credit" | "debit";
  let points: number;
  let silverValue = 0;
  if (input.action === "issue_silver") {
    const silver = input.silver;
    if (typeof silver !== "number" || !Number.isInteger(silver) || silver < 10_000) return NextResponse.json({ error: "银币金额必须至少达到 10,000" }, { status: 400 });
    const conversion = silverToPoints(silver, "floor");
    if (conversion.points <= 0) return NextResponse.json({ error: "银币金额不足以兑换 1 积分" }, { status: 400 });
    kind = "silver_exchange";
    direction = "credit";
    points = conversion.points;
    silverValue = silver;
  } else if (input.action === "issue_material") {
    const quantity = input.quantity;
    const unitSilver = input.unitSilver;
    if (!input.itemKey || typeof quantity !== "number" || typeof unitSilver !== "number" || !quantity || !unitSilver) return NextResponse.json({ error: "物资兑换需要 itemKey、quantity 和 unitSilver" }, { status: 400 });
    silverValue = quantity * unitSilver;
    const conversion = silverToPoints(silverValue, "floor");
    if (conversion.points <= 0) return NextResponse.json({ error: "物资价值不足以兑换 1 积分" }, { status: 400 });
    kind = "material_exchange";
    direction = "credit";
    points = conversion.points;
  } else {
    if (!input.points) return NextResponse.json({ error: "扣除积分需要 points" }, { status: 400 });
    kind = input.action === "service_fee" ? "service_fee" : "redemption";
    direction = "debit";
    points = input.points;
    silverValue = input.silver ?? 0;
  }
  const { data, error } = await getSupabase().rpc("alliance_append_point_entry", {
    p_account_id: targetAccountId,
    p_member_id: targetMemberId,
    p_kind: kind,
    p_direction: direction,
    p_points: points,
    p_silver_value: silverValue,
    p_source_ref: input.sourceRef,
    p_idempotency_key: input.idempotencyKey,
    p_memo: input.memo,
    p_metadata: input.metadata,
  });
  if (error) return NextResponse.json({ error: `写入积分台账失败：${error.message}` }, { status: 503 });
  return NextResponse.json({ data: { entry: data, points, silverValue, kind, direction } }, { status: 201 });
}
