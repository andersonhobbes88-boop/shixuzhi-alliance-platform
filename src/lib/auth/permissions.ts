import "server-only";
import { NextRequest } from "next/server";
import { getSupabase } from "@/storage/database/supabase-client";
import { getSession, requireAdmin, type SessionUser } from "./admin";
import { getClientIp } from "./rate-limit";
import { isAllianceIsolatedMode } from "./db-mode";

/**
 * 管理员权限体系：
 * - 核心超级管理员（members.is_super_admin=true，店主=id=1）拥有全部权限，
 *   且是唯一可进入「管理员」板块、授权/编辑其他管理员、改敏感密码、配置敏感策略、看审计记录的人。
 * - 其他管理员（role='admin'）可进入普通后台 Tab，细粒度能力由 ADMIN_PERMISSIONS 授予（由核心管理员配置）。
 */

// 权限 key/label/查看与修改拆分判定为纯元数据，抽到 client-safe 模块，前后端共用一份
export {
  ADMIN_PERMISSIONS,
  ALL_ADMIN_PERMISSIONS,
  PERMISSION_LABELS,
  PERMISSION_TABS,
  canViewPrices,
  canEditPrices,
  canEditMarkups,
} from "./permission-meta";
export type { AdminPermission } from "./permission-meta";
import { ALL_ADMIN_PERMISSIONS, type AdminPermission } from "./permission-meta";

// 敏感动作键/标签/分组/强制红线为纯元数据，抽到 client-safe 模块，供前后端共用
export {
  SENSITIVE_ACTION_KEYS,
  SENSITIVE_ACTION_LABELS,
  SENSITIVE_POLICY_GROUPS,
  FORCED_SENSITIVE_KEYS,
} from "./sensitive-policy-meta";
export type { SensitiveActionKey, SensitivePolicyGroup } from "./sensitive-policy-meta";
import {
  SENSITIVE_ACTION_KEYS,
  FORCED_SENSITIVE_KEYS,
  type SensitiveActionKey,
} from "./sensitive-policy-meta";

const policyCache = new Map<string, { value: Record<string, boolean>; at: number }>();
const POLICY_TTL = 15_000;

/** 读取敏感操作策略：action_key → 是否需要敏感密码（默认关闭，安全红线动作默认开启） */
export async function getSensitivePolicies(): Promise<Record<string, boolean>> {
  const cached = policyCache.get("p");
  if (isAllianceIsolatedMode()) {
    const map: Record<string, boolean> = {};
    for (const k of SENSITIVE_ACTION_KEYS) map[k] = FORCED_SENSITIVE_KEYS.includes(k);
    policyCache.set("p", { value: map, at: Date.now() });
    return map;
  }
  if (cached && Date.now() - cached.at < POLICY_TTL) return cached.value;
  const { data } = await getSupabase()
    .from("sensitive_policies")
    .select("action_key,require_sensitive");
  const map: Record<string, boolean> = {};
  for (const k of SENSITIVE_ACTION_KEYS) map[k] = FORCED_SENSITIVE_KEYS.includes(k);
  for (const r of (data ?? []) as Array<{ action_key: string; require_sensitive: boolean }>) {
    map[r.action_key] = r.require_sensitive;
  }
  policyCache.set("p", { value: map, at: Date.now() });
  return map;
}

export function invalidatePolicyCache() {
  policyCache.clear();
}

/** 某动作是否需要敏感密码 */
export async function actionRequiresSensitive(key: SensitiveActionKey): Promise<boolean> {
  const map = await getSensitivePolicies();
  return map[key] !== false;
}

export interface AdminSession extends SessionUser {
  isSuperAdmin: boolean;
  permissions: AdminPermission[];
}

/** 读取管理员扩展信息（超管标记 + 细粒度权限） */
export async function getAdminSession(): Promise<AdminSession | null> {
  const s = await getSession();
  if (!s || s.role !== "admin") return null;
  const { data } = await getSupabase()
    .from(isAllianceIsolatedMode() ? "alliance_members" : "members")
    .select("is_super_admin,admin_permissions")
    .eq("id", s.id)
    .maybeSingle();
  // id=1（店主）恒为超级管理员，即使 DB 标记被误改也强制兜底为最高权限
  const isSuperAdmin = s.id === 1 || Boolean((data as { is_super_admin?: boolean } | null)?.is_super_admin);
  const raw = (data as { admin_permissions?: string[] | null } | null)?.admin_permissions;
  const permissions: AdminPermission[] = isSuperAdmin
    ? ALL_ADMIN_PERMISSIONS
    : Array.isArray(raw)
      ? (raw.filter((p) => ALL_ADMIN_PERMISSIONS.includes(p as AdminPermission)) as AdminPermission[])
      : [];
  return { ...s, isSuperAdmin, permissions };
}

