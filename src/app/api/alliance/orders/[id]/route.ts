import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth/admin";
import { verifyKookGuildMembership } from "@/lib/alliance/kook";
import { claimProcurementQuantity, recordProcurementDelivery, transitionOrder, type ProcurementOrder, type ProcurementOrderStatus } from "@/lib/alliance-domain/orders";
import { getSupabase } from "@/storage/database/supabase-client";
import { checkRateLimit, getClientIp } from "@/lib/auth/rate-limit";
import { rejectCrossOriginRequest } from "@/lib/auth/request-security";
import { matchesMemberAccountId } from "@/lib/alliance-domain/account-identity";

export const dynamic = "force-dynamic";

const actionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("claim"), lineId: z.string().min(1), quantity: z.number().int().positive() }),
  z.object({ action: z.literal("deliver"), assignmentId: z.string().min(1), quantity: z.number().int().positive() }),
  z.object({ action: z.literal("complete") }),
  z.object({ action: z.literal("cancel") }),
  z.object({ action: z.literal("transition"), status: z.enum(["open", "partially_assigned", "in_progress", "delivered", "completed", "cancelled"]) }),
]);

type RawOrder = {
  id: string;
  order_no: string;
  buyer_id: string;
  buyer_member_id: number | string | null;
  lines: unknown;
  goods_silver: number | string;
  service_fee_bps: number | string;
  service_fee_silver: number | string;
  service_fee_points: number | string;
  settlement_method: "silver" | "points";
  silver_due: number | string;
  points_due: number | string;
  settlement_warning: string;
  status: ProcurementOrder["status"];
  assignments: unknown;
  allow_multiple_providers?: boolean | null;
  max_providers?: number | string | null;
  min_claim_quantity?: number | string | null;
  revision?: number | string | null;
  created_at: string;
  updated_at?: string;
};

function asArray<T>(value: unknown): T[] {
  return Array.isArray(value) ? value as T[] : [];
}

const storedLineSchema = z.object({
  id: z.string().trim().min(1).max(128),
  itemKey: z.string().trim().min(1).max(128),
  name: z.string().trim().min(1).max(128),
  quantity: z.number().int().positive().max(999999),
  unitSilver: z.number().int().nonnegative().max(9_000_000_000),
  quality: z.string().max(32).nullable().optional(),
  qualityConstraint: z.literal("none").optional(),
});

const storedAssignmentSchema = z.object({
  id: z.string().trim().min(1).max(128),
  lineId: z.string().trim().min(1).max(128),
  providerId: z.string().trim().min(1).max(128),
  quantity: z.number().int().positive().max(999999),
  deliveredQuantity: z.number().int().nonnegative().max(999999),
  status: z.enum(["assigned", "accepted", "delivered", "cancelled"]),
});

