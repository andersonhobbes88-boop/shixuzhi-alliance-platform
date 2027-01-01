import {quoteDetails} from "@/lib/calc/quote-details";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import "server-only";
import { calcCost } from "@/lib/calc/engine";
import { EQUIPMENT_LEVELS, MATERIAL_TIERS } from "@/lib/calc/types";
import { getSalesBlock } from "@/lib/calc/sales";
import {
  getMarkupSettings,
  getMaterialMarkupMap,
  listArtifactPrices,
  listEquipment,
  listMaterialPrices,
} from "@/lib/data/pricing";
import { getClosedLevels, getRuleSwitches, getSemiStockTotals } from "@/lib/data/sale-admin";
import {requirements,allocate} from "@/lib/parse/supply";
import {ability,canMake} from "@/lib/house/mastery";
import { getLevel } from "@/lib/data/shop";
import { getSession } from "@/lib/auth/admin";
import { canSeeCost as canSeeCostOf } from "@/lib/auth/cost-visibility";
import { checkRateLimit, getClientIp } from "@/lib/auth/rate-limit";

const bodySchema = z.object({
  items: z
    .array(
      z.object({
        equipmentId: z.number().int().positive(),
        level: z.enum(EQUIPMENT_LEVELS),
        quantity: z.number().int().positive().max(9999),
      }),
    )
    .min(1)
    .max(100),
  levelId: z.number().int().positive().optional(),
});

