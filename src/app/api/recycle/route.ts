import { currentTiers } from "@/lib/catalog/craft";
import "server-only";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireLogin } from "@/lib/auth/admin";
import { getMaterialMarkupMap, getRecycleRates, getRecycleScope, listMaterialPrices } from "@/lib/data/pricing";
import { buildRecycleSemiMap, recycleUnitPriceOf, type RecycleKind, type RecycleRates } from "@/lib/calc/recycle";

const KINDS = ["raw", "semi"] as const;

const itemSchema = z.object({
  material: z.string().trim().min(1),
  tier: z.string().trim().min(1),
  quantity: z.number().min(0).max(99999),
  kind: z.enum(KINDS).optional().default("raw"),
});

const schema = z.object({
  items: z.array(itemSchema).min(1).max(200),
});

export async function POST(request: NextRequest) {
  try {
    await requireLogin();
  } catch {
    return NextResponse.json({ error: "请先登录后再进行材料回收" }, { status: 401 });
  }

  const parsed = schema.safeParse(await request.json());
  if (!parsed.success) return NextResponse.json({ error: "参数不合法" }, { status: 400 });

  const scope = await getRecycleScope();
  const [prices, markups, rates] = await Promise.all([listMaterialPrices(), getMaterialMarkupMap(), getRecycleRates()]);
  const rawMap = new Map<string, number>();
  for (const p of prices) rawMap.set(`${p.material}|${p.tier}`, Number(p.price) || 0);
  const semiMap = buildRecycleSemiMap(
    prices.map((p) => ({ material: p.material, tier: p.tier, price: Number(p.price) || 0 })),
    markups,
  );

  const lines = [];
  let total = 0;
  const warnings: string[] = [];
  for (const it of parsed.data.items) {
    const kind: RecycleKind = it.kind === "semi" ? "semi" : "raw";
    if (kind === "semi" && !scope.acceptSemi) {
      warnings.push(`${it.material}·${it.tier} 半成品暂未开放收购，请先在后台「材料库」勾选收购半成品`);
      continue;
    }
    if (kind === "raw" && !scope.acceptRaw) {
      warnings.push(`${it.material}·${it.tier} 原材料暂未开放收购，请先在后台「材料库」勾选收购原材料`);
      continue;
    }
    const base = markups.__wangdi && !currentTiers.has(it.tier) ? 0 : recycleUnitPriceOf(kind, it.material, it.tier, rawMap, semiMap, toCalcRates(rates));
    if (!base) {
      warnings.push(`${it.material}·${it.tier} 暂无${kind === "semi" ? "半成品" : "材料"}市价，请联系店主询价`);
    }
    const unit = +base.toFixed(2);
    const subtotal = +(unit * it.quantity).toFixed(2);
    total = +(total + subtotal).toFixed(2);
    lines.push({
      kind,
      material: it.material,
      tier: it.tier,
      quantity: it.quantity,
      unitPrice: unit,
      subtotal,
    });
  }

  return NextResponse.json({
    data: {
      rates,
      rate: rates.rawRate,
      lines,
      total,
      warnings,
    },
  });
}

/** 数据层比例 → 计算层比例 */
function toCalcRates(r: { rawRate: number; semiRate: number }): RecycleRates {
  return { raw: r.rawRate, semi: r.semiRate };
}

// 登录用户获取回收单价表（仅返回按比例折算后的回收单价，不下发原材料原始市价，避免泄露成本），
// 并下发当前回收比例 rates（前台据此显示，与后台「等级与定价 → 回收比例」实时同步）
export async function GET() {
  try {
    await requireLogin();
  } catch {
    return NextResponse.json({ error: "请先登录" }, { status: 401 });
  }
  const scope = await getRecycleScope();
  const [prices, markups, rates] = await Promise.all([listMaterialPrices(), getMaterialMarkupMap(), getRecycleRates()]);
  const calcRates = toCalcRates(rates);
  // 原材料行：仅在勾选「收购原材料」时下发
  const data: { kind: RecycleKind; material: string; tier: string; price: number }[] = [];
  if (scope.acceptRaw) {
    for (const p of prices) {
      if (!(Number(p.price) > 0) || (markups.__wangdi && !currentTiers.has(p.tier))) continue;
      data.push({
        kind: "raw",
        material: p.material,
        tier: p.tier,
        price: +(Number(p.price) * calcRates.raw).toFixed(2),
      });
    }
  }
  // 半成品行：仅在勾选「收购半成品」时下发（单价 = 半成品递推价 × 半成品回收比例）
  if (scope.acceptSemi) {
    const semiMap = buildRecycleSemiMap(
      prices.map((p) => ({ material: p.material, tier: p.tier, price: Number(p.price) || 0 })),
      markups,
    );
    for (const [key, v] of semiMap) {
      if (!(v > 0)) continue;
      const [material, tier] = key.split("|");
        if (markups.__wangdi && !currentTiers.has(tier)) continue;
      data.push({ kind: "semi", material, tier, price: +(v * calcRates.semi).toFixed(2) });
    }
  }
  return NextResponse.json({ data, rates });
}
