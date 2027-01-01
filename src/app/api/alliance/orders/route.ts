import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth/admin";
import { createProcurementOrder, type ProcurementLineInput, type SettlementMethod } from "@/lib/alliance-domain/orders";
import { getSupabase } from "@/storage/database/supabase-client";
import { checkRateLimit, getClientIp } from "@/lib/auth/rate-limit";
import { rejectCrossOriginRequest } from "@/lib/auth/request-security";
import { listAlliancePrices } from "@/lib/alliance/catalog";
import { matchesMemberAccountId } from "@/lib/alliance-domain/account-identity";

export const dynamic = "force-dynamic";

const lineSchema = z.object({
  id: z.string().trim().max(128).optional(),
  itemKey: z.string().trim().min(1).max(128),
  name: z.string().trim().min(1).max(128),
  quantity: z.number().int().positive().max(999999),
  unitSilver: z.number().int().nonnegative().max(9_000_000_000),
  quality: z.string().trim().max(32).nullable().optional(),
});

const createSchema = z.object({
  orderNo: z.string().trim().min(3).max(64),
  lines: z.array(lineSchema).min(1).max(100),
  settlementMethod: z.enum(["silver", "points"]),
  allowMultipleProviders: z.boolean().default(true),
  maxProviders: z.number().int().positive().max(100).nullable().default(null),
  minClaimQuantity: z.number().int().positive().max(999999).default(1),
});

async function configuredFeeBps() {
  const { data } = await getSupabase().from("app_settings").select("value").eq("key", "alliance_service_fee_bps").maybeSingle();
  const value = Number((data as { value?: string } | null)?.value);
  return Number.isInteger(value) && value >= 0 && value <= 10000 ? value : 300;
}

export async function GET(request: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "请先登录联盟平台" }, { status: 401 });
  const scope = request.nextUrl.searchParams.get("scope");
  const publicOnly = scope === "public";
  const providerScope = scope === "provider";
  let query = getSupabase().from("alliance_service_orders").select("*").order("created_at", { ascending: false }).limit(100);
  if (publicOnly) query = query.in("status", ["open", "partially_assigned"]);
  else if (!providerScope) query = query.eq("buyer_member_id", session.id);
  const { data, error } = await query;
  if (error) return NextResponse.json({ error: "读取联盟订单失败，请确认订单迁移已执行" }, { status: 503 });
  const rows = providerScope
    ? (data ?? []).filter((row) => Array.isArray(row.assignments) && (row.assignments as { providerId?: string }[]).some((assignment) => String(assignment.providerId) === String(session.id)))
    : data ?? [];
  if (publicOnly) {
    return NextResponse.json({ data: rows.map((row) => ({
      ...row,
      buyer_id: "anonymous",
      buyer_member_id: null,
      assignments: Array.isArray(row.assignments)
        ? (row.assignments as { id: string; lineId: string; quantity: number; deliveredQuantity: number; status: string }[]).map(({ id, lineId, quantity, deliveredQuantity, status }) => ({ id, lineId, quantity, deliveredQuantity, status }))
        : [],
    })) });
  }
  if (providerScope) {
    return NextResponse.json({ data: rows.map((row) => ({
      ...row,
      buyer_id: "anonymous",
      buyer_member_id: null,
      assignments: Array.isArray(row.assignments)
        ? (row.assignments as { id: string; lineId: string; quantity: number; deliveredQuantity: number; status: string; providerId?: string }[]).filter((assignment) => String(assignment.providerId) === String(session.id)).map(({ id, lineId, quantity, deliveredQuantity, status }) => ({ id, lineId, quantity, deliveredQuantity, status }))
        : [],
    })) });
  }
  return NextResponse.json({ data: rows });
}

