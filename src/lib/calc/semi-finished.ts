import { processing } from "@/lib/catalog/processing";
// 半成品市价计算引擎
// 严格复刻《参数配置》表块3（第 22-26 行、B~AB 列，共 27 个档位）的递推公式：
// 半成品价 = (本档原材料市价 × 原料系数 + 引用档半成品价 × 引用系数) / 除数
// 每个材料/档位的原料系数、除数、引用列均与 Excel 单元格逐一对应，不做跨材料归纳。
//
// 列（档位）布局与“引用的低档半成品”：
//   B T2.0            由原料直接推算
//   C T3.0            <- B T2.0
//   D T4.0 E T4.1 F T4.2 G T4.3   <- C T3.0（石 F 特殊 <- B T2.0）
//   H T4.4            无原料价、无公式
//   I T5.0 J T5.1 K T5.2 L T5.3   <- D T4.0 E T4.1 F T4.2 G T4.3
//   M T5.4            无
//   N T6.0 O T6.1 P T6.2 Q T6.3   <- I T5.0 J T5.1 K T5.2 L T5.3
//   R T6.4            无
//   S T7.0 T T7.1 U T7.2 V T7.3   <- N T6.0 O T6.1 P T6.2 Q T6.3
//   W T7.4            无原料价、无公式（半成品按 0 计）
//   X~AA T8.0~T8.3   <- S T7.0 T T7.1 U T7.2 V T7.3（公式与 T7 系一致：原料系数 5、除数同 T7）
//   AB T8.4           无原料价、无公式（半成品按 0 计）
//
// 加成系数（后台可调）：
//   每个档位的「除数」= 1 + 加成系数；除以 2 即加成系数 100%，除以 1.6 即 60%，以此类推。
//   系数按「材料 × 大等级」配置（T4 的加成系数作用于 T4.0~T4.4 全部小档），
//   存储 DB 表 material_markups；未配置时回退内置默认除数（与原 Excel 一致）。
import { MATERIAL_TIERS, type MaterialName, type MaterialTier } from "./types";

type RawPriceMap = Record<string, number>;

/** 半成品加成系数的大等级分组 */
export const MATERIAL_TIER_GROUPS = ["t2", "t3", "t4", "t5", "t6", "t7", "t8"] as const;
export type MaterialTierGroup = (typeof MATERIAL_TIER_GROUPS)[number];

/** 加成系数表：key 为 `${material}:${tierGroup}`（如 "木:t4"），value 为百分比数字（100 表示除以 2） */
export type MaterialMarkupMap = Record<string, number>;

/** 档位 -> 大等级分组（T4.3 -> "t4"，T8.4 -> "t8"） */
export function tierGroupOf(tier: MaterialTier): MaterialTierGroup {
  return `t${tier.slice(1, tier.indexOf("."))}` as MaterialTierGroup;
}

/**
 * 某材料某大等级的默认加成系数（百分比）：由内置默认除数换算 (d-1)*100。
 * 组内小档默认除数不一致时取第一个有公式的档位（未配置时计算仍按各档原始除数）。
 * 返回 null 表示该材料/组无任何公式。
 */
export function defaultMarkupPct(material: MaterialName, group: MaterialTierGroup): number | null {
  const tiers = FORMULAS[material];
  for (const tier of MATERIAL_TIERS) {
    if (tierGroupOf(tier) !== group) continue;
    const formula = tiers[tier];
    if (!formula) continue;
    return Math.round((formula.divisor - 1) * 1000) / 10;
  }
  return null;
}

export interface TierFormula {
  /** 本档原料系数（每批加工消耗的本档原料份数） */
  rawMul: number;
  /** 引用档半成品系数（表内均为 1，即每批消耗 1 个低档半成品） */
  refMul: number;
  /** 除数（默认；每批加工产出的本档半成品个数 = 生效除数） */
  divisor: number;
  /** 引用的低档半成品（T2.0 无引用） */
  ref?: MaterialTier;
}

