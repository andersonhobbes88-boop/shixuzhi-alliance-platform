// 售卖管理数据层：档位出售开关（tier_sale_switches）+ 城市仓库库存（city_inventory）
import "server-only";
import { operate, operations } from "./operations";
import { getSupabaseClient } from "@/storage/database/supabase-client";
import { listMaterialPrices, getMaterialMarkupMap } from "@/lib/data/pricing";
import { computeSemiFinishedPrices } from "@/lib/calc/semi-finished";
import { EQUIPMENT_LEVELS } from "@/lib/calc/types";

export const INVENTORY_CITIES = ["yellow", "red", "green", "white"] as const;
export type InventoryCity = (typeof INVENTORY_CITIES)[number];

export const CITY_LABELS: Record<InventoryCity, string> = {
  yellow: "阿图姆",
  red: "丹峰城寨",
  green: "望帝",
  white: "格里",
};

export function isInventoryCity(v: string): v is InventoryCity {
  return (INVENTORY_CITIES as readonly string[]).includes(v);
}

// ───────────────────────── 销售规则开关（app_settings，2026-09-19） ─────────────────────────

/** 可配置的销售规则开关：关闭后对应硬编码规则不再拦截、前台不再显示相关样式/文案 */
export interface SaleRuleSwitches {
  /** 普通 .0 档禁售规则（默认开）；关 = .0 档正常销售，前台划线与提示消失 */
  zeroTierBan: boolean;
  /** 材料市价未维护拦截（默认开）；关 = notReady 档按实际材料价（未录按 0）正常计价与下单，警示消失 */
  notReadyBlock: boolean;
}

export const SALE_RULE_KEYS = {
  zeroTierBan: "rule_zero_tier_ban",
  notReadyBlock: "rule_not_ready_block",
} as const;

export type SaleRuleKey = keyof SaleRuleSwitches;

const DEFAULT_RULES: SaleRuleSwitches = { zeroTierBan: true, notReadyBlock: true };

let ruleCache: { value: SaleRuleSwitches; at: number } | null = null;
const RULE_TTL = 30_000;

/** 读取销售规则开关（30s 内存缓存；缺省 = 开） */
export async function getRuleSwitches(): Promise<SaleRuleSwitches> {
  if (ruleCache && Date.now() - ruleCache.at < RULE_TTL) return ruleCache.value;
  const client = getSupabaseClient();
  const { data, error } = await client
    .from("app_settings")
    .select("key, value")
    .in("key", Object.values(SALE_RULE_KEYS));
  if (error) throw new Error(`读取销售规则开关失败: ${error.message}`);
  const map = new Map<string, string>((data ?? []).map((r: { key: string; value: string }) => [r.key, String(r.value)]));
  const parse = (key: string, fallback: boolean): boolean => {
    const v = map.get(key);
    return v === undefined ? fallback : v !== "false";
  };
  const value: SaleRuleSwitches = {
    zeroTierBan: parse(SALE_RULE_KEYS.zeroTierBan, DEFAULT_RULES.zeroTierBan),
    notReadyBlock: parse(SALE_RULE_KEYS.notReadyBlock, DEFAULT_RULES.notReadyBlock),
  };
  ruleCache = { value, at: Date.now() };
  return value;
}

/** 设置单个规则开关（写库并立即失效缓存） */
export async function setRuleSwitch(key: SaleRuleKey, enabled: boolean): Promise<void> {
  const client = getSupabaseClient();
  const { error } = await client
    .from("app_settings")
    .upsert({ key: SALE_RULE_KEYS[key], value: String(enabled) }, { onConflict: "key" });
  if (error) throw new Error(`保存销售规则开关失败: ${error.message}`);
  ruleCache = null;
}

// ───────────────────────── 档位出售开关 ─────────────────────────

/** 读取全部开关，key=档位（未配置的档位默认可售） */
export async function listSaleSwitches(): Promise<Record<string, boolean>> {
  const client = getSupabaseClient();
  const { data, error } = await client.from("tier_sale_switches").select("level, on_sale");
  if (error) throw new Error(`读取出售开关失败: ${error.message}`);
  const map: Record<string, boolean> = {};
  // T2/T3 前台不制造（getSalesBlock 硬规则），不参与开关配置，仅 T4~T8 共 25 档
  for (const l of EQUIPMENT_LEVELS.filter((x) => !x.startsWith("T2.") && !x.startsWith("T3."))) map[l] = true;
  for (const r of data ?? []) map[r.level] = !!r.on_sale;
  return map;
}

let closedCache: { levels: Set<string>; at: number } | null = null;
const CLOSED_TTL = 30_000;

