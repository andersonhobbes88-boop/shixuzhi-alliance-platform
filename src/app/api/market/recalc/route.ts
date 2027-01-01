import "server-only";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireLogin, AdminAuthError } from "@/lib/auth/admin";
import { canSeeMarketCost } from "@/lib/auth/cost-visibility";
import { evaluateMarketAccess } from "@/lib/data/market";
import { getLevel } from "@/lib/data/shop";
import { listEquipment, listMaterialPrices, listArtifactPrices, getMarkupSettings, getMaterialMarkupMap } from "@/lib/data/pricing";
import { analyzeMarketItems, summarizeMarketItems } from "@/lib/calc/market";

export const dynamic = "force-dynamic";

const schema = z.object({
  items: z
    .array(
      z.object({
        name: z.string().trim().min(1),
        rawName: z.string().trim().optional(),
        baseLevel: z.number().int().min(1).max(20),
        enchant: z.number().int().min(0).max(20),
        quantity: z.number().int().min(0).max(99999),
        unitPrice: z.number().min(0),
        isEquipment: z.boolean().optional(),
        equipmentId: z.number().int().positive().optional(),
      }),
    )
    .min(1)
    .max(300),
});

/** 黑市计算重算：前端手动修正（装备/档位/单价）后免识别直接重算（登录 + 黑市权限门禁） */
export async function POST(req: NextRequest) {
  try {
    const session = await requireLogin();
    const access = await evaluateMarketAccess({ id: session.id, role: session.role, levelId: session.levelId ?? null });
    if (!access.allowed) {
      return NextResponse.json({ error: access.reasonText, access: { allowed: false, reason: access.reason } }, { status: 403 });
    }

    const parsed = schema.safeParse(await req.json());
    if (!parsed.success) return NextResponse.json({ error: "参数不合法" }, { status: 400 });

    const [equipment, materialPrices, artifactPrices, markups, materialMarkups] = await Promise.all([
      listEquipment(),
      listMaterialPrices(),
      listArtifactPrices(),
      getMarkupSettings(),
      getMaterialMarkupMap(),
    ]);

    // 价格口径与 analyze 一致：按当前会话身份决定制造成本 / 会员价（倒卖差价）
    const level = session.levelId != null ? await getLevel(session.levelId).catch(() => null) : null;
    const priceBasis = canSeeMarketCost(session.role, level?.name ?? null) ? "mfg" : "member";

    const items = analyzeMarketItems(parsed.data.items, {
      equipment,
      materialPrices,
      artifactPrices,
      markups,
      materialMarkups,
      priceBasis,
      memberMarkup: level?.markup ?? 0,
    });
    return NextResponse.json({ data: { items, summary: summarizeMarketItems(items), priceBasis } });
  } catch (err) {
    if (err instanceof AdminAuthError) {
      return NextResponse.json({ error: "请先登录" }, { status: 401 });
    }
    console.error("[market/recalc POST]", err);
    return NextResponse.json({ error: err instanceof Error ? err.message : "重算失败" }, { status: 500 });
  }
}
