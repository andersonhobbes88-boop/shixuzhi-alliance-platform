// 黑市计算（军需行利润率）——权限配置与付费开通记录（app_settings 存储）
//
// 两份配置都放 app_settings，避免新增表（生产库无 DDL 通道）：
// - key `market_settings`：功能开关 / 免费等级 / 付费价格（包月、单次时长）
// - key `market_grants`：付费开通记录 JSON（memberId → {kind, price, startsAt, expiresAt}）
//   会员量级小（数十人），JSON 全量读写 + 写时失效缓存足够。
//
// 授权判定优先级：管理员 > 功能开关 > 免费等级（后台配置，默认黄金及以上） > 有效付费开通 > 拒绝。

import {exception} from "@/lib/house/store";
import { getSupabaseClient } from "@/storage/database/supabase-client";

export interface MarketSettings {
  /** 功能总开关（关闭时所有人不可用，含付费已开通者） */
  enabled: boolean;
  /** 免费使用的会员等级 id 集合（后台可配；默认初始化为黄金及以上） */
  allowedLevelIds: number[];
  /** 包月价格（游戏币，30 天） */
  monthlyPrice: number;
  /** 单次开通价格（游戏币） */
  hourlyPrice: number;
  /** 单次开通时长（分钟） */
  hourlyMinutes: number;
}

export const MARKET_SETTINGS_KEY = "market_settings";
export const MARKET_GRANTS_KEY = "market_grants";

/** 默认价格：包月 500 万、单次 50 万 / 1 小时（后台可改） */
export const DEFAULT_MARKET_SETTINGS: MarketSettings = {
  enabled: false,
  allowedLevelIds: [],
  monthlyPrice: 5_000_000,
  hourlyPrice: 500_000,
  hourlyMinutes: 60,
};

export type MarketGrantKind = "monthly" | "hourly";

export interface MarketGrant {
  kind: MarketGrantKind;
  /** 开通时快照价格 */
  price: number;
  startsAt: string;
  expiresAt: string;
  updatedAt: string;
}

export type MarketGrants = Record<string, MarketGrant>;

/** 访问判定结果 */
export interface MarketAccessResult {
  allowed: boolean;
  /** 免费通道（管理员 / 配置等级）通过时为 true，付费开通为 false */
  freeAccess: boolean;
  reason: "admin" | "enabled" | "level" | "grant" | "disabled" | "login" | "locked";
  reasonText: string;
  /** 付费开通的到期时间（ISO，仅 grant 通过时返回） */
  expiresAt: string | null;
  /** 当前配置（locked 时前端展示价格/免费名单用） */
  settings: MarketSettings;
}

/* ---------------- settings ---------------- */

let settingsCache: { value: MarketSettings; exists: boolean; at: number } | null = null;
const SETTINGS_TTL = 30_000;

function parseSettings(raw: string | null | undefined): { value: MarketSettings; exists: boolean } {
  if (raw === null || raw === undefined || raw === "") {
    return { value: { ...DEFAULT_MARKET_SETTINGS }, exists: false };
  }
  try {
    const obj = JSON.parse(raw) as Partial<MarketSettings>;
    const value: MarketSettings = {
      enabled: obj.enabled === true,
      allowedLevelIds: Array.isArray(obj.allowedLevelIds)
        ? obj.allowedLevelIds.map((x) => Math.floor(Number(x))).filter((x) => Number.isFinite(x) && x > 0)
        : [],
      monthlyPrice: Math.max(0, Math.floor(Number(obj.monthlyPrice) || 0)) || DEFAULT_MARKET_SETTINGS.monthlyPrice,
      hourlyPrice: Math.max(0, Math.floor(Number(obj.hourlyPrice) || 0)) || DEFAULT_MARKET_SETTINGS.hourlyPrice,
      hourlyMinutes: Math.max(1, Math.floor(Number(obj.hourlyMinutes) || 0)) || DEFAULT_MARKET_SETTINGS.hourlyMinutes,
    };
    return { value, exists: true };
  } catch {
    return { value: { ...DEFAULT_MARKET_SETTINGS }, exists: false };
  }
}

