// 加工筹备计算引擎（后台「库存管理-加工筹备」）
// 语义：每批加工消耗 rawMul 份本档原材料 + refMul 个引用低档半成品，产出「生效除数」个本档半成品；
//       生效除数 = 1 + 加成系数/100（后台 material_markups 覆盖，未配置回退内置默认除数）。
// 口径（用户确认 2026-09-19）：
//   1) 原料只填数量，价值一律按后台「原材料市价」计算；
//   2) 低档半成品全部现场自给（不做跨档自动递推），各档独立计算；
//   3) 加工批次 = floor(原料数量 / rawMul)，产出 = floor(批次 × 生效除数)（向下取整）；
//   4) 产出价值按加工成本（computeSemiFinishedPrices 市价口径，与后台半成品价格表一致）；
//   5) 「需准备半成品」= 各档加工所需引用半成品按 材料×档位 聚合，并标注本单可自产量与需外备缺口。
import {
  computeSemiFinishedPrices,
  effectiveDivisor,
  getTierFormula,
  type MaterialMarkupMap,
} from "./semi-finished";
import { MATERIAL_TIERS, type MaterialName, type MaterialTier } from "./types";

export interface ProcessingInputItem {
  material: MaterialName;
  tier: MaterialTier;
  quantity: number;
}

/** 单条加工产出明细（有公式且数量 > 0） */
export interface ProcessingLine {
  material: MaterialName;
  tier: MaterialTier;
  quantity: number;
  rawPrice: number;
  rawValue: number;
  rawMul: number;
  divisor: number;
  batches: number;
  refTier: MaterialTier | null;
  refNeeded: number;
  refUnitPrice: number;
  refValue: number;
  outputQty: number;
  semiUnitPrice: number;
  outputValue: number;
}

/** 无加工公式档（T4.4/T5.4/T6.4/T7.4/T8.4）的原料登记 */
export interface ProcessingBlockedLine {
  material: MaterialName;
  tier: MaterialTier;
  quantity: number;
  rawPrice: number;
  rawValue: number;
}

/** 需准备的引用半成品聚合行（按 材料×档位） */
export interface RefSummaryRow {
  material: MaterialName;
  tier: MaterialTier;
  needed: number;
  selfProduced: number;
  toPrepare: number;
  unitPrice: number;
  value: number;
}

export interface ProcessingPlan {
  lines: ProcessingLine[];
  blocked: ProcessingBlockedLine[];
  refSummary: RefSummaryRow[];
  rawTotalValue: number;
  refTotalQty: number;
  refTotalValue: number;
  outTotalQty: number;
  outTotalValue: number;
  missingPrice: { material: MaterialName; tier: MaterialTier }[];
}

const MATERIAL_ORDER: MaterialName[] = ["木", "铁", "石", "棉", "皮"];

export function computeProcessingPlan(
  items: ProcessingInputItem[],
  rawPrices: Record<string, number>,
  markups?: MaterialMarkupMap
): ProcessingPlan {
  const semi = computeSemiFinishedPrices(rawPrices, markups);
  const lines: ProcessingLine[] = [];
  const blocked: ProcessingBlockedLine[] = [];
  const missingPrice: { material: MaterialName; tier: MaterialTier }[] = [];
  const refAgg = new Map<string, number>();
  let rawTotalValue = 0;
  let outTotalQty = 0;
  let outTotalValue = 0;

  for (const it of items) {
    if (!(it.quantity > 0)) continue;
    const key = `${it.material}:${it.tier}`;
    const rawPrice = rawPrices[key] ?? 0;
    const rawValue = Math.round(it.quantity * rawPrice);
    rawTotalValue += rawValue;
    const formula = getTierFormula(it.material, it.tier);
    if (!formula) {
      blocked.push({ material: it.material, tier: it.tier, quantity: it.quantity, rawPrice, rawValue });
      continue;
    }
    if (rawPrice === 0) missingPrice.push({ material: it.material, tier: it.tier });

    const batches = Math.floor(it.quantity / formula.rawMul);
    const refNeeded = batches * formula.refMul;
    const refTier = formula.ref ?? null;
    const refUnitPrice = refTier ? semi[`${it.material}:${refTier}`] ?? 0 : 0;
    const refValue = Math.round(refNeeded * refUnitPrice);
    const divisor = effectiveDivisor(it.material, it.tier, markups);
    const outputQty = Math.floor(batches * divisor);
    const semiUnitPrice = semi[key] ?? 0;
    const outputValue = Math.round(outputQty * semiUnitPrice);

    lines.push({
      material: it.material,
      tier: it.tier,
      quantity: it.quantity,
      rawPrice,
      rawValue,
      rawMul: formula.rawMul,
      divisor,
      batches,
      refTier,
      refNeeded,
      refUnitPrice,
      refValue,
      outputQty,
      semiUnitPrice,
      outputValue,
    });
    outTotalQty += outputQty;
    outTotalValue += outputValue;
    if (refTier && refNeeded > 0) {
      const refKey = `${it.material}:${refTier}`;
      refAgg.set(refKey, (refAgg.get(refKey) ?? 0) + refNeeded);
    }
  }

  const outputMap = new Map<string, number>(lines.map((l) => [`${l.material}:${l.tier}`, l.outputQty] as const));
  const refSummary: RefSummaryRow[] = [...refAgg.entries()]
    .map(([key, needed]) => {
      const [material, tier] = key.split(":") as [MaterialName, MaterialTier];
      const selfProduced = outputMap.get(key) ?? 0;
      const toPrepare = Math.max(0, needed - selfProduced);
      const unitPrice = semi[key] ?? 0;
      return { material, tier, needed, selfProduced, toPrepare, unitPrice, value: Math.round(toPrepare * unitPrice) };
    })
    .sort(
      (a, b) =>
        MATERIAL_ORDER.indexOf(a.material) - MATERIAL_ORDER.indexOf(b.material) ||
        MATERIAL_TIERS.indexOf(a.tier) - MATERIAL_TIERS.indexOf(b.tier)
    );

  const refTotalQty = refSummary.reduce((s, r) => s + r.toPrepare, 0);
  const refTotalValue = refSummary.reduce((s, r) => s + r.value, 0);

  return {
    lines,
    blocked,
    refSummary,
    rawTotalValue,
    refTotalQty,
    refTotalValue,
    outTotalQty,
    outTotalValue,
    missingPrice,
  };
}
