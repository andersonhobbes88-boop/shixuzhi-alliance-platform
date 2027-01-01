// 黑市计算（军需行利润率）——物品匹配、档位成本与利润率计算
//
// 口径（用户确认，2026-10-07）：
// - 总档位 = 基础等级(图标罗马数字).附魔等级(角标+N)，如 6 级+附魔2 → T6.2 的材料成本
// - 制造成本 = 材料半成品成本 + 神器成本 × artifact_amount（纯成本口径，不掺会员加成）
// - 利润额 = 军需行单价 − 制造成本；利润率 = 利润额 ÷ 制造成本 × 100%
// - 非装备物品（isEquipment=false）→ status "notEquipment"，排除出统计
// - 名字匹配用模糊匹配（matchEquipment），匹配不上允许前端手动选装备重算

import { calcCost } from "./engine";
import { EQUIPMENT_LEVELS, type Equipment, type EquipmentLevel, type ArtifactPriceRow, type MarkupSettings, type MaterialPriceRow } from "./types";
import type { MaterialMarkupMap } from "./semi-finished";
import { matchEquipment } from "@/lib/parse/fuzzy-match";

/** 军需行识别/手填的原始条目 */
export interface MarketRawItem {
  name: string;
  rawName?: string;
  baseLevel: number;
  enchant: number;
  quantity: number;
  unitPrice: number;
  isEquipment?: boolean;
  /** 前端手动修正后回传的装备 id（优先于名字匹配） */
  equipmentId?: number;
  /** 来源截图在本批请求中的下标（0 基）——用于删除截图时联动删除对应行 */
  imgIdx?: number;
  /** 多图合并后的来源下标集合（服务端 analyze 合并行携带） */
  srcIdxs?: number[];
  /** 多图合并后各来源图贡献的数量（key=下标字符串） */
  qtyBySrc?: Record<string, number>;
}

export type MarketItemStatus = "ok" | "unmatched" | "cannotMake" | "notEquipment";

export interface MarketAnalysisItem {
  name: string;
  rawName?: string;
  baseLevel: number;
  enchant: number;
  quantity: number;
  unitPrice: number;
  isEquipment: boolean;
  /** 拼接出的目标档位（T{base}.{enchant}）；cannotMake 时可能为 null */
  level: EquipmentLevel | null;
  status: MarketItemStatus;
  /** cannotMake 的原因说明 */
  cannotReason?: string;
  /** 匹配到的装备（unmatched 时为 null） */
  equipmentId: number | null;
  equipmentName: string | null;
  matchConfidence: "high" | "low" | "manual" | null;
  /** 单件制造成本（材料+神器）；unmatched/cannotMake 为 null */
  cost: number | null;
  profit: number | null;
  /** 利润率 = (单价−成本)/成本 × 100；成本为 0 时为 null */
  profitRate: number | null;
  /** 该档材料市价未维护（占位价警告，不影响统计但需提示补价） */
  notReady: boolean;
  warnings: string[];
  /** 来源截图下标集合（0 基，识别后由服务端合并得到；前端会映射为截图 id） */
  srcIdxs?: number[];
  /** 各来源截图贡献的数量（key=截图下标的字符串形式）；用于删除截图时精确回退数量 */
  qtyBySrc?: Record<string, number>;
  /** 前端持久化：来源截图 id 集合（IndexedDB 中的截图主键），由 srcIdxs 映射而来 */
  srcImageIds?: string[];
  /** 前端持久化：各来源截图贡献的数量（key=截图 id）；删除截图时精确回退数量 */
  qtyByImage?: Record<string, number>;
  /** 价格口径：mfg=制造成本（管理员/核心管理员/制造类可见）；member=会员价=成本×(1+等级加成)（普通会员倒卖差价口径） */
  priceBasis?: "mfg" | "member";
}

export interface MarketAnalysisContext {
  equipment: Equipment[];
  materialPrices: MaterialPriceRow[];
  artifactPrices: ArtifactPriceRow[];
  markups: MarkupSettings;
  materialMarkups?: MaterialMarkupMap;
  /** 价格口径：mfg=制造成本（默认，向后兼容）；member=会员价（成本×(1+等级加成)，倒卖差价口径） */
  priceBasis?: "mfg" | "member";
  /** priceBasis="member" 时必传：当前会员等级加成率（小数，如金牌 0.3） */
  memberMarkup?: number;
}

/** 识别条目 → 目标档位（baseLevel 2~8、enchant 0~4 才在本店材料表内） */
export function resolveMarketLevel(baseLevel: number, enchant: number): EquipmentLevel | null {
  const major = Math.floor(baseLevel);
  const minor = Math.floor(enchant);
  if (major < 2 || major > 8 || minor < 0 || minor > 4) return null;
  const level = `T${major}.${minor}` as EquipmentLevel;
  return EQUIPMENT_LEVELS.includes(level) ? level : null;
}

/**
 * 批量分析：匹配装备 → 该档制造成本 → 利润率。
 * 不抛错：任何一行的问题都折算成 status/warnings，前端可修正后重算。
 */
