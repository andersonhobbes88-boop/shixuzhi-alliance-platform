import "server-only";

import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { getServerSecret } from "@/lib/auth/server-secret";
import { encryptField } from "@/lib/auth/crypto";
import { getSupabase } from "@/storage/database/supabase-client";

const KOOK_API_BASE = (process.env.KOOK_API_BASE_URL || "https://www.kookapp.cn/api/v3").replace(/\/$/, "");
const KOOK_OAUTH_BASE = (process.env.KOOK_OAUTH_BASE_URL || "https://www.kookapp.cn/api/oauth2").replace(/\/$/, "");
const STATE_COOKIE = "alliance_kook_oauth_state";
const STATE_TTL_SECONDS = 10 * 60;

export type KookConfig = {
  configured: boolean;
  clientId: string;
  redirectUri: string;
  guildId: string;
  guildName: string;
  scopes: string[];
  authorizeUrl: string | null;
};

export type KookUser = {
  id: string;
  username: string;
  identifyNum?: string;
  nickname?: string;
  avatar?: string;
};

export type KookGuild = { id: string; name: string };

function configValues() {
  const clientId = String(process.env.KOOK_CLIENT_ID || "").trim();
  const redirectUri = String(process.env.KOOK_REDIRECT_URI || "").trim();
  const guildId = String(process.env.KOOK_GUILD_ID || "").trim();
  const guildName = String(process.env.KOOK_GUILD_NAME || "失序之地联盟频道").trim();
  const scopes = String(process.env.KOOK_OAUTH_SCOPES || "get_user_info get_user_guilds")
    .split(/[ ,]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  return { clientId, redirectUri, guildId, guildName, scopes };
}

export function getKookConfig(): KookConfig {
  const cfg = configValues();
  const configured = Boolean(cfg.clientId && cfg.redirectUri && cfg.guildId);
  if (!configured) {
    return { ...cfg, configured: false, authorizeUrl: null };
  }
  const params = new URLSearchParams({
    client_id: cfg.clientId,
    redirect_uri: cfg.redirectUri,
    response_type: "code",
    scope: cfg.scopes.join(" "),
  });
  return {
    ...cfg,
    configured: true,
    authorizeUrl: `${KOOK_OAUTH_BASE}/authorize?${params.toString()}`,
  };
}

function stateSecret() {
  return getServerSecret(process.env.COZE_SENSITIVE_SECRET || process.env.COZE_FIELD_ENC_KEY);
}

function encodeState(payload: { memberId: number; nonce: string; exp: number }) {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = createHmac("sha256", stateSecret()).update(body).digest("base64url");
  return `${body}.${sig}`;
}

function decodeState(token: string): { memberId: number; nonce: string; exp: number } | null {
  const [body, sig] = token.split(".");
  if (!body || !sig) return null;
  const expected = createHmac("sha256", stateSecret()).update(body).digest("base64url");
  if (sig.length !== expected.length || !timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  try {
    const parsed = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as { memberId?: number; nonce?: string; exp?: number };
    const exp = parsed.exp;
    if (!Number.isInteger(parsed.memberId) || !parsed.nonce || typeof exp !== "number" || !Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) return null;
    return { memberId: parsed.memberId as number, nonce: parsed.nonce, exp };
  } catch {
    return null;
  }
}

export function createKookOAuthState(memberId: number) {
  const nonce = randomBytes(18).toString("base64url");
  const exp = Math.floor(Date.now() / 1000) + STATE_TTL_SECONDS;
  return { token: encodeState({ memberId, nonce, exp }), nonce, maxAge: STATE_TTL_SECONDS };
}

export function verifyKookOAuthState(token: string | null | undefined, expectedNonce?: string | null) {
  const payload = token ? decodeState(token) : null;
  if (!payload) return null;
  if (expectedNonce && payload.nonce !== expectedNonce) return null;
  return payload;
}

async function kookFetch<T>(path: string, init: RequestInit & { token?: string } = {}): Promise<T> {
  const { token, ...request } = init;
  const headers = new Headers(request.headers);
  headers.set("Accept", "application/json");
  if (request.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/x-www-form-urlencoded");
  if (token) headers.set("Authorization", `Bearer ${token}`);
  const res = await fetch(`${KOOK_API_BASE}${path}`, { ...request, headers, cache: "no-store" });
  const body = (await res.json().catch(() => null)) as { code?: number; message?: string; data?: T } | null;
  if (!res.ok || !body || body.code !== 0) {
    throw new Error(`KOOK API 请求失败：${body?.message || res.statusText || res.status}`);
  }
  return body.data as T;
}

async function oauthToken(code: string) {
  const cfg = configValues();
  if (!cfg.clientId || !process.env.KOOK_CLIENT_SECRET || !cfg.redirectUri) throw new Error("KOOK OAuth 配置不完整");
  const params = new URLSearchParams({
    grant_type: "authorization_code",
    client_id: cfg.clientId,
    client_secret: process.env.KOOK_CLIENT_SECRET,
    redirect_uri: cfg.redirectUri,
    code,
  });
  const res = await fetch(`${KOOK_OAUTH_BASE}/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: params,
    cache: "no-store",
  });
  const body = (await res.json().catch(() => null)) as {
    code?: number;
    message?: string;
    data?: { access_token?: string; refresh_token?: string; expires_in?: number; scope?: string };
  } | null;
  if (!res.ok || !body || body.code !== 0 || !body.data?.access_token) {
    throw new Error(`KOOK OAuth 换取令牌失败：${body?.message || res.statusText || res.status}`);
  }
  return body.data;
}

async function getMe(accessToken: string) {
  return kookFetch<KookUser>("/user/me", { token: accessToken });
}

async function getGuilds(accessToken: string) {
  const data = await kookFetch<{ items?: KookGuild[] }>("/guild/list?page=1&page_size=100", { token: accessToken });
  return Array.isArray(data?.items) ? data.items : [];
}

export async function completeKookOAuth(code: string, memberId: number, stateToken: string) {
  const state = verifyKookOAuthState(stateToken);
  if (!state || state.memberId !== memberId) throw new Error("KOOK 授权状态无效或已过期");
  const cfg = configValues();
  const token = await oauthToken(code);
  const user = await getMe(token.access_token!);
  const guilds = await getGuilds(token.access_token!);
  const guild = guilds.find((item) => item.id === cfg.guildId) || null;
  const accessTokenCiphertext = encryptField(token.access_token!);
  const refreshTokenCiphertext = token.refresh_token ? encryptField(token.refresh_token) : "";
  const now = new Date().toISOString();
  const { error } = await getSupabase().from("alliance_kook_bindings").upsert({
    member_id: memberId,
    kook_user_id: String(user.id),
    kook_username: user.nickname || user.username || "",
    guild_id: cfg.guildId,
    guild_name: guild?.name || cfg.guildName,
    joined_guild: Boolean(guild),
    access_token_ciphertext: accessTokenCiphertext,
    refresh_token_ciphertext: refreshTokenCiphertext,
    token_expires_at: new Date(Date.now() + Number(token.expires_in || 0) * 1000).toISOString(),
    scopes: String(token.scope || cfg.scopes.join(" ")).split(/[ ,]+/).filter(Boolean),
    last_checked_at: now,
    updated_at: now,
  }, { onConflict: "member_id" });
  if (error) throw new Error(`保存 KOOK 绑定失败：${error.message}`);
  return { user, guild, joinedGuild: Boolean(guild), guildId: cfg.guildId, guildName: guild?.name || cfg.guildName };
}

export async function getKookBinding(memberId: number) {
  const { data, error } = await getSupabase().from("alliance_kook_bindings").select(
    "member_id,kook_user_id,kook_username,guild_id,guild_name,joined_guild,scopes,token_expires_at,last_checked_at,updated_at",
  ).eq("member_id", memberId).maybeSingle();
  if (error) throw new Error(`读取 KOOK 绑定失败：${error.message}`);
  return data as {
    member_id: number;
    kook_user_id: string;
    kook_username: string;
    guild_id: string;
    guild_name: string;
    joined_guild: boolean;
    scopes: string[];
    token_expires_at: string | null;
    last_checked_at: string | null;
    updated_at: string | null;
  } | null;
}

export async function verifyKookGuildMembership(memberId: number) {
  const binding = await getKookBinding(memberId);
  if (!binding) return { bound: false, joinedGuild: false, binding: null };
  const cfg = configValues();
  // OAuth 返回的公会列表是一次性快照，不能无限期信任。服务者资格最多保留 24 小时，
  // 或直到 OAuth token 过期，届时必须重新绑定（接入 Bot 实时成员查询后可缩短为实时校验）。
  const checkedAt = binding.last_checked_at ? Date.parse(binding.last_checked_at) : Number.NaN;
  const fresh = Number.isFinite(checkedAt) && Date.now() - checkedAt <= 24 * 60 * 60 * 1000;
  const expiresAt = binding.token_expires_at ? Date.parse(binding.token_expires_at) : Number.NaN;
  const tokenFresh = !Number.isFinite(expiresAt) || expiresAt > Date.now();
  return { bound: true, joinedGuild: binding.joined_guild && binding.guild_id === cfg.guildId && fresh && tokenFresh, binding };
}

export function kookUserFingerprint(userId: string) {
  return createHash("sha256").update(userId).digest("hex").slice(0, 16);
}

export const KOOK_STATE_COOKIE = STATE_COOKIE;