// 通用档位骨架：原料系数与引用档位（除数按材料在下方覆盖）
// 木 / 铁 / 皮 的除数序列：T2 1.75 / T3 1.8 / T4 1.95 / T5 2 / T6 1.9 / T7 1.8（T8 同 T7）
function buildTiers(div: {
  t2: number;
  t3: number;
  t4: number;
  t5: number;
  t6: number;
  t7: number;
  t8: number;
}): Partial<Record<MaterialTier, TierFormula>> {
  return {
    "T2.0": { rawMul: 1, refMul: 0, divisor: div.t2 },
    "T3.0": { rawMul: 2, refMul: 1, divisor: div.t3, ref: "T2.0" },

    // T4 系全部锚定 T3.0（C 列），原料系数 2
    "T4.0": { rawMul: 2, refMul: 1, divisor: div.t4, ref: "T3.0" },
    "T4.1": { rawMul: 2, refMul: 1, divisor: div.t4, ref: "T3.0" },
    "T4.2": { rawMul: 2, refMul: 1, divisor: div.t4, ref: "T3.0" },
    "T4.3": { rawMul: 2, refMul: 1, divisor: div.t4, ref: "T3.0" },

    // T5 系（I~L）：原料系数 3，引用 T4.0~T4.3（2026-09-21 用户核对修正：每批消耗 3 个本档原料，非 4）
    "T5.0": { rawMul: 3, refMul: 1, divisor: div.t5, ref: "T4.0" },
    "T5.1": { rawMul: 3, refMul: 1, divisor: div.t5, ref: "T4.1" },
    "T5.2": { rawMul: 3, refMul: 1, divisor: div.t5, ref: "T4.2" },
    "T5.3": { rawMul: 3, refMul: 1, divisor: div.t5, ref: "T4.3" },

    // T6 系（N~Q）：原料系数 4，引用 T5.0~T5.3
    "T6.0": { rawMul: 4, refMul: 1, divisor: div.t6, ref: "T5.0" },
    "T6.1": { rawMul: 4, refMul: 1, divisor: div.t6, ref: "T5.1" },
    "T6.2": { rawMul: 4, refMul: 1, divisor: div.t6, ref: "T5.2" },
    "T6.3": { rawMul: 4, refMul: 1, divisor: div.t6, ref: "T5.3" },

    // T7 系（S~V）：原料系数 5，引用 T6.0~T6.3
    "T7.0": { rawMul: 5, refMul: 1, divisor: div.t7, ref: "T6.0" },
    "T7.1": { rawMul: 5, refMul: 1, divisor: div.t7, ref: "T6.1" },
    "T7.2": { rawMul: 5, refMul: 1, divisor: div.t7, ref: "T6.2" },
    "T7.3": { rawMul: 5, refMul: 1, divisor: div.t7, ref: "T6.3" },

    // T8 系（X~AA）：公式与 T7 系一致——原料系数 5、除数同 T7，引用 T7.0~T7.3
    "T8.0": { rawMul: 5, refMul: 1, divisor: div.t8, ref: "T7.0" },
    "T8.1": { rawMul: 5, refMul: 1, divisor: div.t8, ref: "T7.1" },
    "T8.2": { rawMul: 5, refMul: 1, divisor: div.t8, ref: "T7.2" },
    "T8.3": { rawMul: 5, refMul: 1, divisor: div.t8, ref: "T7.3" },
  };
}