export function analyzeMarketItems(raws: MarketRawItem[], ctx: MarketAnalysisContext): MarketAnalysisItem[] {
  return raws.map((raw) => {
    const isEquipment = raw.isEquipment !== false;
    const base: Omit<MarketAnalysisItem, "status" | "level" | "equipmentName" | "matchConfidence" | "cost" | "profit" | "profitRate" | "notReady" | "warnings" | "cannotReason"> = {
      name: raw.name,
      rawName: raw.rawName,
      baseLevel: Math.floor(raw.baseLevel) || 0,
      enchant: Math.floor(raw.enchant) || 0,
      quantity: Math.max(0, Math.floor(raw.quantity) || 0),
      unitPrice: Math.max(0, Math.floor(raw.unitPrice) || 0),
      equipmentId: raw.equipmentId ?? null,
      isEquipment,
      srcIdxs: raw.srcIdxs ?? (raw.imgIdx != null ? [raw.imgIdx] : undefined),
      qtyBySrc: raw.qtyBySrc ?? (raw.imgIdx != null ? { [String(raw.imgIdx)]: Math.max(0, Math.floor(raw.quantity) || 0) } : undefined),
      priceBasis: ctx.priceBasis ?? "mfg",
    };

    if (!isEquipment) {
      return { ...base, level: null, status: "notEquipment", equipmentId: null, equipmentName: null, matchConfidence: null, cost: null, profit: null, profitRate: null, notReady: false, warnings: [] };
    }

    const level = resolveMarketLevel(raw.baseLevel, raw.enchant);
    if (!level) {
      const major = Math.floor(raw.baseLevel);
      const minor = Math.floor(raw.enchant);
      const reason = major < 2 || major > 8
        ? `基础等级 ${major} 超出本店制造范围（T2~T8）`
        : `附魔等级 ${minor} 超出小档范围（0~4）`;
      return { ...base, level: null, status: "cannotMake", cannotReason: reason, equipmentId: null, equipmentName: null, matchConfidence: null, cost: null, profit: null, profitRate: null, notReady: false, warnings: [] };
    }

    // 匹配装备：手动指定 id 优先，否则模糊匹配
    let equipment: Equipment | null = null;
    let confidence: "high" | "low" | "manual" | null = null;
    if (raw.equipmentId) {
      equipment = ctx.equipment.find((e) => e.id === raw.equipmentId) ?? null;
      confidence = equipment ? "manual" : null;
    }
    if (!equipment) {
      const m = matchEquipment(raw.name, ctx.equipment);
      equipment = m.equipment ?? null;
      confidence = m.equipment ? m.confidence : null;
    }
    if (!equipment) {
      return { ...base, level, status: "unmatched", equipmentId: null, equipmentName: null, matchConfidence: null, cost: null, profit: null, profitRate: null, notReady: false, warnings: ["未能匹配到装备库物品，请手动选择装备后重算"] };
    }

    const cb = calcCost({
      equipment,
      level,
      quantity: 1,
      materialPrices: ctx.materialPrices,
      artifactPrices: ctx.artifactPrices,
      markups: ctx.markups,
      materialMarkups: ctx.materialMarkups,
      ...(ctx.priceBasis === "member" ? { memberMarkup: ctx.memberMarkup } : {}),
    });

    // 价格口径（2026-10-07）：mfg=制造成本（管理员/核心管理员/制造类）；member=会员价（成本×(1+等级加成)，
    // 取整口径与全站 quote 的 memberPricePerUnit 一致=round2），利润=军需单价−该价格（倒卖差价）
    const priceBasis = ctx.priceBasis ?? "mfg";
    const cost = priceBasis === "member" ? cb.memberPricePerUnit : cb.costPerUnit;
    const profit = Math.round((raw.unitPrice - cost) * 100) / 100;
    const profitRate = cost > 0 && !cb.notReady ? Math.round((profit / cost) * 10000) / 100 : null;
    const warnings = [...cb.warnings];
    if (cb.notReady) {
      warnings.push("材料或神器价格待确认，未计入利润");
    }

    return {
      ...base,
      level,
      status: "ok",
      equipmentId: equipment.id,
      equipmentName: equipment.display_name,
      matchConfidence: confidence,
      priceBasis,
      cost: cb.notReady ? null : cost,
      profit: cb.notReady ? null : profit,
      profitRate,
      notReady: cb.notReady,
      warnings,
    };
  });
}

/** 统计汇总（仅统计 status=ok 且利润率非空的行） */
export function summarizeMarketItems(items: MarketAnalysisItem[]): {
  total: number;
  ok: number;
  unmatched: number;
  cannotMake: number;
  notEquipment: number;
  notReady: number;
  bestRate: number | null;
  avgRate: number | null;
  weightedRate: number | null;
} {
  const ok = items.filter((x) => x.status === "ok");
  const priced = ok.filter(x => !x.notReady && x.profitRate != null && (x.cost ?? 0) > 0);
  const invested = priced.reduce((n, x) => n + (x.cost ?? 0) * x.quantity, 0);
  const difference = priced.reduce((n, x) => n + (x.profit ?? 0) * x.quantity, 0);
  const rates = priced.map((x) => x.profitRate).filter((r): r is number => r != null);
  return {
    total: items.length,
    ok: priced.length,
    weightedRate: invested > 0 ? Math.round(difference / invested * 10000) / 100 : null,
    unmatched: items.filter((x) => x.status === "unmatched").length,
    cannotMake: items.filter((x) => x.status === "cannotMake").length,
    notEquipment: items.filter((x) => x.status === "notEquipment").length,
    notReady: ok.filter((x) => x.notReady).length,
    bestRate: rates.length ? Math.max(...rates) : null,
    avgRate: rates.length ? Math.round((rates.reduce((a, b) => a + b, 0) / rates.length) * 100) / 100 : null,
  };
}
