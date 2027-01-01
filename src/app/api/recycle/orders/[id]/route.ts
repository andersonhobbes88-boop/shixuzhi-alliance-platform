import { currentTiers } from "@/lib/catalog/craft";
import { operate, operations } from "@/lib/data/operations";
import {syncMemberLevel} from "@/lib/data/member-level";
import "server-only";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth/admin";
import { getMaterialMarkupMap, getRecycleRates, getRecycleScope, listMaterialPrices } from "@/lib/data/pricing";
import { changeBalance, deleteRecycleOrder } from "@/lib/data/shop";
import { buildRecycleSemiMap, recycleUnitPriceOf, type RecycleKind } from "@/lib/calc/recycle";
import { DELIVERY_PLACES, DELIVERY_TIMES, RECYCLE_PAYOUT_METHODS } from "@/lib/calc/recycle-options";
import { getSupabase } from "@/storage/database/supabase-client";

const PAYOUT_METHODS = RECYCLE_PAYOUT_METHODS.map((m) => m.value) as [string, ...string[]];

// 会员修改本人单（仅 pending 可改）
const updateSchema = z.object({
  action: z.literal("update"),
  lines: z
    .array(
      z.object({
        material: z.string().trim().min(1).max(32),
        tier: z.string().trim().min(1).max(16),
        quantity: z.number().int().positive().max(99_999),
        expectedUnit: z.number().positive().finite().optional(),
        kind: z.enum(["raw", "semi"]).optional().default("raw"),
      })
    )
    .min(1)
    .max(500),
  payoutMethod: z.enum(PAYOUT_METHODS).optional(),
  deliveryPlace: z.string().trim().min(1).max(32).optional(),
  deliveryTime: z.string().trim().min(1).max(64).optional(),
  note: z.string().trim().max(255).optional(),
});

// 会员取消本人单（仅 pending 可取消）
const cancelSchema = z.object({
  action: z.literal("cancel"),
  cancelReason: z.string().trim().max(255).optional().default(""),
});

// 管理员流转状态
const statusSchema = z.object({
  city:z.enum(["yellow","red","green","white"]).optional(),
  action: z.literal("status").optional(),
  status: z.enum(["confirmed", "done", "cancelled", "pending"]),
  note: z.string().max(255).optional(),
});

const patchSchema = z.union([updateSchema, cancelSchema, statusSchema]);

