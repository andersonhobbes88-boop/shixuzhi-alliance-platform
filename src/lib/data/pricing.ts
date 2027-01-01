// 价格/装备数据访问层（仅服务端使用，service_role 绕过 RLS）
import "server-only";
import fs from "node:fs";
import path from "node:path";
import { getSupabaseClient } from "@/storage/database/supabase-client";
import type {
  ArtifactPriceRow,
  Equipment,
  MarkupSettings,
  MaterialPriceRow,
} from "@/lib/calc/types";

const DEFAULT_MARKUPS: MarkupSettings = {
  guildMarkup: 0.3,
  resellerMarkup: 0.55,
  marketMarkup: 0.65,
};

type LegacyCatalog = {
  equipment?: Equipment[];
  material_prices?: MaterialPriceRow[];
  artifact_prices?: ArtifactPriceRow[];
  app_settings?: Array<{ key: string; value: string | number }>;
  material_markups?: MaterialMarkupRow[];
};

function offlineCatalogEnabled(): boolean {
  if (process.env.NODE_ENV !== "production") return true;
  if (process.env.ALLIANCE_ALLOW_OFFLINE_CATALOG === "1") return true;

  // Code Lite 的首版部署可能还没有注入 Supabase 凭据。此时随包附带的
  // 原万事屋目录是安全的只读资产，应继续提供制造计算器和价格工具的浏览能力。
  // 一旦配置了数据库，仍然优先走数据库，只有显式开启开关时才允许离线目录覆盖空库。
  return !process.env.COZE_SUPABASE_URL || !process.env.COZE_SUPABASE_ANON_KEY;
}

function readOfflineCatalog(): LegacyCatalog | null {
  if (!offlineCatalogEnabled()) return null;
  const file = path.join(process.cwd(), "local", "catalog.json");
  if (!fs.existsSync(file)) return null;
  try {
    return JSON.parse(fs.readFileSync(file, "utf8")) as LegacyCatalog;
  } catch {
    return null;
  }
}

function getPricingClientOrNull() {
  try {
    return getSupabaseClient();
  } catch {
    return null;
  }
}

function num(v: number | string | null | undefined): number {
  if (v === null || v === undefined || v === "") return 0;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
}

export async function listEquipment(): Promise<Equipment[]> {
  const client = getPricingClientOrNull();
  if (!client) return readOfflineCatalog()?.equipment ?? [];
  const { data, error } = await client
    .from("equipment")
    .select("id, category, part, name, display_name, alias, material1, amount1, material2, amount2, artifact_key, artifact_amount, sort_order, image_url")
    .order("sort_order", { ascending: true });
  if (error) {
    const offline = readOfflineCatalog()?.equipment;
    if (offline?.length) return offline;
    throw new Error(`读取装备库失败: ${error.message}`);
  }
  if (!(data?.length)) {
    const offline = readOfflineCatalog()?.equipment;
    if (offline?.length) return offline;
  }
  return (data ?? []) as unknown as Equipment[];
}

export async function listMaterialPrices(): Promise<MaterialPriceRow[]> {
  const client = getPricingClientOrNull();
  if (!client) return readOfflineCatalog()?.material_prices ?? [];
  const { data, error } = await client
    .from("material_prices")
    .select("material, tier, price")
    .order("material", { ascending: true })
    .order("tier", { ascending: true });
  if (error) {
    const offline = readOfflineCatalog()?.material_prices;
    if (offline?.length) return offline;
    throw new Error(`读取原材料价格失败: ${error.message}`);
  }
  if (!(data?.length)) {
    const offline = readOfflineCatalog()?.material_prices;
    if (offline?.length) return offline;
  }
  return (data ?? []) as unknown as MaterialPriceRow[];
}

