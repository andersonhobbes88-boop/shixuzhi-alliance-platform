import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { calcCost } from "@/lib/calc/engine";
import { EQUIPMENT_LEVELS } from "@/lib/calc/types";
import { getMarkupSettings, getMaterialMarkupMap, listArtifactPrices, listEquipment, listMaterialPrices } from "@/lib/data/pricing";
import { listAlliancePrices } from "@/lib/alliance/catalog";
import { quoteMaterialExchange, quoteService, quoteEquipment } from "@/lib/alliance-domain/pricing";
import { checkRateLimit, getClientIp } from "@/lib/auth/rate-limit";

export const dynamic = "force-dynamic";

const bodySchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("material"), itemKey: z.string().trim().min(3), quantity: z.number().int().positive().max(999999) }),
  z.object({ type: z.literal("service"), baseSilver: z.number().int().nonnegative(), feeBps: z.number().int().nonnegative().max(10000).optional() }),
  z.object({ type: z.literal("equipment"), equipmentId: z.number().int().positive(), level: z.enum(EQUIPMENT_LEVELS), quantity: z.number().int().positive().max(9999) }),
]);

export async function POST(request: NextRequest) {
  const rate = checkRateLimit(`alliance-quote:${getClientIp(request)}`, { windowMs: 60 * 60_000, max: 120, blockMs: 10 * 60_000 });
  if (!rate.allowed) return NextResponse.json({ error: "报价请求过于频繁，请稍后再试" }, { status: 429, headers: { "Retry-After": String(rate.retryAfterSec) } });
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message || "报价参数有误" }, { status: 400 });
  try {
    if (parsed.data.type === "service") {
      return NextResponse.json({ data: quoteService(parsed.data.baseSilver, { feeBps: parsed.data.feeBps }) });
    }
    if (parsed.data.type === "material") {
      const materialInput = parsed.data;
      const [, material, tier] = materialInput.itemKey.split(":");
      const allianceRow = listAlliancePrices({ q: material, limit: 1000 }).find((item) => item.itemSourceKey === materialInput.itemKey && item.tier === tier);
      const rows = allianceRow ? [] : await listMaterialPrices();
      const legacyRow = rows.find((item) => item.material === material && item.tier === `T${tier}`);
      const unitSilver = Math.floor(Number(allianceRow?.price ?? legacyRow?.price) || 0);
      if (!allianceRow && !legacyRow) return NextResponse.json({ error: "未找到该材料的市场价格" }, { status: 404 });
      if (unitSilver <= 0) return NextResponse.json({ error: "该材料价格尚未同步，暂时不能生成积分兑换报价" }, { status: 409 });
      return NextResponse.json({ data: { ...quoteMaterialExchange({ itemKey: materialInput.itemKey, name: `${material}${tier}`, unitSilver }, materialInput.quantity), priceSource: allianceRow?.sourceName ?? "原万事屋价格库", observedAt: allianceRow?.observedAt ?? null, historical: Boolean(allianceRow?.metadata?.historical) } });
    }
    const equipmentInput = parsed.data;
    if (equipmentInput.type !== "equipment") return NextResponse.json({ error: "报价类型不支持" }, { status: 400 });
    const [equipment, materialPrices, artifactPrices, markups] = await Promise.all([listEquipment(), listMaterialPrices(), listArtifactPrices(), getMarkupSettings()]);
    const item = equipment.find((row) => row.id === equipmentInput.equipmentId);
    if (!item) return NextResponse.json({ error: "未找到该装备" }, { status: 404 });
    let materialMarkups: Record<string, number> = {};
    try { materialMarkups = await getMaterialMarkupMap(); } catch { materialMarkups = {}; }
    const calculated = calcCost({ equipment: item, level: equipmentInput.level, quantity: equipmentInput.quantity, materialPrices, artifactPrices, markups, materialMarkups });
    const unitSilver = Math.max(0, Math.ceil(Number(calculated.marketPricePerUnit || calculated.memberPricePerUnit || 0)));
    const result = quoteEquipment({ itemKey: String(item.id), name: item.display_name || item.name, quantity: equipmentInput.quantity, unitSilver });
    const pendingPrice = Boolean(calculated.notReady) || unitSilver <= 0;
    return NextResponse.json({ data: { ...result, unitSilver: pendingPrice ? null : result.unitSilver, pricePending: pendingPrice, level: equipmentInput.level, imageUrl: item.image_url || "", marketPricePerUnit: pendingPrice ? null : calculated.marketPricePerUnit, marketPriceTotal: pendingPrice ? null : calculated.marketPriceTotal, memberPricePerUnit: pendingPrice ? null : calculated.memberPricePerUnit, memberPriceTotal: pendingPrice ? null : calculated.memberPriceTotal, costPerUnit: pendingPrice ? null : calculated.costPerUnit, costTotal: pendingPrice ? null : calculated.costTotal, notReady: calculated.notReady, warnings: calculated.warnings } });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "报价计算失败" }, { status: 503 });
  }
}
