import { canSeeCost } from "@/lib/auth/cost-visibility";
import type { Order } from "@/lib/data/shop";
import { operations } from "@/lib/data/operations";
import {ability,canMake} from "@/lib/house/mastery";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  getMarkupSettings,
  getMaterialMarkupMap,
  listArtifactPrices,
  listEquipment,
  listMaterialPrices,
} from "@/lib/data/pricing";
import { createOrder, listOrders, getMemberById, InsufficientBalanceError } from "@/lib/data/shop";
import { getClosedLevels, getRuleSwitches, deductSemiStock, getSemiStockTotals } from "@/lib/data/sale-admin";
import { pushNewOrderNotify } from "@/lib/data/notify";
import { calcCost } from "@/lib/calc/engine";
import { EQUIPMENT_LEVELS, type EquipmentLevel } from "@/lib/calc/types";
import { getSalesBlock } from "@/lib/calc/sales";
import { getSession } from "@/lib/auth/admin";
import { createNotification, createNotificationsForMembers, listSuperAdminIds } from "@/lib/data/notifications";

export const dynamic = "force-dynamic";

function buyerView(order: Order) {
  const { totalCost: _cost, markup: _markup, promoReward: _reward, invitedBy: _id, items, ...view } = order;
  return { ...view, items: items.map(({ materialCost: _m, artifactCost: _a, costTotal: _c, ...item }) => item) };
}

const itemSchema = z.object({
  expectedPrice:z.number().nonnegative().finite(),
  equipmentId: z.number().int().positive(),
  level: z.enum(EQUIPMENT_LEVELS as unknown as [EquipmentLevel, ...EquipmentLevel[]]),
  quantity: z.number().int().positive().max(999999),
});

const createSchema = z.object({
  requestId:z.string().uuid(),
  buyerName: z.string().trim().max(64).default(""),
  memberId: z.number().int().positive().nullable().optional(),
  paymentMethod: z.enum(["silver", "balance"]).default("silver"),
  source: z.enum(["manual", "ai"]).default("manual"),
  remark: z.string().max(255).optional(),
  items: z.array(itemSchema).min(1).max(100),
  // 材料不足确认：前端弹窗确认「交付会略慢」后携带，跳过库存软检查继续下单
  confirmShortage: z.boolean().optional(),
});

