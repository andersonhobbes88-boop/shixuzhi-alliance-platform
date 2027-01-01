import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getSupabase } from "@/storage/database/supabase-client";
import { gateByPolicy, requireSuperAdmin, writeAuditLog } from "@/lib/auth/permissions";

export const dynamic = "force-dynamic";

/**
 * 推广订单（仅超级管理员）：
 * - GET：推广奖励流水（member_transactions.type='promo'）+ 订单消费金额 + 被邀请用户 + 邀请人 + 汇总
 * - DELETE：敏感操作验证后删除推广奖励记录（纠错用），同步重算相关订单 promo_reward 基准
 */

interface PromotionRow {
  id: number; // 流水 id（删除用）
  createdAt: string;
  orderId: number | null;
  orderNo: string;
  buyerId: number | null; // 被邀请用户（消费方）
  buyerName: string;
  orderTotal: number; // 订单消费金额（会员价）
  amount: number; // 分成金额（正=发放，负=扣回）
  inviterId: number; // 邀请人（收款方）
  inviterName: string;
  remark: string;
}

export async function GET(req: NextRequest) {
  try {
    await requireSuperAdmin();
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message || "仅核心管理员可查看推广订单" }, { status: 403 });
  }
  const sb = getSupabase();
  const q = (new URL(req.url).searchParams.get("q") ?? "").trim().toLowerCase();
  const { data: txs, error } = await sb
    .from("member_transactions")
    .select("id, member_id, order_id, amount, remark, created_at")
    .eq("type", "promo")
    .order("id", { ascending: false })
    .limit(500);
  if (error) return NextResponse.json({ error: "读取推广记录失败: " + error.message }, { status: 500 });

  const orderIds = Array.from(new Set((txs ?? []).map((t) => t.order_id as number | null).filter((v): v is number => v != null)));
  const orderMap = new Map<number, { orderNo: string; buyerId: number | null; total: number }>();
  if (orderIds.length > 0) {
    const { data: orows } = await sb
      .from("orders")
      .select("id, order_no, buyer_name, member_id, total_price")
      .in("id", orderIds);
    for (const o of orows ?? []) {
      orderMap.set(o.id as number, {
        orderNo: o.order_no as string,
        buyerId: (o.member_id as number | null) ?? null,
        total: Number(o.total_price ?? 0),
      });
    }
  }

  const memberIds = new Set<number>();
  for (const t of txs ?? []) memberIds.add(Number(t.member_id ?? 0));
  for (const o of orderMap.values()) if (o.buyerId != null) memberIds.add(o.buyerId);
  const nameMap = new Map<number, string>();
  const midList = Array.from(memberIds).filter((v) => v > 0);
  if (midList.length > 0) {
    const { data: mrows } = await sb.from("members").select("id, name").in("id", midList);
    for (const m of mrows ?? []) nameMap.set(m.id as number, m.name as string);
  }

  const rows: PromotionRow[] = (txs ?? []).map((t) => {
    const order = t.order_id != null ? orderMap.get(t.order_id as number) : undefined;
    const inviterId = Number(t.member_id ?? 0);
    return {
      id: t.id as number,
      createdAt: t.created_at as string,
      orderId: (t.order_id as number | null) ?? null,
      orderNo: order?.orderNo ?? "—",
      buyerId: order?.buyerId ?? null,
      buyerName: order?.buyerId != null ? nameMap.get(order.buyerId) || "已注销会员" : "—",
      orderTotal: order?.total ?? 0,
      amount: Math.round(Number(t.amount ?? 0)),
      inviterId,
      inviterName: nameMap.get(inviterId) || "会员",
      remark: (t.remark as string) ?? "",
    };
  });

  let records = rows;
  if (q) {
    records = rows.filter(
      (r) =>
        r.buyerName.toLowerCase().includes(q) ||
        r.inviterName.toLowerCase().includes(q) ||
        r.orderNo.toLowerCase().includes(q),
    );
  }

  const summary = {
    issued: Math.round(records.filter((r) => r.amount > 0).reduce((s, r) => s + r.amount, 0)),
    reversed: Math.round(-records.filter((r) => r.amount < 0).reduce((s, r) => s + r.amount, 0)),
    net: Math.round(records.reduce((s, r) => s + r.amount, 0)),
    orderCount: new Set(records.map((r) => r.orderId).filter((v): v is number => v != null)).size,
  };

  return NextResponse.json({ data: { records, summary } });
}

const deleteSchema = z.object({
  ids: z.array(z.number().int().positive()).min(1, "请选择要删除的推广记录").max(200),
});

export async function DELETE(req: NextRequest) {
  let admin;
  try {
    admin = await requireSuperAdmin();
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message || "仅核心管理员可删除推广记录" }, { status: 403 });
  }
  try {
    await gateByPolicy(req, "promo.delete");
  } catch (e) {
    const code = (e as Error & { code?: string }).code;
    if (code === "SENSITIVE_REQUIRED") return NextResponse.json({ error: "请先完成敏感操作验证", code: "SENSITIVE_REQUIRED" }, { status: 403 });
    return NextResponse.json({ error: (e as Error).message || "需要敏感操作验证" }, { status: 403 });
  }

  let ids: number[];
  try {
    const body = await req.json();
    ids = deleteSchema.parse(body).ids;
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message || "参数不合法" }, { status: 400 });
  }

  const sb = getSupabase();
  // type='promo' 双保险：只允许删除推广奖励流水
  const { data: deleted, error } = await sb
    .from("member_transactions")
    .delete()
    .in("id", ids)
    .eq("type", "promo")
    .select("id, order_id, amount");
  if (error) return NextResponse.json({ error: "删除推广记录失败: " + error.message }, { status: 500 });

  // 相关订单的 promo_reward 基准重算为剩余推广流水净额（防取消订单时按旧基准重复发放）
  const affectedOrderIds = Array.from(
    new Set((deleted ?? []).map((d) => d.order_id as number | null).filter((v): v is number => v != null)),
  );
  for (const oid of affectedOrderIds) {
    const { data: rest } = await sb
      .from("member_transactions")
      .select("amount")
      .eq("order_id", oid)
      .eq("type", "promo");
    const net = (rest ?? []).reduce((s, r) => s + Number(r.amount ?? 0), 0);
    await sb.from("orders").update({ promo_reward: Math.max(0, Math.round(net)) }).eq("id", oid);
  }

  await writeAuditLog({
    admin,
    action: "promo.delete",
    targetType: "member_transactions",
    detail: { ids, deleted: deleted?.length ?? 0, affectedOrders: affectedOrderIds },
    req,
  });

  return NextResponse.json({ deleted: deleted?.length ?? 0, affectedOrders: affectedOrderIds.length });
}