const FORMULAS: Record<MaterialName, Partial<Record<MaterialTier, TierFormula>>> = {
  木: buildTiers({ t2: 1.75, t3: 1.8, t4: 1.95, t5: 2, t6: 1.9, t7: 1.8, t8: 1.8 }),
  铁: buildTiers({ t2: 1.75, t3: 1.8, t4: 1.95, t5: 2, t6: 1.9, t7: 1.8, t8: 1.8 }),
  皮: buildTiers({ t2: 1.75, t3: 1.8, t4: 1.95, t5: 2, t6: 1.9, t7: 1.8, t8: 1.8 }),
  // 望帝实测石、棉 T4.2 均取 T3.0。加工参数由后台按系及基础等级覆盖。
  石: buildTiers({ t2: 1.45, t3: 1.45, t4: 1.55, t5: 1.55, t6: 1.55, t7: 1.5, t8: 1.5 }),
  // 棉：除数 1.45 / 1.45 / 1.55(1.6 at T4.3) / 1.55 / 1.55 / 1.5（T8 同 T7 1.5）
  棉: (() => {
    const t = buildTiers({ t2: 1.45, t3: 1.45, t4: 1.55, t5: 1.55, t6: 1.55, t7: 1.5, t8: 1.5 });


    t["T4.3"] = { rawMul: 2, refMul: 1, divisor: 1.6, ref: "T3.0" };
    return t;
  })(),
};

export function isMaterialName(name: string | null | undefined): name is MaterialName {
  return name === "木" || name === "铁" || name === "石" || name === "棉" || name === "皮";
}

/** 某材料某档位的加工公式（rawMul 份原料 + refMul 个引用半成品 → divisor 个产出）；无公式档返回 null */
export function getTierFormula(material: MaterialName, tier: MaterialTier): TierFormula | null {
  return FORMULAS[material]?.[tier] ?? null;
}

/** 生效除数：后台加成系数优先（除数 = 1 + 系数/100），未配置回退内置默认 */
export function effectiveDivisor(
  material: MaterialName,
  tier: MaterialTier,
  markups?: MaterialMarkupMap
): number {
  const f = FORMULAS[material]?.[tier];
  if (!f) return 0;
  const customPct = markups?.[`${material}:${tierGroupOf(tier)}`];
  return typeof customPct === "number" && Number.isFinite(customPct) && customPct >= 0
    ? 1 + customPct / 100
    : f.divisor;
}

/**
 * 计算全部材料 × 27 档的半成品单价。
 * 每档递推结果四舍五入取整（与后台「半成品价格」表展示口径一致，避免售价出现零头）。
 * @param rawPrices 键为 `${material}:${tier}` 的原材料市价；无原料价的档结果按 0 计
 * @param markups 可选加成系数表（key `${material}:${tierGroup}`，value 百分比，100 = 除以 2）；
 *                命中时除数 = 1 + 系数/100 覆盖该材料该大等级全部小档，未命中回退内置默认除数
 */
export function computeSemiFinishedPrices(
  rawPrices: RawPriceMap,
  markups?: MaterialMarkupMap
): Record<string, number> {
  const result: Record<string, number> = {};
  for (const material of Object.keys(FORMULAS) as MaterialName[]) {
    const tiers = FORMULAS[material];
    for (const tier of MATERIAL_TIERS) {
      const formula = tiers[tier];
      // T4.4 / T5.4 / T6.4 / T7.4 / T8.4 表内无公式，半成品按 0 计
      if (!formula) {
        result[`${material}:${tier}`] = 0;
        continue;
      }
      const raw = rawPrices[`${material}:${tier}`] ?? 0;
      const refPrice = formula.ref ? result[`${material}:${formula.ref}`] ?? 0 : 0;
      const key = `${material}:${tier}`;
      // 未补上游原料时，不能让下级半成品或加工费单独形成可交易的价格。
      if (!Number.isFinite(raw) || raw <= 0 || (formula.ref && !(refPrice > 0))) {
        result[key] = 0;
        continue;
      }
      const fee = markups?.__wangdi ? processing[key]?.fee ?? 0 : 0;
      const value = (raw * formula.rawMul + refPrice * formula.refMul + fee)
        / effectiveDivisor(material, tier, markups);
      result[key] = markups?.__wangdi ? value : Math.round(value);
    }
  }
  return result;
}

/**
 * 单件装备某一材料的半成品成本：amount × 半成品单价(tier)
 */
export function materialCost(
  semi: Record<string, number>,
  material: string | null,
  amount: number,
  tier: MaterialTier
): number {
  if (!isMaterialName(material) || amount <= 0) return 0;
  return amount * (semi[`${material}:${tier}`] ?? 0);
}