// 登录即可下单：管理员可代任意会员下单；会员仅能给自己下单
export async function POST(request: NextRequest) {
  try {
    const session = await getSession();
    if (!session) return NextResponse.json({ error: "请先登录后再结算" }, { status: 401 });
    const body = (await request.json()) as unknown;
    const parsed = createSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "参数不合法", detail: parsed.error.flatten() }, { status: 400 });
    }
    const input = parsed.data;

    // 会员身份确定：非管理员只能给自己下单；管理员未指定他人时也按本人等级结算
    let memberId = input.memberId ?? session.id;
    if (!session.admin) memberId = session.id;
    // 管理员「代客下单」（指定他人会员）需要 account 权限；给自己下单不受限
    if (session.admin && memberId != null && memberId !== session.id) {
      const { getAdminSession } = await import("@/lib/auth/permissions");
      const admin = await getAdminSession();
      const canPlaceFor = admin?.isSuperAdmin || admin?.permissions.includes("account");
      if (!canPlaceFor) {
        return NextResponse.json({ error: "你没有代客下单权限，请联系店主授权" }, { status: 403 });
      }
    }
    const member = memberId ? await getMemberById(memberId) : null;
    if (memberId && !member) return NextResponse.json({ error: "会员不存在" }, { status: 404 });
    const memberMarkup = member ? member.markup : null;
    const levelName = member?.levelName ?? null;
    const buyerName = member ? member.name : input.buyerName;

    // 非会员用储值支付无意义
    if (input.paymentMethod === "balance" && !member) {
      return NextResponse.json({ error: "散客无法使用会员储值结算，请选择游戏内银币" }, { status: 400 });
    }

    const [equipmentList, materialPrices, artifactPrices, markups, materialMarkups, closedLevels, ruleSwitches] =
      await Promise.all([
        listEquipment(),
        listMaterialPrices(),
        listArtifactPrices(),
        getMarkupSettings(),
        getMaterialMarkupMap(),
        getClosedLevels(),
        getRuleSwitches(),
      ]);
    const byId = new Map(equipmentList.map((e) => [e.id, e]));
    for (const it of input.items) {
      const eq = byId.get(it.equipmentId);
      if (!eq) {
        return NextResponse.json({ error: `装备 ${it.equipmentId} 不存在` }, { status: 404 });
      }
      const sales = getSalesBlock(eq, it.level, closedLevels, { zeroTierBan: ruleSwitches.zeroTierBan });
      if (sales.blocked) {
        return NextResponse.json(
          {
            error: `「${eq.display_name || eq.name} · ${it.level}」不在销售档位：${sales.reason}，请修改后重新下单`,
          },
          { status: 422 },
        );
      }
    }

    const results = input.items.map((it) =>
      calcCost({
        equipment: byId.get(it.equipmentId)!,
        level: it.level,
        quantity: it.quantity,
        materialPrices,
        artifactPrices,
        markups,
        materialMarkups,
        memberMarkup,
        levelName,
      }),
    );

    // 缺少必需价的行不能创建销售单。
    const notReadyNames = results
      .filter((r) => r.notReady)
      .map((r) => (r.equipment as { display_name?: string }).display_name || String(r.equipment.id));
    if (notReadyNames.length > 0) {
      return NextResponse.json(
        { error: `以下装备的材料、神器或配方需要询价：${notReadyNames.join("、")}` },
        { status: 422 },
      );
    }

    // 材料库存不足检查（软约束）：不足时前端弹窗确认「交付会略慢」后可继续下单；确认后跳过
    if (results.some((r,i)=>Math.round(input.items[i].expectedPrice*100)!==Math.round(r.memberPriceTotal*100))) {
      const next=results.reduce((n,r)=>n+r.memberPriceTotal,0);
      return NextResponse.json({error:"价格已变化，更新后合计 "+Math.round(next).toLocaleString("zh-CN")+" 银币。请复核后再次确认。",reprice:true},{status:409});
    }
    const expertise=await ability();
    const review=results.some(r=>!canMake(expertise,r.equipment.display_name,r.level));
    if (!input.confirmShortage) {
      const need = new Map<string, number>();
      for (const r of results) {
        for (const m of r.materials) {
          const key = `${m.material}:${r.level}`;
          need.set(key, (need.get(key) ?? 0) + m.amount * r.quantity);
        }
      }
      const stockTotals = await getSemiStockTotals();
      const insufficient = Array.from(need.entries())
        .map(([key, required]) => {
          const [material, tier] = key.split(":");
          return { material, tier, required, stock: stockTotals[key] ?? 0 };
        })
        .filter((x) => x.stock < x.required);
      if (insufficient.length > 0 || review) {
        return NextResponse.json(
          { error: "需要确认供货时间", needConfirm: true, review, insufficient:canSeeCost(session.role,session.levelName)?insufficient:[] },
          { status: 409 },
        );
      }
    }

    const orderItems = results.map((r) => ({
      equipmentId: r.equipment.id,
      level: r.level,
      quantity: r.quantity,
      breakdown: r,
      priceTotal: r.memberPriceTotal,
    }));

    const totalPrice = Math.round(orderItems.reduce((a, b) => a + b.priceTotal, 0) * 100) / 100;

    const order = await createOrder({
      requestId:input.requestId, delay:input.confirmShortage, review,
      buyerName,
      memberId,
      paymentMethod: input.paymentMethod,
      source: input.source,
      remark: input.remark,
      items: orderItems,
      operator: { id: session.id, name: session.name },
    });

    if ("replay" in order && order.replay) return NextResponse.json({data:{
      id:order.id,orderNo:order.orderNo,totalPrice:order.totalPrice,paymentMethod:order.paymentMethod,charged:order.charged,
      levelName:order.levelName,balanceAfter:member?.balance??null,replay:true
    }});
    // 核心管理员新订单紧急通知（urgent：铃铛红点 + 弹出提醒，轮询 30s 内可见）
    const payLabel = input.paymentMethod === "balance" ? "储值" : "银币";
    const buyerLabel = member?.name || buyerName || (session.role === "admin" ? "管理员代下单" : session.name);
    const qtyTotal = input.items.reduce((a, b) => a + b.quantity, 0);
    try {
      const adminIds = await listSuperAdminIds();
      await createNotificationsForMembers(adminIds, {
        type: "system",
        severity: "urgent",
        title: "新订单待处理",
        content: `订单 ${order.orderNo} · 买家 ${buyerLabel} · ${input.items.length} 项共 ${qtyTotal} 件装备 · 金额 ${order.totalPrice} 银币（${payLabel}结算）`,
        link: "/admin?tab=orders",
        senderId: session.id,
        senderName: session.name,
      });
    } catch (notifyErr) {
      console.error("[orders] super admin notify failed:", notifyErr);
    }

    // 下单人「下单成功」站内通知（含联系交付人员方式；createNotification 自身静默，失败不影响下单）
    if (memberId) {
      try {
        await createNotification({
          memberId,
          type: "system",
          title: "下单成功",
          content: `订单 ${order.orderNo} 已提交成功，共 ${input.items.length} 项 ${qtyTotal} 件装备，合计 ${order.totalPrice} 银币（${payLabel}结算），可在「个人中心-装备订单」查看进度。\n您的下单信息已提醒交付人员或在失序之地游戏内联系铁铁。\n也可进入KOOK频道（https://kook.vip/EV07L8）联系在线管理，谢谢支持～`,
          link: "/account?tab=equip",
        });
      } catch (notifyErr) {
        console.error("[orders] buyer notify failed:", notifyErr);
      }
    }

    // ntfy 手机推送（发后即忘，失败不影响下单主流程）
    pushNewOrderNotify({
      orderNo: order.orderNo,
      buyerLabel,
      itemCount: input.items.length,
      qtyTotal,
      total: order.totalPrice,
      payLabel,
    });

    // 仅旧库兼容模式下单后直接扣减（材料明细 × 数量，tier=订单档位；黄→红→绿→白顺序扣，不足跨城补足；失败不影响订单）
    if (!operations) try {
      const lines = results.flatMap((r) =>
        r.materials.map((m) => ({ material: m.material, tier: r.level, amount: m.amount * r.quantity })),
      );
      const stockResult = await deductSemiStock(lines);
      if (stockResult.shortfall.length) {
        console.warn(
          "[orders] stock shortfall:",
          stockResult.shortfall.map((s) => `${s.material}${s.tier}×${s.amount}`).join("，"),
        );
      }
    } catch (stockErr) {
      console.error("[orders] stock deduct failed:", stockErr);
    }

    return NextResponse.json({
      data: {
        id: order.id,
        orderNo: order.orderNo,
        ...(canSeeCost(session.role,session.levelName) ? { totalCost: order.totalCost } : {}),
        totalPrice,
        paymentMethod: order.paymentMethod,
        charged: order.charged,
        levelName: order.levelName,
        balanceAfter: member ? Math.round((member.balance - (order.charged ? totalPrice : 0)) * 100) / 100 : null,
        items: canSeeCost(session.role,session.levelName) ? order.items : buyerView(order).items,
      },
    });
  } catch (err) {
    if (err instanceof InsufficientBalanceError) {
      return NextResponse.json({ error: "余额不足，超过允许欠款额度，请改选游戏内银币或联系铁铁充值" }, { status: 402 });
    }
    const e = err as Error & { status?: number };
    const message = e instanceof Error ? e.message : "下单失败";
    const status = e.status ?? (message.includes("余额") ? 402 : message.includes("登录") ? 401 : 500);
    return NextResponse.json({ error: message }, { status });
  }
}

// 订单列表：管理员可查全部（支持 buyer 过滤）；会员仅能查本人订单
export async function GET(request: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "未登录" }, { status: 401 });
  try {
    if (!session.admin) {
      const orders = await listOrders({ memberId: session.id });
      return NextResponse.json({ data: canSeeCost(session.role,session.levelName) ? orders : orders.map(buyerView) });
    }
    const { getAdminSession } = await import("@/lib/auth/permissions");
    const admin = await getAdminSession();
    const canViewAll = admin?.isSuperAdmin || admin?.permissions.includes("orders");
    if (!canViewAll) {
      const own = await listOrders({ memberId: session.id });
      return NextResponse.json({ data: own });
    }
    const buyer = request.nextUrl.searchParams.get("buyer") ?? "";
    const status = request.nextUrl.searchParams.get("status") ?? "";
    const validStatus = ["pending", "processing", "completed", "cancelled"].includes(status) ? status : "";
    const orders = await listOrders({ buyer, status: validStatus || undefined });
    return NextResponse.json({ data: orders, operations });
  } catch (err) {
    console.error("[orders:list] failed:", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "读取订单失败，请稍后再试" }, { status: 500 });
  }
}