export async function listArtifactPrices(): Promise<ArtifactPriceRow[]> {
  const client = getPricingClientOrNull();
  if (!client) return readOfflineCatalog()?.artifact_prices ?? [];
  const { data, error } = await client
    .from("artifact_prices")
    .select("artifact_key, series, price_t4, price_t5, price_t6, price_t7, price_t8")
    .order("artifact_key", { ascending: true });
  if (error) {
    const offline = readOfflineCatalog()?.artifact_prices;
    if (offline?.length) return offline;
    throw new Error(`读取神器价格失败: ${error.message}`);
  }
  if (!(data?.length)) {
    const offline = readOfflineCatalog()?.artifact_prices;
    if (offline?.length) return offline;
  }
  return (data ?? []) as unknown as ArtifactPriceRow[];
}

export async function getMarkupSettings(): Promise<MarkupSettings> {
  const client = getPricingClientOrNull();
  if (!client) {
    const offline = readOfflineCatalog()?.app_settings;
    if (offline?.length) {
      const map = new Map<string, number>(offline.map((r) => [r.key, num(r.value)]));
      return {
        guildMarkup: map.get("guild_markup") ?? DEFAULT_MARKUPS.guildMarkup,
        resellerMarkup: map.get("reseller_markup") ?? DEFAULT_MARKUPS.resellerMarkup,
        marketMarkup: map.get("market_markup") ?? DEFAULT_MARKUPS.marketMarkup,
      };
    }
    return DEFAULT_MARKUPS;
  }
  const { data, error } = await client.from("app_settings").select("key, value");
  if (error) {
    const offline = readOfflineCatalog()?.app_settings;
    if (offline?.length) {
      const map = new Map<string, number>(offline.map((r) => [r.key, num(r.value)]));
      return {
        guildMarkup: map.get("guild_markup") ?? DEFAULT_MARKUPS.guildMarkup,
        resellerMarkup: map.get("reseller_markup") ?? DEFAULT_MARKUPS.resellerMarkup,
        marketMarkup: map.get("market_markup") ?? DEFAULT_MARKUPS.marketMarkup,
      };
    }
    throw new Error(`读取利润率设置失败: ${error.message}`);
  }
  if (!(data?.length)) {
    const offline = readOfflineCatalog()?.app_settings;
    if (offline?.length) {
      const map = new Map<string, number>(offline.map((r) => [r.key, num(r.value)]));
      return {
        guildMarkup: map.get("guild_markup") ?? DEFAULT_MARKUPS.guildMarkup,
        resellerMarkup: map.get("reseller_markup") ?? DEFAULT_MARKUPS.resellerMarkup,
        marketMarkup: map.get("market_markup") ?? DEFAULT_MARKUPS.marketMarkup,
      };
    }
  }
  const map = new Map<string, number>((data ?? []).map((r: { key: string; value: number | string }) => [r.key, num(r.value)]));
  return {
    guildMarkup: map.get("guild_markup") ?? DEFAULT_MARKUPS.guildMarkup,
    resellerMarkup: map.get("reseller_markup") ?? DEFAULT_MARKUPS.resellerMarkup,
    marketMarkup: map.get("market_markup") ?? DEFAULT_MARKUPS.marketMarkup,
  };
}

/** 半成品加成系数行（后台可调，未配置的大等级回退内置默认除数） */
export interface MaterialMarkupRow {
  material: string;
  tierGroup: string;
  markupPct: number;
}

/** 读取全部半成品加成系数，key 为 `${material}:${tierGroup}`（如 "木:t4"，value 百分比） */
export async function getMaterialMarkupMap(): Promise<Record<string, number>> {
  const client = getSupabaseClient();
  const { data, error } = await client.from("material_markups").select("material, tier_group, markup_pct");
  if (error) throw new Error(`读取半成品加成系数失败: ${error.message}`);
  const map: Record<string, number> = process.env.SX_WANGDI === "1" ? { __wangdi: 1 } : {};
  for (const r of data ?? []) {
    const pct = num(r.markup_pct);
    map[`${r.material}:${r.tier_group}`] = pct;
  }
  // 仅补足缺加工公式或缺核定价的装备档位，不参与回收及公开行情。
  const {data:extraData}=await client.rpc("sx21",{p_action:"semi",p:{}})
  const extra=extraData as Record<string,number>|null
  for(const [k,n] of Object.entries(extra??{}))map["__semi:"+k]=n
  return map;
}