/** 关闭出售的档位集合（30s 内存缓存，写入时立即失效） */
export async function getClosedLevels(): Promise<Set<string>> {
  if (closedCache && Date.now() - closedCache.at < CLOSED_TTL) return closedCache.levels;
  const switches = await listSaleSwitches();
  const levels = new Set(Object.entries(switches).filter(([, on]) => !on).map(([l]) => l));
  closedCache = { levels, at: Date.now() };
  return levels;
}

export async function setSaleSwitch(level: string, onSale: boolean): Promise<void> {
  const client = getSupabaseClient();
  const { error } = await client
    .from("tier_sale_switches")
    .upsert({ level, on_sale: onSale, updated_at: new Date().toISOString() }, { onConflict: "level" });
  if (error) throw new Error(`保存出售开关失败: ${error.message}`);
  closedCache = null;
}

// ───────────────────────── 城市仓库库存 ─────────────────────────

export interface InventoryRow {
  kind: "raw" | "semi";
  material: string;
  tier: string;
  quantity: number;
}

export async function listCityInventory(city: InventoryCity): Promise<InventoryRow[]> {
  const client = getSupabaseClient();
  const { data, error } = await client
    .from("city_inventory")
    .select("kind, material, tier, quantity")
    .eq("city", city)
    .order("kind", { ascending: true })
    .order("material", { ascending: true })
    .order("tier", { ascending: true });
  if (error) throw new Error(`读取城市库存失败: ${error.message}`);
  return (data ?? []).map((r) => ({
    kind: r.kind as "raw" | "semi",
    material: r.material,
    tier: r.tier,
    quantity: Number(r.quantity) || 0,
  }));
}

/** AI 识别整仓覆盖入库（快照语义）：以本次识别结果为该城该品类仓库的最新状态，先清空对应品类仓库再写入，非累加 */
export async function replaceCityInventory(
  city: InventoryCity,
  items: InventoryRow[],
): Promise<{ replacedKinds: ("raw" | "semi")[]; totalRows: number }> {
  const valid = items.filter(
    (it) => it.material && it.tier && Number.isFinite(it.quantity) && it.quantity > 0,
  );
  const client = getSupabaseClient();
  const replacedKinds: ("raw" | "semi")[] = [];
  let totalRows = 0;
  const kinds: ("raw" | "semi")[] = [];
  if (valid.some((it) => it.kind === "semi")) kinds.push("semi");
  if (valid.some((it) => it.kind === "raw")) kinds.push("raw");
  for (const kind of kinds) {
    const kindLabel = kind === "raw" ? "原材料" : "半成品";
    // 同键（材料+档位）合并数量
    const merged = new Map<string, number>();
    for (const it of valid.filter((it) => it.kind === kind)) {
      const k = `${it.material}|${it.tier}`;
      merged.set(k, (merged.get(k) ?? 0) + Math.floor(it.quantity));
    }
    const rows = Array.from(merged.entries()).map(([k, qty]) => {
      const [material, tier] = k.split("|");
      return { city, kind, material, tier, quantity: qty, updated_at: new Date().toISOString() };
    });
    const del = await client.from("city_inventory").delete().eq("city", city).eq("kind", kind);
    if (del.error) throw new Error(`清空${kindLabel}仓库失败: ${del.error.message}`);
    if (rows.length) {
      const ins = await client
        .from("city_inventory")
        .upsert(rows, { onConflict: "city,kind,material,tier" });
      if (ins.error) throw new Error(`写入${kindLabel}仓库失败: ${ins.error.message}`);
    }
    replacedKinds.push(kind);
    totalRows += rows.length;
  }
  invalidateStockCache();
  return { replacedKinds, totalRows };
}

/** 手动修正某行数量（0 = 删除该行） */
export async function setInventoryQuantity(
  city: InventoryCity,
  kind: "raw" | "semi",
  material: string,
  tier: string,
  quantity: number,
): Promise<void> {
  const client = getSupabaseClient();
  if (quantity <= 0) {
    const { error } = await client
      .from("city_inventory")
      .delete()
      .eq("city", city)
      .eq("kind", kind)
      .eq("material", material)
      .eq("tier", tier);
    if (error) throw new Error(`删除库存行失败: ${error.message}`);
    return;
  }
  const { error } = await client
    .from("city_inventory")
    .upsert(
      { city, kind, material, tier, quantity: Math.floor(quantity), updated_at: new Date().toISOString() },
      { onConflict: "city,kind,material,tier" },
    );
  if (error) throw new Error(`更新库存失败: ${error.message}`);
  invalidateStockCache();
}

export async function clearCityInventory(city: InventoryCity): Promise<void> {
  const client = getSupabaseClient();
  const { error } = await client.from("city_inventory").delete().eq("city", city);
  if (error) throw new Error(`清空库存失败: ${error.message}`);
  invalidateStockCache();
}