export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "请先登录" }, { status: 401 });
  const { id } = await ctx.params;
  const oid = Number(id);
  if (!Number.isInteger(oid)) return NextResponse.json({ error: "参数不合法" }, { status: 400 });

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "请求体不是合法 JSON" }, { status: 400 });
  }
  const parsed = patchSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "参数不合法" }, { status: 400 });
  const d = parsed.data;

  const { data: order, error: fetchErr } =  await getSupabase()
    .from("recycle_orders")
    .select("*")
    .eq("id", oid)
    .maybeSingle();
  if (fetchErr || !order) return NextResponse.json({ error: "回收单不存在" }, { status: 404 });

  const isAdmin = session.role === "admin";

  // 会员只能操作本人单
  if (!isAdmin && order.member_id !== session.id) {
    return NextResponse.json({ error: "只能操作自己提交的回收单" }, { status: 403 });
  }

  if (operations) {
    const origin = await getSupabase().from("sx_returns").select("recycle_id").eq("recycle_id",oid).maybeSingle();
    if (origin.error || !origin.data) return NextResponse.json({error:"旧单需单独核对，不自动入库或改价"},{status:409});
  }
  const now = new Date().toISOString();

  // ---- 会员：取消本人单 ----
  if (d.action === "cancel") {
    if (isAdmin) return NextResponse.json({ error: "管理员请使用状态流转" }, { status: 400 });
    if (order.status !== "pending") {
      return NextResponse.json({ error: "仅待确认的回收单可以取消" }, { status: 422 });
    }
    const { data, error } = await getSupabase()
      .from("recycle_orders")
      .update({ status: "cancelled", cancel_reason: d.cancelReason, updated_at: now })
      .eq("id", oid).eq("status", "pending").eq("member_id",session.id)
      .select()
      .single();
    if (error || !data) return NextResponse.json({ error: "状态已变，请刷新后重试" }, { status: 409 });
    return NextResponse.json({ data });
  }

  // ---- 会员：修改本人单 ----
  if (d.action === "update") {
    if (isAdmin) return NextResponse.json({ error: "管理员请使用状态流转" }, { status: 400 });
    if (order.status !== "pending") {
      return NextResponse.json({ error: "仅待确认的回收单可以修改" }, { status: 422 });
    }
    if (d.deliveryPlace && !DELIVERY_PLACES.includes(d.deliveryPlace as (typeof DELIVERY_PLACES)[number])) {
      return NextResponse.json({ error: "请选择有效的交付地点" }, { status: 400 });
    }
    if (d.deliveryTime && !DELIVERY_TIMES.includes(d.deliveryTime as (typeof DELIVERY_TIMES)[number])) {
      return NextResponse.json({ error: "请选择有效的可交付时间段" }, { status: 400 });
    }

    // 收购范围校验：未勾选的品类拒绝写入
    const scope = await getRecycleScope();
    const offKind = d.lines.find((l) => (l.kind === "semi" && !scope.acceptSemi) || (l.kind === "raw" && !scope.acceptRaw));
    if (offKind) {
      return NextResponse.json(
        { error: `${offKind.material}·${offKind.tier} 的${offKind.kind === "semi" ? "半成品" : "原材料"}暂未开放收购` },
        { status: 422 }
      );
    }

    const [mr, markups, rates] = await Promise.all([listMaterialPrices(), getMaterialMarkupMap(), getRecycleRates()]);
    const rawRows = mr.map((r) => ({ material: r.material, tier: r.tier, price: Number(r.price) || 0 }));
    const rawMap = new Map<string, number>();
    for (const r of rawRows) rawMap.set(`${r.material}|${r.tier}`, r.price);
    const semiMap = buildRecycleSemiMap(rawRows, markups);
    const calcRates = { raw: rates.rawRate, semi: rates.semiRate };
    const merged = new Map<string, { kind: RecycleKind; material: string; tier: string; quantity: number }>();
    for (const l of d.lines) {
      const kind: RecycleKind = l.kind === "semi" ? "semi" : "raw";
      const key = `${kind}|${l.material}|${l.tier}`;
      const cur = merged.get(key);
      if (cur) cur.quantity += l.quantity;
      else merged.set(key, { kind, material: l.material, tier: l.tier, quantity: l.quantity });
    }
    if ([...merged.values()].some(l => l.quantity > 99_999)) return NextResponse.json({error:"合并后数量过大"},{status:422});
    const detail = Array.from(merged.values()).map((l) => {
      const unit = markups.__wangdi && !currentTiers.has(l.tier) ? 0 : +recycleUnitPriceOf(l.kind, l.material, l.tier, rawMap, semiMap, calcRates).toFixed(2);
      return {
        kind: l.kind,
        material: l.material,
        tier: l.tier,
        quantity: l.quantity,
        unitPrice: +unit.toFixed(2),
        subtotal: +(unit * l.quantity).toFixed(2),
      };
    });
    if(detail.some(x=>!(x.unitPrice>0)))return NextResponse.json({error:"缺价材料请先询价"},{status:422});
    const prices = new Map(detail.map(l => [l.kind+"|"+l.material+"|"+l.tier,l.unitPrice]));
    if (d.lines.some(l => (operations || l.expectedUnit != null) && l.expectedUnit !== prices.get(l.kind+"|"+l.material+"|"+l.tier))) {
      return NextResponse.json({error:"回收单价有变，请核对更新后的总额再提交",reprice:true},{status:409});
    }
    const total = detail.reduce((s, x) => s + x.subtotal, 0);

    const  updates: Record<string, unknown> = { lines: detail, total, updated_at: now };
    if (d.payoutMethod !== undefined) updates.payout_method = d.payoutMethod;
    if (d.deliveryPlace !== undefined) updates.delivery_place = d.deliveryPlace;
    if (d.deliveryTime !== undefined) updates.delivery_time = d.deliveryTime;
    if (d.note !== undefined) updates.note = d.note;

    const { data, error } = await getSupabase()
      .from("recycle_orders")
      .update(updates)
      .eq("id", oid).eq("status", "pending").eq("member_id",session.id)
      .select()
      .single();
    if (error || !data) return NextResponse.json({ error: "状态已变，请刷新后重试" }, { status: 409 });
    return NextResponse.json({ data });
  }

  // ---- 管理员：状态流转（按策略决定是否需敏感验证）----
  let admin;
  try {
    const { requirePermission, gateByPolicy } = await import("@/lib/auth/permissions");
    admin = await requirePermission("recycle");
    await gateByPolicy(req, "recycle.approve");
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message || "仅授权管理员可审批回收单" }, { status: 403 });
  }

  const status = d.status;
  if (operations && (order.status==="done" || order.status==="cancelled")) return NextResponse.json({error:"订单已结清或取消，请刷新"},{status:409});
  if(operations && status==="done" && !d.city) return NextResponse.json({error:"请选择实际到货城市"},{status:422});
  const updates: Record<string, unknown> = { status, updated_at: now, operator_id: admin.id, operator_name: admin.name };
  if (d.note !== undefined) updates.note = d.note;

  // 完成且「充入会员余额」且尚未入账 → 一次性结付
  if (!operations && status === "done" && order.payout_method === "balance" && !order.balance_applied) {
    await changeBalance({
      memberId: order.member_id as number,
      type: "recharge",
      amount: Number(order.total),
      operator: { id: admin.id, name: admin.name },
      remark: `材料回收结付（单号 ${order.order_no}）`,
    });
    updates.balance_applied = true;
  }

  const {data,error}=operations && status==="done"?
    await operate("receive",{id:oid,actor:admin.id,actorName:admin.name,city:d.city}).then(data=>({data,error:null})).catch((e:Error)=>({data:null,error:e})):
    await getSupabase().from("recycle_orders").update(updates).eq("id",oid).eq("status",order.status).select().single();
  if(operations && error) return NextResponse.json({error:status==="done"?"请确认到货城市、回收单状态和入库记录后重试":"状态已变，请刷新"},{status:409});
  if(operations && status==="done" && order.payout_method==="balance")await syncMemberLevel(order.member_id).catch(()=>{});
  if (error) {
    console.error("[recycle-order] status update failed:", error.message);
    return NextResponse.json({ error: "更新回收单失败，请稍后再试" }, { status: 500 });
  }
  const { writeAuditLog } = await import("@/lib/auth/permissions");
  await writeAuditLog({
    admin,
    action: "recycle." + status,
    targetType: "recycle_order",
    targetId: oid,
    detail: { orderNo: order.order_no, memberName: order.member_name ?? null },
    req,
  });
  // 状态变更 → 通知回收单提交人（待处理/处理中不通知，避免打扰）
  if (order.member_id) {
    const { createNotification } = await import("@/lib/data/notifications");
    const STATUS_TEXT: Record<string, string> = {
      confirmed: "已确认，请按时交付材料",
      done: "已完成，回收款项已按结算方式处理",
      cancelled: "已取消" + (order.cancel_reason ? `（原因：${order.cancel_reason}）` : ""),
      pending: "已被退回待确认",
    };
    const text = STATUS_TEXT[status];
    if (text) {
      void createNotification({
        memberId: Number(order.member_id),
        type: "recycle",
        title: `回收单 ${order.order_no} ${text}`,
        content: `处理人：${admin.name}`,
        link: "/account?tab=recycle",
      });
    }
  }
  return NextResponse.json({ data });
}