function toOrder(row: RawOrder): ProcurementOrder {
  const parsedLines = z.array(storedLineSchema).max(100).safeParse(row.lines);
  const parsedAssignments = z.array(storedAssignmentSchema).max(10000).safeParse(row.assignments);
  if (!parsedLines.success || !parsedAssignments.success) throw new Error("订单明细数据无效，请联系平台管理员");
  const lineIds = new Set<string>();
  for (const line of parsedLines.data) {
    if (lineIds.has(line.id)) throw new Error("订单包含重复物品行编号，无法安全操作");
    lineIds.add(line.id);
  }
  const lines = parsedLines.data as ProcurementOrder["lines"];
  const assignments = parsedAssignments.data as ProcurementOrder["assignments"];
  const feeBps = Number(row.service_fee_bps) || 0;
  const feeSilver = Number(row.service_fee_silver) || 0;
  if (typeof row.allow_multiple_providers !== "boolean") throw new Error("订单缺少有效接单策略");
  const maxProviders = row.max_providers == null ? null : Number(row.max_providers);
  const minClaimQuantity = Number(row.min_claim_quantity);
  if ((maxProviders !== null && (!Number.isSafeInteger(maxProviders) || maxProviders < 1 || maxProviders > 100)) || !Number.isSafeInteger(minClaimQuantity) || minClaimQuantity < 1 || minClaimQuantity > 999999) {
    throw new Error("订单接单策略数据无效，请联系平台管理员");
  }
  return {
    id: row.id,
    orderNo: row.order_no,
    buyerId: row.buyer_id,
    lines,
    goodsSilver: Number(row.goods_silver) || 0,
    serviceQuote: { type: "service", baseSilver: Number(row.goods_silver) || 0, feeBps, feePercent: feeBps / 100, serviceFeeSilver: feeSilver, totalSilverEquivalent: (Number(row.goods_silver) || 0) + feeSilver, serviceFeePoints: Number(row.service_fee_points) || 0, serviceFeeConversion: { silver: feeSilver, points: Number(row.service_fee_points) || 0, remainderSilver: 0, rounding: "ceil", silverPerPoint: 10000 } },
    settlement: { method: row.settlement_method, goodsSilver: Number(row.goods_silver) || 0, serviceFeeSilver: feeSilver, serviceFeePoints: Number(row.service_fee_points) || 0, silverDue: Number(row.silver_due) || 0, pointsDue: Number(row.points_due) || 0, warning: row.settlement_warning },
    status: row.status,
    assignments,
    claimPolicy: {
      allowMultipleProviders: row.allow_multiple_providers,
      maxProviders,
      minClaimQuantity,
    },
    createdAt: row.created_at,
  };
}

export async function GET(_request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "请先登录联盟平台" }, { status: 401 });
  const { id } = await context.params;
  const { data, error } = await getSupabase().from("alliance_service_orders").select("*").eq("id", id).maybeSingle();
  if (error) return NextResponse.json({ error: "读取订单失败" }, { status: 503 });
  if (!data) return NextResponse.json({ error: "订单不存在" }, { status: 404 });
  const row = data as unknown as RawOrder;
  const isBuyer = matchesMemberAccountId(row.buyer_id, session.id);
  const isPublic = ["open", "partially_assigned"].includes(row.status);
  const isAssignedProvider = asArray<{ providerId?: string; status?: string }>(row.assignments)
    .some((assignment) => assignment.status !== "cancelled" && String(assignment.providerId) === String(session.id));
  if (!isBuyer && !isPublic && !isAssignedProvider && !session.admin) return NextResponse.json({ error: "无权查看该订单" }, { status: 403 });
  if (!isBuyer && !session.admin) {
    const publicAssignments = asArray<{ id: string; lineId: string; quantity: number; deliveredQuantity: number; status: string; providerId?: string }>(row.assignments)
      .filter((assignment) => !isAssignedProvider || String(assignment.providerId) === String(session.id))
      .map(({ id: assignmentId, lineId, quantity, deliveredQuantity, status }) => ({ id: assignmentId, lineId, quantity, deliveredQuantity, status }));
    return NextResponse.json({ data: { ...row, buyer_id: "anonymous", buyer_member_id: null, assignments: publicAssignments } });
  }
  return NextResponse.json({ data });
}