export { num, DEFAULT_MARKUPS };

/** 材料回收收购范围开关（后台「材料库」可调） */
export interface RecycleScope {
  acceptRaw: boolean;
  acceptSemi: boolean;
}

export const DEFAULT_RECYCLE_SCOPE: RecycleScope = { acceptRaw: true, acceptSemi: false };

/** 读取收购范围开关（app_settings: recycle_accept_raw / recycle_accept_semi） */
export async function getRecycleScope(): Promise<RecycleScope> {
  const client = getSupabaseClient();
  const { data, error } = await client
    .from("app_settings")
    .select("key, value")
    .in("key", ["recycle_accept_raw", "recycle_accept_semi"]);
  if (error) throw new Error(`读取收购范围设置失败: ${error.message}`);
  const map = new Map<string, string>((data ?? []).map((r: { key: string; value: string }) => [r.key, String(r.value)]));
  return {
    acceptRaw: (map.get("recycle_accept_raw") ?? "1") !== "0",
    acceptSemi: (map.get("recycle_accept_semi") ?? "0") === "1",
  };
}

/** 保存收购范围开关 */
export async function saveRecycleScope(scope: RecycleScope): Promise<void> {
  const client = getSupabaseClient();
  const rows = [
    { key: "recycle_accept_raw", value: scope.acceptRaw ? "1" : "0", updated_at: new Date().toISOString() },
    { key: "recycle_accept_semi", value: scope.acceptSemi ? "1" : "0", updated_at: new Date().toISOString() },
  ];
  const { error } = await client.from("app_settings").upsert(rows, { onConflict: "key" });
  if (error) throw new Error(`保存收购范围设置失败: ${error.message}`);
}

/** 材料回收比例（按品类）：回收单价 = 对应品类市价 × 比例。默认原材料 0.8（8 折）、半成品 1（10 折） */
export interface RecycleRateSettings {
  rawRate: number;
  semiRate: number;
}

export const DEFAULT_RECYCLE_RATE_SETTINGS: RecycleRateSettings = { rawRate: 0.8, semiRate: 1 };

function clampRate(n: number): number {
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.min(Math.round(n * 100) / 100, 2);
}

/** 读取回收比例（app_settings: recycle_rate_raw / recycle_rate_semi，存数值字符串） */
export async function getRecycleRates(): Promise<RecycleRateSettings> {
  const client = getSupabaseClient();
  const { data, error } = await client
    .from("app_settings")
    .select("key, value")
    .in("key", ["recycle_rate_raw", "recycle_rate_semi"]);
  if (error) throw new Error(`读取回收比例失败: ${error.message}`);
  const map = new Map<string, string>((data ?? []).map((r: { key: string; value: string }) => [r.key, String(r.value)]));
  const rawRaw = parseFloat(map.get("recycle_rate_raw") ?? "");
  const rawSemi = parseFloat(map.get("recycle_rate_semi") ?? "");
  return {
    rawRate: Number.isFinite(rawRaw) ? clampRate(rawRaw) : DEFAULT_RECYCLE_RATE_SETTINGS.rawRate,
    semiRate: Number.isFinite(rawSemi) ? clampRate(rawSemi) : DEFAULT_RECYCLE_RATE_SETTINGS.semiRate,
  };
}

/** 保存回收比例（rawRate/semiRate 取值 0 < r <= 2） */
export async function saveRecycleRates(rates: RecycleRateSettings): Promise<void> {
  const client = getSupabaseClient();
  const now = new Date().toISOString();
  const rows = [
    { key: "recycle_rate_raw", value: String(clampRate(rates.rawRate)), updated_at: now },
    { key: "recycle_rate_semi", value: String(clampRate(rates.semiRate)), updated_at: now },
  ];
  const { error } = await client.from("app_settings").upsert(rows, { onConflict: "key" });
  if (error) throw new Error(`保存回收比例失败: ${error.message}`);
}
