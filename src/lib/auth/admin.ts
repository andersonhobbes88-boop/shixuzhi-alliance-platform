import "server-only";
import { cookies } from "next/headers";
import { createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { getSupabase } from "@/storage/database/supabase-client";
import type { Member } from "@/lib/data/shop";
import { syncMemberLevel } from "@/lib/data/member-level";
import { getServerSecret } from "@/lib/auth/server-secret";
import { isAllianceIsolatedMode } from "@/lib/auth/db-mode";

const COOKIE_NAME = "guild_session_token";
const SEVEN_DAYS = 60 * 60 * 24 * 7;

export interface SessionUser {
  id: number;
  name: string;
  loginName: string | null;
  role: "admin" | "member";
  levelId: number | null;
  levelName: string | null;
  levelSortOrder: number | null;
  levelIconUrl: string | null;
  balance: number;
  creditLimit: number;
  canRecycle: boolean;
  mustChangePassword: boolean;
}

export type SessionInfo = SessionUser & { admin: boolean };

function getSecret(): string {
  return getServerSecret();
}

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  const derived = scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  if (!stored || !stored.includes(":")) return false;
  const [salt, hash] = stored.split(":");
  const derived = scryptSync(password, salt, 64);
  const expected = Buffer.from(hash, "hex");
  if (derived.length !== expected.length) return false;
  return timingSafeEqual(derived, expected);
}

function b64url(input: Buffer | string): string {
  return Buffer.from(input).toString("base64url");
}

export function signToken(payload: Record<string, unknown>): string {
  const body = b64url(JSON.stringify({ ...payload, exp: Math.floor(Date.now() / 1000) + SEVEN_DAYS }));
  const sig = createHmac("sha256", getSecret()).update(body).digest("base64url");
  return `${body}.${sig}`;
}