export async function PATCH(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const originError = rejectCrossOriginRequest(request);
  if (originError) return originError;
  const rate = checkRateLimit(`alliance-order-action:${getClientIp(request)}`, { windowMs: 60_000, max: 60, blockMs: 60_000 });
  if (!rate.allowed) return NextResponse.json({ error: "订单操作过于频繁，请稍后再试" }, { status: 429, headers: { "Retry-After": String(rate.retryAfterSec) } });
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "请先登录联盟平台" }, { status: 401 });
  const { id } = await context.params;
  const parsed = actionSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message || "订单操作参数有误" }, { status: 400 });
  const { data, error } = await getSupabase().from("alliance_service_orders").select("*").eq("id", id).maybeSingle();
  if (error || !data) return NextResponse.json({ error: "订单不存在" }, { status: 404 });
  const row = data as unknown as RawOrder;
  const order = toOrder(row);
  const action = parsed.data;
  try {
    let next = order;
    if (action.action === "claim") {
      const membership = await verifyKookGuildMembership(session.id);
      if (!membership.joinedGuild) return NextResponse.json({ error: "服务者必须先绑定 KOOK 并加入服务频道" }, { status: 403 });
      const { data: identity, error: identityError } = await getSupabase().from("alliance_identity_verifications").select("status").eq("member_id", session.id).maybeSingle();
      if (identityError || identity?.status !== "verified") return NextResponse.json({ error: "服务者必须先完成游戏身份审核" }, { status: 403 });
      next = claimProcurementQuantity(order, { lineId: action.lineId, providerId: String(session.id), quantity: action.quantity });
    } else if (action.action === "deliver") {
      const assignment = order.assignments.find((item) => item.id === action.assignmentId);
      if (!assignment || String(assignment.providerId) !== String(session.id)) return NextResponse.json({ error: "只有该交付批次的服务者可以提交交付" }, { status: 403 });
      next = recordProcurementDelivery(order, action.assignmentId, action.quantity);
    } else if (action.action === "complete") {
      if (!matchesMemberAccountId(order.buyerId, session.id) && !session.admin) return NextResponse.json({ error: "只有需求方可以确认完成" }, { status: 403 });
      // 需求方和平台管理员都必须走同一条数据库结算 RPC，避免管理员路径只改状态而漏记积分流水。
      // RPC 内部仍会锁定订单、校验 delivered 状态并以幂等键写入扣款流水。
      const actorMemberId = matchesMemberAccountId(order.buyerId, session.id) ? session.id : Number(row.buyer_member_id);
      if (!Number.isInteger(actorMemberId) || actorMemberId <= 0) return NextResponse.json({ error: "订单缺少需求方身份，无法安全结算" }, { status: 409 });
      const { data: completed, error: settleError } = await getSupabase().rpc("alliance_complete_service_order", {
        p_order_id: id,
        p_actor_member_id: actorMemberId,
      });
      if (settleError) return NextResponse.json({ error: `订单结算失败：${settleError.message}` }, { status: 409 });
      return NextResponse.json({ data: completed });
    } else if (action.action === "cancel") {
      if (!matchesMemberAccountId(order.buyerId, session.id) && !session.admin) return NextResponse.json({ error: "只有需求方或平台管理员可以取消" }, { status: 403 });
      next = transitionOrder(order, "cancelled");
    } else {
      // 手动跳转状态会绕过接单/交付状态机。普通需求方只能通过 claim/deliver/complete/cancel
      // 推进订单，只有平台管理员可以执行受领域状态机约束的人工修复。
      if (!session.admin) return NextResponse.json({ error: "只有平台管理员可以人工调整订单状态" }, { status: 403 });
      next = transitionOrder(order, action.status as ProcurementOrderStatus);
    }
    const revision = row.revision == null ? null : Number(row.revision);
    // updated_at 只有毫秒精度，刚创建的订单可能在同一毫秒被并发操作。revision 是数据库递增版本，
    // 必须作为并发条件，缺失或非法时拒绝写入，不能回退到只按 id 更新。
    if (revision == null || !Number.isSafeInteger(revision) || revision < 0) {
      return NextResponse.json({ error: "订单缺少有效版本号，请先执行最新迁移并刷新订单" }, { status: 409 });
    }
    const updatedAt = new Date().toISOString();
    let saveQuery = getSupabase().from("alliance_service_orders").update({ status: next.status, assignments: next.assignments, updated_at: updatedAt, revision: revision + 1 }).eq("id", id).eq("revision", revision);
    if (row.updated_at) saveQuery = saveQuery.eq("updated_at", row.updated_at);
    const { data: saved, error: saveError } = await saveQuery.select("*").single();
    if (!saveError && !saved) return NextResponse.json({ error: "订单已被其他操作更新，请刷新后重试" }, { status: 409 });
    if (saveError && /multiple rows|0 rows|No rows/i.test(saveError.message)) return NextResponse.json({ error: "订单已被其他操作更新，请刷新后重试" }, { status: 409 });
    if (saveError) return NextResponse.json({ error: `保存订单失败：${saveError.message}` }, { status: 503 });
    return NextResponse.json({ data: saved });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "订单操作失败" }, { status: 400 });
  }
}