/** 读取黑市配置（30s 内存缓存；key 不存在时返回默认值且 exists=false） */
export async function getMarketSettings(): Promise<{ settings: MarketSettings; exists: boolean }> {
  if (settingsCache && Date.now() - settingsCache.at < SETTINGS_TTL) {
    return { settings: settingsCache.value, exists: settingsCache.exists };
  }
  const client = getSupabaseClient();
  const { data, error } = await client
    .from("app_settings")
    .select("value")
    .eq("key", MARKET_SETTINGS_KEY)
    .maybeSingle();
  if (error) throw new Error(`读取黑市配置失败: ${error.message}`);
  const parsed = parseSettings((data as { value?: string } | null)?.value ?? null);
  settingsCache = { value: parsed.value, exists: parsed.exists, at: Date.now() };
  return { settings: parsed.value, exists: parsed.exists };
}

/** 保存黑市配置（整体覆盖写，立即失效缓存） */
export async function setMarketSettings(next: MarketSettings): Promise<void> {
  const client = getSupabaseClient();
  const { error } = await client
    .from("app_settings")
    .upsert({ key: MARKET_SETTINGS_KEY, value: JSON.stringify(next) }, { onConflict: "key" });
  if (error) throw new Error(`保存黑市配置失败: ${error.message}`);
  settingsCache = null;
}

/* ---------------- grants ---------------- */

/** 读取全部付费开通记录（实时读，量小） */
export async function getMarketGrants(): Promise<MarketGrants> {
  const client = getSupabaseClient();
  const { data, error } = await client
    .from("app_settings")
    .select("value")
    .eq("key", MARKET_GRANTS_KEY)
    .maybeSingle();
  if (error) throw new Error(`读取黑市开通记录失败: ${error.message}`);
  const raw = (data as { value?: string } | null)?.value;
  if (!raw) return {};
  try {
    const obj = JSON.parse(raw) as MarketGrants;
    return obj && typeof obj === "object" ? obj : {};
  } catch {
    return {};
  }
}

async function writeGrants(grants: MarketGrants): Promise<void> {
  const client = getSupabaseClient();
  const { error } = await client
    .from("app_settings")
    .upsert({ key: MARKET_GRANTS_KEY, value: JSON.stringify(grants) }, { onConflict: "key" });
  if (error) throw new Error(`保存黑市开通记录失败: ${error.message}`);
}

/** 写入/覆盖某会员的开通记录 */
export async function upsertMarketGrant(memberId: number, grant: MarketGrant): Promise<void> {
  const grants = await getMarketGrants();
  grants[String(memberId)] = grant;
  await writeGrants(grants);
}

/** 撤销某会员的开通记录（后台管理用） */
export async function revokeMarketGrant(memberId: number): Promise<void> {
  const grants = await getMarketGrants();
  delete grants[String(memberId)];
  await writeGrants(grants);
}

/* ---------------- 访问判定 ---------------- */

export interface MarketAccessMember {
  id: number;
  role: string;
  levelId: number | null;
}

/** 判定某会员是否可用黑市计算（管理员 > 开关 > 免费等级 > 有效付费 > 拒绝） */
export async function evaluateMarketAccess(member: MarketAccessMember): Promise<MarketAccessResult> {
  const { settings } = await getMarketSettings();
  const base = { settings };

  if (member.role === "admin") {
    return { ...base, allowed: true, freeAccess: true, reason: "admin", reasonText: "管理员免费使用", expiresAt: null };
  }
  if (!settings.enabled) {
    return { ...base, allowed: false, freeAccess: false, reason: "disabled", reasonText: "黑市计算暂未开放", expiresAt: null };
  }
  const override=await exception("market",member.id,member.levelId)
  if(override!==null)return {...base,allowed:override,freeAccess:override,reason:override?"enabled":"locked",reasonText:override?"个人免费授权":"请联系游戏网站管理员开通",expiresAt:null}
  if (member.levelId != null && settings.allowedLevelIds.includes(member.levelId)) {
    return { ...base, allowed: true, freeAccess: true, reason: "level", reasonText: "会员等级免费使用", expiresAt: null };
  }
  const grants = await getMarketGrants();
  const grant = grants[String(member.id)];
  if (grant && new Date(grant.expiresAt).getTime() > Date.now()) {
    const kindText = grant.kind === "monthly" ? "包月" : "单次";
    return {
      ...base,
      allowed: true,
      freeAccess: false,
      reason: "grant",
      reasonText: `已付费开通（${kindText}）`,
      expiresAt: grant.expiresAt,
    };
  }
  return {
    ...base,
    allowed: false,
    freeAccess: false,
    reason: "locked",
    reasonText: "请联系游戏网站管理员开通",
    expiresAt: null,
  };
}