// 物理删除回收单：会员可删除本人「待确认/已取消」单；管理员经敏感校验可删除任意单
// （已完成且已充入余额的单会自动写一笔等额 consume 冲回）。各端共用同一 recycle_orders 表，删除后重拉即联动。
export async function DELETE(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "请先登录" }, { status: 401 });
  const { id } = await ctx.params;
  const oid = Number(id);
  if (!Number.isInteger(oid)) return NextResponse.json({ error: "参数不合法" }, { status: 400 });

  if (operations) return NextResponse.json({error:"请使用取消保留回收记录，已结清订单须单独对账"},{status:409});
  const sb = getSupabase();
  const { data: order, error: fetchErr } = await sb
    .from("recycle_orders")
    .select("*")
    .eq("id", oid)
    .maybeSingle();
  if (fetchErr) return NextResponse.json({ error: "读取回收单失败" }, { status: 500 });
  if (!order) return NextResponse.json({ error: "回收单不存在" }, { status: 404 });

  const isAdmin = session.role === "admin";

  // 非管理员：仅能删除本人单，且仅限 pending/cancelled
  if (!isAdmin) {
    if (order.member_id !== session.id) {
      return NextResponse.json({ error: "只能删除自己提交的回收单" }, { status: 403 });
    }
    if (order.status !== "pending" && order.status !== "cancelled") {
      return NextResponse.json({ error: "已确认/已完成的回收单无法自行删除，请联系铁铁处理" }, { status: 422 });
    }
  } else {
    // 管理员：需回收审批权限 + 独立「删除回收单」敏感操作验证（涉及余额冲回，强制红线）
    let admin;
    try {
      const { requirePermission, gateByPolicy } = await import("@/lib/auth/permissions");
      admin = await requirePermission("recycle");
      await gateByPolicy(req, "recycle.delete");
    } catch (e) {
      return NextResponse.json({ error: (e as Error).message || "仅授权管理员可删除回收单" }, { status: 403 });
    }

    try {
      const result = await deleteRecycleOrder(oid, { id: admin.id, name: admin.name });
      const { writeAuditLog } = await import("@/lib/auth/permissions");
      await writeAuditLog({
        admin,
        action: "recycle.delete",
        targetType: "recycle_order",
        targetId: oid,
        detail: {
          orderNo: result.orderNo,
          memberName: order.member_name ?? null,
          reversed: result.reversed,
          reversedAmount: result.reversedAmount,
        },
        req,
      });
      return NextResponse.json({ data: { ok: true, ...result } });
    } catch (e) {
      return NextResponse.json({ error: (e as Error).message || "删除回收单失败" }, { status: 500 });
    }
  }

  // 会员删除（仅 pending/cancelled，不涉及余额入账，无需冲正）
  const { error } = await sb.from("recycle_orders").delete().eq("id", oid).eq("member_id", session.id);
  if (error) return NextResponse.json({ error: "删除回收单失败" }, { status: 500 });
  return NextResponse.json({ data: { ok: true, orderNo: order.order_no, reversed: false, reversedAmount: 0 } });
}