export async function POST(request: NextRequest) {
  const originError = rejectCrossOriginRequest(request);
  if (originError) return originError;
  const rate = checkRateLimit(`alliance-orders:${getClientIp(request)}`, { windowMs: 60_000, max: 30, blockMs: 60_000 });
  if (!rate.allowed) return NextResponse.json({ error: "订单操作过于频繁，请稍后再试" }, { status: 429, headers: { "Retry-After": String(rate.retryAfterSec) } });
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "请先登录联盟平台" }, { status: 401 });
  const parsed = createSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message || "订单参数有误" }, { status: 400 });
  try {
    // orderNo 是客户端生成的幂等键。重试同一请求时直接返回原订单，避免网络重试产生重复需求。
    // 不向其他用户透露已存在订单的内容，避免订单号探测。
    const { data: existing, error: existingError } = await getSupabase()
      .from("alliance_service_orders")
      .select("*")
      .eq("order_no", parsed.data.orderNo)
      .maybeSingle();
    if (existingError) return NextResponse.json({ error: "订单幂等校验失败，请稍后重试" }, { status: 503 });
    if (existing) {
      if (!matchesMemberAccountId(existing.buyer_id, session.id)) {
        return NextResponse.json({ error: "订单号已被使用，请重新生成订单号" }, { status: 409 });
      }
      return NextResponse.json({ data: existing, replay: true }, { status: 200 });
    }
    const feeBps = await configuredFeeBps();
    const priceRows = listAlliancePrices({ limit: 5000 });
    // 零值代表源库尚未同步，不能进入可接单订单。只把正数快照视为可用价格。
    const priceMap = new Map<string, { value: number; name: string }>();
    for (const row of priceRows) {
      const value = row.price == null ? 0 : Math.floor(Number(row.price));
      if (!Number.isFinite(value) || value <= 0) continue;
      // 兼容目录 itemKey 已含 tier 和旧表把 tier 单独传入两种格式。
      const trustedName = String(row.itemName || "").trim();
      const priced = { value, name: trustedName };
      priceMap.set(`${row.itemSourceKey}|${row.tier || ""}`, priced);
      priceMap.set(`${row.itemSourceKey}|`, priced);
    }
    let needsPriceReview = false;
    const serverLines = parsed.data.lines.map((line) => {
      const serverPrice = priceMap.get(`${line.itemKey}|${line.quality || ""}`) ?? priceMap.get(`${line.itemKey}|`);
      if (serverPrice == null) {
        needsPriceReview = true;
        return line;
      }
      return { ...line, name: serverPrice.name || line.name, unitSilver: serverPrice.value };
    });
    const order = createProcurementOrder({
      orderNo: parsed.data.orderNo,
      buyerId: String(session.id),
      lines: serverLines as ProcurementLineInput[],
      settlementMethod: parsed.data.settlementMethod as SettlementMethod,
      serviceFee: { feeBps },
      claimPolicy: {
        allowMultipleProviders: parsed.data.allowMultipleProviders,
        maxProviders: parsed.data.maxProviders,
        minClaimQuantity: parsed.data.minClaimQuantity,
      },
    });
    const { data, error } = await getSupabase().from("alliance_service_orders").insert({
      id: order.id,
      order_no: order.orderNo,
      buyer_id: order.buyerId,
      buyer_member_id: session.id,
      lines: order.lines,
      goods_silver: order.goodsSilver,
      service_fee_bps: order.serviceQuote.feeBps,
      service_fee_silver: order.serviceQuote.serviceFeeSilver,
      service_fee_points: order.serviceQuote.serviceFeePoints,
      settlement_method: order.settlement.method,
      silver_due: order.settlement.silverDue,
      points_due: order.settlement.pointsDue,
      settlement_warning: order.settlement.warning,
      // 没有服务端价格快照时只能进入草稿，禁止以客户端传入的金额直接公开接单。
      status: needsPriceReview ? "draft" : order.status,
      assignments: order.assignments,
      allow_multiple_providers: order.claimPolicy.allowMultipleProviders,
      max_providers: order.claimPolicy.maxProviders,
      min_claim_quantity: order.claimPolicy.minClaimQuantity,
      created_at: order.createdAt,
      updated_at: order.createdAt,
    }).select("*").single();
    if (error) {
      // 并发重试可能在预检查后先由另一请求成功写入，按幂等语义回读同一订单。
      if (/duplicate|unique/i.test(error.message)) {
        const { data: replay } = await getSupabase().from("alliance_service_orders").select("*").eq("order_no", parsed.data.orderNo).maybeSingle();
        if (replay && matchesMemberAccountId(replay.buyer_id, session.id)) return NextResponse.json({ data: replay, replay: true }, { status: 200 });
        return NextResponse.json({ error: "订单号已被使用，请重新生成订单号" }, { status: 409 });
      }
      return NextResponse.json({ error: `创建订单失败：${error.message}` }, { status: 503 });
    }
    return NextResponse.json({ data }, { status: 201 });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "创建订单失败" }, { status: 400 });
  }
}