/** 库存估值：原材料=当前市价；半成品=按当前原材料市价+加成系数实时递推（无公式档按 0） */
export async function getInventoryUnitPrices(): Promise<{
  raw: Record<string, number>;
  semi: Record<string, number>;
}> {
  const [materials, markups] = await Promise.all([listMaterialPrices(), getMaterialMarkupMap()]);
  const rawMap: Record<string, number> = {};
  for (const r of materials) rawMap[`${r.material}:${r.tier}`] = Number(r.price) || 0;
  const semi = computeSemiFinishedPrices(rawMap, markups);
  return { raw: rawMap, semi };
}

// ───────────────────────── 库存合计与下单扣减 ─────────────────────────

let stockTotalsCache: { totals: Record<string, number>; at: number } | null = null;
const STOCK_TTL = 30_000;

function invalidateStockCache(): void {
  stockTotalsCache = null;
}

/** 半成品库存跨城合计（key=`${material}:${tier}`，30s 内存缓存，任何库存写入后立即失效） */
export async function getSemiStockTotals(): Promise<Record<string, number>> {
  if (!operations && stockTotalsCache && Date.now() - stockTotalsCache.at < STOCK_TTL) return stockTotalsCache.totals;
  const client = getSupabaseClient();
  const { data, error } = await client
    .from("city_inventory")
    .select("material, tier, quantity")
    .eq("kind", "semi");
  if (error) throw new Error(`读取库存合计失败: ${error.message}`);
  const totals: Record<string, number> = {};
  for (const r of data ?? []) {
    const k = `${r.material}:${r.tier}`;
    totals[k] = (totals[k] ?? 0) + (Number(r.quantity) || 0);
  }
  if (operations) {
    for (const row of await operate<Array<{material:string;tier:string;held:number}>>("stock",{})) {
      const key=row.material+":"+row.tier;
      totals[key]=Math.max(0,(totals[key]??0)-Number(row.held));
    }
    return totals;
  }
  stockTotalsCache = { totals, at: Date.now() };
  return totals;
}

export interface StockDeductLine {
  material: string;
  tier: string;
  amount: number;
}

/**
 * 下单扣减半成品库存：按 黄→红→绿→白 城顺序依次扣，库存不足自动跨城补足，
 * 仍不足则扣到 0 为止（不阻断下单）。扣减失败由调用方兜底（不影响订单创建）。
 */
export async function deductSemiStock(
  lines: StockDeductLine[],
): Promise<{ deducted: number; shortfall: StockDeductLine[] }> {
  const demand = new Map<string, number>();
  for (const l of lines) {
    if (!l.material || !l.tier || !Number.isFinite(l.amount) || l.amount <= 0) continue;
    const k = `${l.material}|${l.tier}`;
    demand.set(k, (demand.get(k) ?? 0) + Math.floor(l.amount));
  }
  if (demand.size === 0) return { deducted: 0, shortfall: [] };
  const client = getSupabaseClient();
  const { data, error } = await client
    .from("city_inventory")
    .select("city, material, tier, quantity")
    .eq("kind", "semi");
  if (error) throw new Error(`读取库存失败: ${error.message}`);
  // city → (material|tier → quantity)
  const rowsByCity = new Map<string, Map<string, number>>();
  for (const r of data ?? []) {
    const cityMap = rowsByCity.get(String(r.city)) ?? new Map<string, number>();
    const mk = `${r.material}|${r.tier}`;
    cityMap.set(mk, (cityMap.get(mk) ?? 0) + (Number(r.quantity) || 0));
    rowsByCity.set(String(r.city), cityMap);
  }
  const shortfall: StockDeductLine[] = [];
  const updates: { city: string; kind: "semi"; material: string; tier: string; quantity: number }[] = [];
  let deducted = 0;
  for (const [mk, need] of demand) {
    let remaining = need;
    for (const c of INVENTORY_CITIES) {
      if (remaining <= 0) break;
      const have = rowsByCity.get(c)?.get(mk) ?? 0;
      if (have <= 0) continue;
      const take = Math.min(have, remaining);
      remaining -= take;
      deducted += take;
      const [material, tier] = mk.split("|");
      updates.push({ city: c, kind: "semi", material, tier, quantity: have - take });
    }
    if (remaining > 0) {
      const [material, tier] = mk.split("|");
      shortfall.push({ material, tier, amount: remaining });
    }
  }
  for (const u of updates) {
    if (u.quantity <= 0) {
      const del = await client
        .from("city_inventory")
        .delete()
        .eq("city", u.city)
        .eq("kind", "semi")
        .eq("material", u.material)
        .eq("tier", u.tier);
      if (del.error) throw new Error(`扣减库存失败: ${del.error.message}`);
    } else {
      const up = await client
        .from("city_inventory")
        .upsert({ ...u, updated_at: new Date().toISOString() }, { onConflict: "city,kind,material,tier" });
      if (up.error) throw new Error(`扣减库存失败: ${up.error.message}`);
    }
  }
  if (updates.length) invalidateStockCache();
  return { deducted, shortfall };
}