function verifyToken(token: string): Record<string, unknown> | null {
  const [body, sig] = token.split(".");
  if (!body || !sig) return null;
  const expected = createHmac("sha256", getSecret()).update(body).digest("base64url");
  if (sig.length !== expected.length || !timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) {
    return null;
  }
  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as Record<string, unknown>;
    if (typeof payload.exp !== "number" || payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch {
    return null;
  }
}

/** 拥有材料回收权限的标签（命中任一即授予回收权限） */

async function hydrate(id: number): Promise<SessionUser | null> {
  if (isAllianceIsolatedMode()) {
    const { data, error } = await getSupabase()
      .from("alliance_members")
      .select("id,display_name,login_name,password_hash,role,level_id,level_name,level_sort_order,level_icon_url,credit_limit,balance,active,can_recycle,must_change_password,is_super_admin,admin_permissions")
      .eq("id", id)
      .maybeSingle();
    if (error || !data || !data.active) return null;
    return {
      id: data.id as number,
      name: data.display_name as string,
      loginName: (data.login_name as string | null) ?? null,
      role: data.role === "admin" ? "admin" : "member",
      levelId: (data.level_id as number | null) ?? null,
      levelName: (data.level_name as string | null) ?? null,
      levelSortOrder: (data.level_sort_order as number | null) ?? null,
      levelIconUrl: (data.level_icon_url as string | null) ?? null,
      balance: Number(data.balance ?? 0),
      creditLimit: Number(data.credit_limit ?? 0),
      canRecycle: data.can_recycle !== false,
      mustChangePassword: Boolean(data.must_change_password),
    };
  }
  const { data, error } = await getSupabase()
    .from("members")
    .select("id,name,login_name,password_hash,role,level_id,must_change_password,balance,active,can_recycle,member_levels(id,name,credit_limit,sort_order,icon_url)")
    .eq("id", id)
    .maybeSingle();
  if (error || !data || !data.active) return null;
  const level = (data.member_levels as unknown as { id: number; name: string; credit_limit: number; sort_order: number | null; icon_url: string | null } | null) ?? null;
  const canRecycle = true;
  return {
    id: data.id as number,
    name: data.name as string,
    loginName: (data.login_name as string | null) ?? null,
    role: data.role === "admin" ? "admin" : "member",
    levelId: (data.level_id as number | null) ?? level?.id ?? null,
    levelName: level?.name ?? null,
    levelSortOrder: level?.sort_order ?? null,
    levelIconUrl: level?.icon_url ?? null,
    balance: Number(data.balance ?? 0),
    creditLimit: Number(level?.credit_limit ?? 0),
    canRecycle,
    mustChangePassword: Boolean(data.must_change_password),
  };
}

export async function getSession(): Promise<SessionInfo | null> {
  const store = await cookies();
  const token = store.get(COOKIE_NAME)?.value;
  if (!token) return null;
  const payload = verifyToken(token);
  if (!payload || typeof payload.uid !== "number") return null;
  // 旧交易站按储值/消费阈值同步等级。独立联盟等级字段由联盟认证迁移维护。
  if (!isAllianceIsolatedMode()) {
    try {
      await syncMemberLevel(payload.uid);
    } catch {
      /* 同步失败不阻断会话 */
    }
  }
  const user = await hydrate(payload.uid);
  if (!user) return null;
  return { ...user, admin: user.role === "admin" };
}

export async function setSessionCookie(uid: number): Promise<void> {
  const store = await cookies();
  store.set(COOKIE_NAME, signToken({ uid }), {
    httpOnly: true,
    sameSite: "lax",
    // 生产（HTTPS）强制 secure。仅允许明确标记的本地演示环境走 HTTP，
    // 避免本地演示服务器因复用 production 构建而丢失会话 Cookie。
    secure: process.env.NODE_ENV === "production" && process.env.SX_LOCAL_DEMO !== "1",
    path: "/",
    maxAge: SEVEN_DAYS,
  });
}

export async function clearSessionCookie(): Promise<void> {
  const store = await cookies();
  store.delete(COOKIE_NAME);
}

/** 仅管理员可用的服务端守卫（用于 Route Handler） */
export async function requireAdmin(): Promise<SessionUser> {
  const session = await getSession();
  if (!session?.admin) throw new AdminAuthError();
  return session;
}

/** 已登录即可（管理员或会员本人） */
export async function requireLogin(): Promise<SessionUser> {
  const session = await getSession();
  if (!session) throw new AdminAuthError();
  return session;
}

export class AdminAuthError extends Error {
  constructor(message = "未登录或无权限") {
    super(message);
    this.name = "AdminAuthError";
  }
}

export async function authenticate(loginName: string, password: string): Promise<Member | null> {
  const safeName = loginName.replace(/[(),\\]/g, "");
  if (isAllianceIsolatedMode()) {
    const res = await getSupabase()
      .from("alliance_members")
      .select("id,display_name,login_name,password_hash,must_change_password,role,level_id,note,balance,active,guild,can_recycle")
      .or(`login_name.eq.${safeName},display_name.eq.${safeName}`)
      .eq("active", true)
      .maybeSingle();
    if (res.error || !res.data) return null;
    if (!verifyPassword(password, res.data.password_hash as string)) return null;
    return {
      id: res.data.id,
      name: res.data.display_name,
      login_name: res.data.login_name,
      password_hash: res.data.password_hash,
      must_change_password: Boolean(res.data.must_change_password),
      role: res.data.role === "admin" ? "admin" : "member",
      level_id: res.data.level_id ?? null,
      note: res.data.note ?? "",
      balance: res.data.balance ?? 0,
      active: Boolean(res.data.active),
      guild: res.data.guild ?? null,
      can_recycle: res.data.can_recycle !== false,
    } as unknown as Member;
  }
  const res = await getSupabase()
    .from("members")
    .select("*")
    .or(`login_name.eq.${safeName},name.eq.${safeName}`)
    .eq("active", true)
    .maybeSingle();
  if (res.error || !res.data) return null;
  if (!verifyPassword(password, res.data.password_hash as string)) return null;
  return res.data as unknown as Member;
}