export async function POST(req: NextRequest) {
  // 限流：防批量脚本遍历装备×档位反推价格表；真人按 10 分钟内数百次远达不到阈值
  const ip = getClientIp(req);
  const rl = checkRateLimit(`quote:${ip}`, { windowMs: 600_000, max: 300, blockMs: 600_000 });
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "操作过于频繁，请稍后再试" },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } },
    );
  }

  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: "请求参数有误", details: parsed.error.flatten() },
      { status: 400 },
    );
  }

  const session = await getSession();
  const isAdmin = session?.role === "admin";
  // 制造联盟等级（名称含「制造」）与核心管理员一样可见成本价；售价口径不变
  const canSeeCost = canSeeCostOf(session?.role, session?.levelName);

  let levelId: number | null = null;
  if (session?.role === "member" && session.levelId) levelId = session.levelId;
  // 管理员：显式传 levelId 用于代客按指定会员等级报价；否则按管理员自身所属等级报价
  else if (isAdmin) levelId = parsed.data.levelId ?? session.levelId ?? null;

  let memberMarkup: number | null = null;
  let levelName: string | null = null;
  let creditLimit = 0;
  if (levelId) {
    const lv = await getLevel(levelId);
    if (lv) {
      memberMarkup = lv.markup;
      levelName = lv.name;
      creditLimit = lv.creditLimit;
    }
  }

  const [equipmentList, materialPrices, artifactPrices, markups, materialMarkups, closed, ruleSwitches, stockTotals] =
    await Promise.all([
      listEquipment(),
      listMaterialPrices(),
      listArtifactPrices(),
      getMarkupSettings(),
      getMaterialMarkupMap(),
      getClosedLevels(),
      getRuleSwitches(),
      // 库存合计仅管理员/制造类会员可见（下方按 canSeeCost 注入行内 stock）
      getSemiStockTotals(),
    ]);
  const eqMap = new Map(equipmentList.map((e) => [e.id, e]));
  const closedLevels = closed;

  // 档位市价维护状态（动态）：无递推公式档，或该档 5 种材料原材料市价全部未录入（=0）——
  // 前台等级选择器据此显示「暂无材料市价」样式，替代旧的硬编码集合（T8.1 等补价后自动解除）
  const SEMI_NO_FORMULA_TIERS = new Set(["T4.4", "T5.4", "T6.4", "T7.4", "T8.4"]);
  const rawPriceMap: Record<string, number> = {};
  for (const r of materialPrices) rawPriceMap[`${r.material}:${r.tier}`] = Number(r.price) || 0;
  const noMarketLevels = MATERIAL_TIERS.filter(
    (t) =>
      !Object.keys(materialMarkups).some(k=>k.startsWith("__semi:")&&k.endsWith(":"+t)) && (SEMI_NO_FORMULA_TIERS.has(t) ||
      ["木", "铁", "石", "棉", "皮"].every((m) => (rawPriceMap[`${m}:${t}`] ?? 0) === 0))
  );

  const expertise=await ability()
  const remaining={...stockTotals}
  const lines = parsed.data.items.map((item) => {
    const equipment = eqMap.get(item.equipmentId);
    if (!equipment) return null;
    const bd = calcCost({
      equipment,
      level: item.level,
      quantity: item.quantity,
      materialPrices,
      artifactPrices,
      markups,
      materialMarkups,
      memberMarkup,
      levelName,
    });

    const details = quoteDetails(bd,memberMarkup ?? markups.marketMarkup,!!materialMarkups.__wangdi);
    const {artifactUnit,crafting}=details;
    const need=requirements(bd.materials,item.level,item.quantity)
    const delay=!canMake(expertise,equipment.display_name,item.level)?'核实现货或外购':
      Object.entries(need).some(([k,n])=>(remaining[k]??0)<n)?'需补充材料':''
    const materials=details.materials.map(m=>({
      ...m, ...(canSeeCost ? {stock:stockTotals[m.material+":"+item.level] ?? 0} : {})
    }));
    const artMajor = Number(item.level.slice(1, 2));
    const showArtifact =
      Boolean(equipment.artifact_key) && (equipment.artifact_amount ?? 1) > 0 && artMajor >= 4 && artMajor <= 8;
    // 档位销售规则：采集仅 .0、普通装备 .0 显价不销售（规则开关可关）+ 后台出售开关关闭的档位
    const sales = getSalesBlock(equipment, item.level, closedLevels, { zeroTierBan: ruleSwitches.zeroTierBan });

    if(!sales.blocked&&!bd.notReady)allocate(remaining,need)
    return {
      delay,
      equipment: {
        id: equipment.id,
        display_name: equipment.display_name || equipment.name,
        category: equipment.category,
        part: equipment.part,
        image_url: equipment.image_url || "",
      },
      level: item.level,
      quantity: item.quantity,
      levelName: bd.levelName,
      materials,
      crafting,
      artifact: showArtifact
        ? {
            key: equipment.artifact_key || "神器",
            tier: item.level.split(".")[0],
            amount: equipment.artifact_amount ?? 1,
            unitPrice:
              equipment.artifact_amount && equipment.artifact_amount > 1
                ? artifactUnit / equipment.artifact_amount
                : artifactUnit,
            subtotal: artifactUnit,
          }
        : null,
      pricePerUnit: bd.memberPricePerUnit,
      priceTotal: bd.memberPriceTotal,
      marketPricePerUnit: bd.marketPricePerUnit,
      marketPriceTotal: bd.marketPriceTotal,
      discountRate: bd.discountRate,
      ...(canSeeCost
        ? { costPerUnit: bd.costPerUnit, costTotal: bd.costTotal }
        : {}),
      warnings: !canSeeCost && bd.notReady ? ["本档暂需询价，请联系店主"] : bd.warnings,
      notReady: bd.notReady ?? false,
      saleBlocked: sales.blocked,
      saleBlockReason: sales.reason,
    };
  });

  if (lines.some((l) => l === null)) {
    return NextResponse.json({ error: "存在无效的装备 ID" }, { status: 400 });
  }

  return NextResponse.json({
    lines,
    isAdmin: isAdmin ?? false,
    canSeeCost,
    /** 后台「出售开关」关闭的档位（前台等级选择器据此显示暂不出售样式） */
    closedLevels: Array.from(closedLevels),
    /** 档位市价未维护集合（动态计算：无公式档 + 原料价全 0 档），前台据此显示「暂无材料市价」样式 */
    noMarketLevels,
    /** 销售规则开关（前台划线/拦截口径与服务端一致） */
    rules: ruleSwitches,
    viewer: session
      ? {
          id: session.id,
          name: session.name,
          role: session.role,
          levelId: session.levelId,
          levelName: session.levelName,
          balance: session.balance,
          mustChangePassword: session.mustChangePassword,
          creditLimit: session.role === "member" ? creditLimit : null,
        }
      : null,
  });
}
