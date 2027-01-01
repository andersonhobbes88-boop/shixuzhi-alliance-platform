// 材料回收：回收价 = 对应品类市价 × 回收比例（原材料默认 80%，半成品默认 100%）
// 比例可在后台「等级与定价 → 回收比例」调整（app_settings: recycle_rate_raw / recycle_rate_semi）
import { computeSemiFinishedPrices, type MaterialMarkupMap } from "./semi-finished";

export const RECYCLE_RATE = 0.8;

export type RecycleKind = "raw" | "semi";

/** 回收比例（按品类）：回收单价 = 对应品类市价 × 比例 */
export interface RecycleRates {
  raw: number;
  semi: number;
}

/** 内置默认回收比例：原材料 8 折、半成品 10 折（后台未配置时回退） */
export const DEFAULT_RECYCLE_RATES: RecycleRates = { raw: RECYCLE_RATE, semi: 1 };

/** 由原材料市价行构建「半成品单价 map」（key `材料|档位`，已含半成品加成系数） */
export function buildRecycleSemiMap(
  rawRows: { material: string; tier: string; price: number }[],
  markups?: MaterialMarkupMap,
): Map<string, number> {
  const rawMap: Record<string, number> = {};
  for (const r of rawRows) rawMap[`${r.material}:${r.tier}`] = Number(r.price) || 0;
  const semi = computeSemiFinishedPrices(rawMap, markups);
  const m = new Map<string, number>();
  for (const [k, v] of Object.entries(semi)) m.set(k.replace(":", "|"), v);
  return m;
}

/** 单行回收单价：kind=semi 用半成品单价 × semi 比例，kind=raw 用原材料市价 × raw 比例 */
export function recycleUnitPriceOf(
  kind: RecycleKind,
  material: string,
  tier: string,
  rawByTier: Map<string, number>,
  semiByTier: Map<string, number>,
  rates: RecycleRates = DEFAULT_RECYCLE_RATES,
): number {
  const map = kind === "semi" ? semiByTier : rawByTier;
  const rate = kind === "semi" ? rates.semi : rates.raw;
  return (map.get(`${material}|${tier}`) ?? 0) * rate;
}

export const RECYCLE_MATERIALS = ["木", "铁", "石", "棉", "皮"];
