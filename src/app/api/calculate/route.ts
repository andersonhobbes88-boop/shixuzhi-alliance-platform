import {quoteDetails} from "@/lib/calc/quote-details";
import { NextResponse } from "next/server";
import { z } from "zod";
import {
  getMarkupSettings,
  getMaterialMarkupMap,
  listArtifactPrices,
  listEquipment,
  listMaterialPrices,
} from "@/lib/data/pricing";
import { calcCost } from "@/lib/calc/engine";
import { EQUIPMENT_LEVELS, type EquipmentLevel } from "@/lib/calc/types";
import { getSalesBlock } from "@/lib/calc/sales";
import { getSession } from "@/lib/auth/admin";
import { getLevel } from "@/lib/data/shop";
import { getClosedLevels, getRuleSwitches, getSemiStockTotals } from "@/lib/data/sale-admin";
import { checkRateLimit, getClientIp } from "@/lib/auth/rate-limit";

export const dynamic = "force-dynamic";

const calcSchema = z.object({
  equipmentId: z.number().int().positive(),
  level: z.enum(EQUIPMENT_LEVELS as unknown as [EquipmentLevel, ...EquipmentLevel[]]),
  quantity: z.number().int().positive().max(999999),
  // 管理员代客结算时可指定会员等级
  levelId: z.number().int().positive().nullable().optional(),
});

export async function POST(request: Request) {
  try {
    const ip = getClientIp(request);
    const rl = checkRateLimit(`calc:${ip}`, { windowMs: 600_000, max: 300, blockMs: 600_000 });
    if (!rl.allowed) {
      return NextResponse.json(
        { error: "操作过于频繁，请稍后再试" },
        { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } },
      );
    }

    const body = (await request.json()) as unknown;
    const parsed = calcSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "参数不合法", detail: parsed.error.flatten() }, { status: 400 });
    }
    const { equipmentId, level, quantity, levelId: requestedLevelId } = parsed.data;

    const session = await getSession();
    const isAdmin = session?.admin ?? false;
    // 制造联盟等级（名称含「制造」）与核心管理员一样可见成本价；售价口径不变
    const canSeeCost = isAdmin || Boolean(session?.levelName?.includes("制造"));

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

    const equipment = equipmentList.find((e) => e.id === equipmentId);
    if (!equipment) return NextResponse.json({ error: "装备不存在" }, { status: 404 });

    // 结算等级：管理员可指定；会员用自身等级；未登录按市场散客
    let memberMarkup: number = markups.marketMarkup;
    let levelName: string | null = null;
    let creditLimit = 0;
    const targetLevelId = isAdmin ? requestedLevelId ?? session?.levelId ?? null : session?.levelId ?? null;
    if (targetLevelId) {
      const lv = await getLevel(targetLevelId);
      if (lv && lv.active) {
        memberMarkup = lv.markup;
        levelName = lv.name;
        creditLimit = lv.creditLimit;
      }
    }

    const result = calcCost({
      equipment,
      level,
      quantity,
      materialPrices,
      artifactPrices,
      markups,
      materialMarkups,
      memberMarkup,
      levelName,
    });

    const sales = getSalesBlock(equipment, level, closedLevels, { zeroTierBan: ruleSwitches.zeroTierBan });

    // 可见成本者（管理员/制造联盟等级）返回完整成本；普通会员/访客只返回会员价口径，不暴露成本
    if (canSeeCost) {
      // 半成品库存跨城剩余（仅管理员/制造类会员可见，普通前台不返回）
      const stockTotals = await getSemiStockTotals();
      const materials = result.materials.map((m) => ({
        ...m,
        stock: stockTotals[`${m.material}:${level}`] ?? 0,
      }));
      return NextResponse.json({
        data: { ...result, materials, saleBlocked: sales.blocked, saleBlockReason: sales.reason },
      });
    }

    const {materials:publicMaterials,artifactUnit,crafting}=quoteDetails(result,memberMarkup,!!materialMarkups.__wangdi);
    const artMajor = Number(level.slice(1, 2));
    const showArtifact =
      Boolean(equipment.artifact_key) && (equipment.artifact_amount ?? 1) > 0 && artMajor >= 4 && artMajor <= 8;

    return NextResponse.json({
      data: {
        equipment: { id: result.equipment.id, display_name: result.equipment.display_name, category: result.equipment.category },
        level: result.level,
        quantity: result.quantity,
        levelName,
        materials: publicMaterials,
        crafting,
        artifact: showArtifact
          ? {
              key: equipment.artifact_key || "神器",
              tier: level.split(".")[0],
              amount: equipment.artifact_amount ?? 1,
              unitPrice:
                equipment.artifact_amount && equipment.artifact_amount > 1
                  ? artifactUnit / equipment.artifact_amount
                  : artifactUnit,
              subtotal: artifactUnit,
            }
          : null,
        pricePerUnit: result.memberPricePerUnit,
        priceTotal: result.memberPriceTotal,
        marketPricePerUnit: result.marketPricePerUnit,
        marketPriceTotal: result.marketPriceTotal,
        discountRate: result.discountRate,
        balance: session?.balance ?? null,
        creditLimit,
        notReady: Boolean(result.notReady),
        warnings: result.notReady ? ["本档暂需询价，请联系店主"] : result.warnings,
        saleBlocked: sales.blocked,
        saleBlockReason: sales.reason,
      },
    });
  } catch (err) {
    console.error("[calculate] failed:", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "计算失败，请检查输入后重试" }, { status: 500 });
  }
}
