import "server-only";
import { cookies } from "next/headers";
import { randomBytes, scryptSync, timingSafeEqual, createHmac } from "node:crypto";
import { getSupabase } from "@/storage/database/supabase-client";
import { verifyPassword, requireAdmin } from "@/lib/auth/admin";
import { checkRateLimit } from "@/lib/auth/rate-limit";
import { getServerSecret } from "@/lib/auth/server-secret";

export const SENSITIVE_SETTING_KEY = "admin_sensitive_password";

const SENSITIVE_TOKEN_COOKIE = "guild_sensitive_token";
const SENSITIVE_TOKEN_TTL = 10 * 60; // 10 分钟

/**
 * 敏感操作密码使用比普通登录密码更强的 scrypt 参数（N=65536, r=8, p=2, 64B），
 * 显著抬高离线爆破成本；哈希自描述带参数前缀，便于未来继续调参。
 */
const SN_N = 65536;
const SN_R = 8;
const SN_P = 2;
const SN_KEYLEN = 64;
const SN_TAG = `scrypt$N=${SN_N}$r=${SN_R}$p=${SN_P}`;
// N*r*128 ≈ 64MB，预留上限
const SN_MAXMEM = 128 * 1024 * 1024;

function getSecret(): string {
  return getServerSecret(process.env.COZE_SENSITIVE_SECRET);
}

function hashStrong(password: string): string {
  const salt = randomBytes(16).toString("hex");
  const derived = scryptSync(password, salt, SN_KEYLEN, { N: SN_N, r: SN_R, p: SN_P, maxmem: SN_MAXMEM }).toString("hex");
  return `${SN_TAG}$${salt}$${derived}`;
}

function verifyStrong(password: string, stored: string): boolean {
  const parts = stored.split("$");
  // 期望: [tag, "N=..", "r=..", "p=..", salt, hash]
  if (parts.length !== 6) return false;
  const n = Number(parts[1]?.split("=")[1]);
  const r = Number(parts[2]?.split("=")[1]);
  const p = Number(parts[3]?.split("=")[1]);
  const salt = parts[4];
  const hash = parts[5];
  if (!n || !r || !p || !salt || !hash) return false;
  let derived: Buffer;
  try {
    derived = scryptSync(password, salt, SN_KEYLEN, { N: n, r, p, maxmem: SN_MAXMEM });
  } catch {
    return false;
  }
  const expected = Buffer.from(hash, "hex");
  return derived.length === expected.length && timingSafeEqual(derived, expected);
}

/** 校验敏感操作密码；对敏感密码校验做失败限流，防在线爆破 */
export function sensitiveVerifyAllowed(ip: string): { allowed: boolean; retryAfterSec: number } {
  // 窗口 10 分钟内允许 10 次失败；触发后仅封禁 2 分钟，避免误伤正常使用
  const r = checkRateLimit(`sens-verify:ip:${ip}`, { windowMs: 10 * 60_000, max: 10, blockMs: 2 * 60_000 });
  return { allowed: r.allowed, retryAfterSec: r.retryAfterSec };
}

export async function getSensitiveHash(): Promise<string | null> {
  const { data, error } = await getSupabase()
    .from("app_settings")
    .select("value")
    .eq("key", SENSITIVE_SETTING_KEY)
    .maybeSingle();
  if (error || !data) return null;
  return data.value as string;
}

export async function setSensitivePassword(password: string): Promise<void> {
  const hash = hashStrong(password);
  const { error } = await getSupabase().from("app_settings").upsert(
    {
      key: SENSITIVE_SETTING_KEY,
      value: hash,
      description: "管理员敏感操作二次验证密码（与登录密码独立，高强度 scrypt）",
      updated_at: new Date().toISOString(),
    },
    { onConflict: "key" },
  );
  if (error) throw new Error(`保存敏感操作密码失败: ${error.message}`);
}

export async function verifySensitivePassword(password: string): Promise<{ ok: boolean; legacy: boolean }> {
  if (!password) return { ok: false, legacy: false };
  const hash = await getSensitiveHash();
  if (!hash) return { ok: false, legacy: false };
  // 新格式：高强度 scrypt（自描述）
  if (hash.startsWith("scrypt$")) return { ok: verifyStrong(password, hash), legacy: false };
  // 兼容旧格式（普通 scrypt salt:hash）；验证通过后由调用方决定是否升级哈希
  return { ok: verifyPassword(password, hash), legacy: true };
}

/** 旧格式哈希在校验通过后静默升级为高强度格式 */
export async function upgradeSensitiveHashIfLegacy(password: string): Promise<void> {
  try {
    await setSensitivePassword(password);
  } catch {
    // 升级失败不影响主流程
  }
}

function b64url(input: Buffer | string): string {
  return Buffer.from(input).toString("base64url");
}

/** 签发短期敏感操作 token（10 分钟） */
export function signSensitiveToken(memberId: number): string {
  const body = b64url(JSON.stringify({ s: "sop", uid: memberId, exp: Math.floor(Date.now() / 1000) + SENSITIVE_TOKEN_TTL }));
  const sig = createHmac("sha256", getSecret()).update(body).digest("base64url");
  return `${body}.${sig}`;
}

function verifySensitiveToken(token: string, memberId: number): boolean {
  const [body, sig] = token.split(".");
  if (!body || !sig) return false;
  const expected = createHmac("sha256", getSecret()).update(body).digest("base64url");
  if (sig.length !== expected.length || !timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return false;
  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as { s?: string; uid?: number; exp?: number };
    if (payload.s !== "sop") return false;
    if (!Number.isInteger(payload.uid) || payload.uid !== memberId) return false;
    if (typeof payload.exp !== "number" || payload.exp < Math.floor(Date.now() / 1000)) return false;
    return true;
  } catch {
    return false;
  }
}

/** 校验请求头 X-Sensitive-Token 是否有效（必须先登录管理员） */
export async function requireSensitive(request: Request): Promise<void> {
  const session = await requireAdmin();
  const token = request.headers.get("x-sensitive-token");
  if (!token || !verifySensitiveToken(token, session.id)) {
    const err = new Error("SENSITIVE_REQUIRED") as Error & { code?: string };
    err.code = "SENSITIVE_REQUIRED";
    throw err;
  }
}

export class SensitiveRequiredError extends Error {}

/** 校验请求头 X-Sensitive-Token 是否有效（必须先登录管理员）；不抛错，返回是否通过 */
export async function isSensitiveAuthorized(request: Request): Promise<boolean> {
  const session = await requireAdmin().catch(() => null);
  if (!session) return false;
  const token = request.headers.get("x-sensitive-token");
  if (!token) return false;
  return verifySensitiveToken(token, session.id);
}
