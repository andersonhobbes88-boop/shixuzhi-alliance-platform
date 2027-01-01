import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth/admin";
import { createRating, RATING_TEMPLATES } from "@/lib/alliance-domain/ratings";
import { getSupabase } from "@/storage/database/supabase-client";
import { checkRateLimit, getClientIp } from "@/lib/auth/rate-limit";
import { rejectCrossOriginRequest } from "@/lib/auth/request-security";
import { matchesMemberAccountId } from "@/lib/alliance-domain/account-identity";

export const dynamic = "force-dynamic";

const submitSchema = z.object({
  orderId: z.string().trim().min(1).max(128),
  targetId: z.string().trim().min(1).max(128),
  targetRole: z.enum(["provider", "requester"]),
  stars: z.number().int().min(1).max(5),
  selectedTemplateIds: z.array(z.string().trim().min(1).max(64)).max(10).default([]),
});

export async function GET(request: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "请先登录联盟平台" }, { status: 401 });
  const orderId = request.nextUrl.searchParams.get("orderId")?.trim();
  if (orderId) {
    const { data: order, error: orderError } = await getSupabase().from("alliance_service_orders").select("buyer_id,status,assignments").eq("id", orderId).maybeSingle();
    if (orderError || !order) return NextResponse.json({ error: "订单不存在" }, { status: 404 });
    const assignments = Array.isArray(order.assignments) ? order.assignments as { providerId?: string; status?: string }[] : [];
    const participant = matchesMemberAccountId(order.buyer_id, session.id) || assignments.some((item) => String(item.providerId) === String(session.id) && item.status !== "cancelled");
    if (!participant && !session.admin && order.status !== "completed") return NextResponse.json({ error: "订单完成前仅参与方可以查看评价" }, { status: 403 });
    const { data, error } = await getSupabase().from("alliance_ratings").select("*").eq("order_id", orderId).order("created_at", { ascending: false });
    if (error) return NextResponse.json({ error: "读取评价失败" }, { status: 503 });
    return NextResponse.json({ data: data ?? [] });
  }
  return NextResponse.json({ data: { templates: RATING_TEMPLATES } });
}

export async function POST(request: NextRequest) {
  const originError = rejectCrossOriginRequest(request);
  if (originError) return originError;
  const rate = checkRateLimit(`alliance-ratings:${getClientIp(request)}`, { windowMs: 60 * 60_000, max: 20, blockMs: 60 * 60_000 });
  if (!rate.allowed) return NextResponse.json({ error: "评价提交过于频繁，请稍后再试" }, { status: 429, headers: { "Retry-After": String(rate.retryAfterSec) } });
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "请先登录联盟平台" }, { status: 401 });
  const parsed = submitSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message || "评价参数有误" }, { status: 400 });
  try {
    const { data: order, error: orderError } = await getSupabase().from("alliance_service_orders").select("buyer_id,status,assignments").eq("id", parsed.data.orderId).maybeSingle();
    if (orderError || !order) return NextResponse.json({ error: "订单不存在" }, { status: 404 });
    if (order.status !== "completed") return NextResponse.json({ error: "订单完成后才可以评价" }, { status: 400 });
    const assignments = Array.isArray(order.assignments) ? order.assignments as { providerId?: string; status?: string }[] : [];
    const isBuyer = matchesMemberAccountId(order.buyer_id, session.id);
    const isProvider = assignments.some((item) => String(item.providerId) === String(session.id) && item.status !== "cancelled");
    let targetId = parsed.data.targetId;
    if (parsed.data.targetRole === "provider") {
      if (!isBuyer || !assignments.some((item) => String(item.providerId) === String(parsed.data.targetId) && item.status !== "cancelled")) return NextResponse.json({ error: "只有需求方可以评价实际服务者" }, { status: 403 });
    } else if (!isProvider || (parsed.data.targetId !== "requester" && !matchesMemberAccountId(parsed.data.targetId, order.buyer_id))) {
      return NextResponse.json({ error: "只有实际服务者可以评价需求方" }, { status: 403 });
    } else {
      // 服务者的订单列表会匿名化需求方，使用 requester 哨兵值后由服务端写入真实订单账户键。
      targetId = String(order.buyer_id);
    }
    const rating = createRating({ ...parsed.data, targetId, raterId: String(session.id), raterDisplayName: session.name });
    const { data, error } = await getSupabase().from("alliance_ratings").insert({
      id: rating.id,
      order_id: rating.orderId,
      rater_id: rating.raterId,
      rater_member_id: session.id,
      rater_display_name: rating.raterDisplayName,
      target_id: rating.targetId,
      target_role: rating.targetRole,
      stars: rating.stars,
      selected_templates: rating.selectedTemplates,
      created_at: rating.createdAt,
    }).select("*").single();
    if (error) {
      if (error.code === "23505" || /unique|duplicate/i.test(error.message)) {
        return NextResponse.json({ error: "你已经对该服务对象评价过了" }, { status: 409 });
      }
      return NextResponse.json({ error: `保存评价失败：${error.message}` }, { status: 503 });
    }
    return NextResponse.json({ data }, { status: 201 });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "评价提交失败" }, { status: 400 });
  }
}