export class PermissionError extends Error {
  status: number;
  constructor(message: string, status = 403) {
    super(message);
    this.status = status;
  }
}

/** 要求管理员（普通管理员或核心） */
export async function requireAnyAdmin(): Promise<AdminSession> {
  const s = await requireAdmin();
  const admin = await getAdminSession();
  // requireAdmin 通过即可（admin 一定存在）
  return admin ?? ({ ...s, isSuperAdmin: false, permissions: [] } as AdminSession);
}

/** 要求拥有某项权限（核心管理员恒通过） */
export async function requirePermission(perm: AdminPermission): Promise<AdminSession> {
  const admin = await requireAnyAdmin();
  if (admin.isSuperAdmin || admin.permissions.includes(perm)) return admin;
  throw new PermissionError("该操作需要更高的管理员权限，请联系店主授权", 403);
}

/** 要求拥有列表中任一权限（核心管理员恒通过；用于查看/修改拆分后的兼容判定） */
export async function requireAnyPermission(perms: AdminPermission[]): Promise<AdminSession> {
  const admin = await requireAnyAdmin();
  if (admin.isSuperAdmin || perms.some((p) => admin.permissions.includes(p))) return admin;
  throw new PermissionError("该操作需要更高的管理员权限，请联系店主授权", 403);
}

/** 仅核心超级管理员 */
export async function requireSuperAdmin(): Promise<AdminSession> {
  const admin = await requireAnyAdmin();
  if (!admin.isSuperAdmin) throw new PermissionError("仅核心管理员（店主）可操作该功能", 403);
  return admin;
}

/**
 * 敏感动作统一门：根据核心管理员配置的策略决定是否校验 X-Sensitive-Token。
 * - 核心/普通管理员一视同仁（策略命中就要敏感密码）。
 */
export async function gateByPolicy(req: NextRequest, key: SensitiveActionKey): Promise<void> {
  if (!(await actionRequiresSensitive(key))) return;
  const { requireSensitive } = await import("./sensitive");
  await requireSensitive(req);
}

interface AuditInput {
  admin: { id: number; name: string };
  action: string;
  targetType?: string;
  targetId?: string | number | null;
  detail?: Record<string, unknown>;
  req?: NextRequest;
}

/** 记录管理员后台操作审计（长期留存；失败不阻断主流程） */
export async function writeAuditLog(input: AuditInput): Promise<void> {
  try {
    await getSupabase()
      .from(isAllianceIsolatedMode() ? "alliance_admin_audit_logs" : "admin_audit_logs")
      .insert({
        admin_id: input.admin.id,
        admin_name: input.admin.name,
        action: input.action,
        target_type: input.targetType ?? "",
        target_id: input.targetId != null ? String(input.targetId) : "",
        // detail 列实际为 text：必须 JSON.stringify 后写入，直接传对象会被驱动退化成 "[object Object]"
        detail:
          input.detail == null
            ? null
            : typeof input.detail === "string"
              ? input.detail
              : JSON.stringify(input.detail),
        ip: input.req ? getClientIp(input.req) : "",
      });
  } catch {
    /* 审计失败不阻断业务 */
  }
}

/** 读审计记录（仅核心管理员） */
export async function listAuditLogs(opts: { limit?: number; offset?: number; adminId?: number; action?: string } = {}) {
  const limit = Math.min(opts.limit ?? 50, 200);
  const offset = opts.offset ?? 0;
  let q = getSupabase()
    .from(isAllianceIsolatedMode() ? "alliance_admin_audit_logs" : "admin_audit_logs")
    .select("*")
    .order("created_at", { ascending: false })
    .range(offset, offset + limit - 1);
  if (opts.adminId) q = q.eq("admin_id", opts.adminId);
  if (opts.action) q = q.eq("action", opts.action);
  const { data, error } = await q;
  if (error) throw new Error("读取操作记录失败: " + error.message);
  return (data ?? []) as Array<{
    id: number;
    admin_id: number;
    admin_name: string;
    action: string;
    target_type: string;
    target_id: string;
    detail: Record<string, unknown> | null;
    ip: string;
    created_at: string;
  }>;
}
