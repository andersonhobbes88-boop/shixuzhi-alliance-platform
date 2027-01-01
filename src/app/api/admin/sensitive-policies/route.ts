import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  requireSuperAdmin,
  writeAuditLog,
  getSensitivePolicies,
  invalidatePolicyCache,
  SENSITIVE_ACTION_KEYS,
  FORCED_SENSITIVE_KEYS,
} from "@/lib/auth/permissions";
import { requireAdmin } from "@/lib/auth/admin";
import { requireSensitive } from "@/lib/auth/sensitive";
import { getSupabase } from "@/storage/database/supabase-client";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await requireAdmin();
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message || "未登录或无权限" }, { status: 401 });
  }
  const map = await getSensitivePolicies();
  return NextResponse.json({
    data: SENSITIVE_ACTION_KEYS.map((k) => ({ actionKey: k, requireSensitive: map[k] !== false })),
  });
}

const schema = z.object({
  policies: z.array(
    z.object({ actionKey: z.string(), requireSensitive: z.boolean() })
  ),
});

export async function PUT(req: NextRequest) {
  let superAdmin: Awaited<ReturnType<typeof requireSuperAdmin>>;
  try {
    superAdmin = await requireSuperAdmin();
    await requireSensitive(req);
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message || "需要验证敏感操作密码" }, { status: 403 });
  }
  let parsed: z.infer<typeof schema>;
  try {
    parsed = schema.parse(await req.json());
  } catch (e) {
    return NextResponse.json({ error: "请求参数有误", detail: (e as Error).message }, { status: 400 });
  }
  const allow = new Set<string>(SENSITIVE_ACTION_KEYS);
  // 核心安全动作强制不可关闭
  const FORCED = new Set<string>(FORCED_SENSITIVE_KEYS);
  const rows = parsed.policies
    .filter((p) => allow.has(p.actionKey))
    .map((p) => ({
      action_key: p.actionKey,
      require_sensitive: FORCED.has(p.actionKey) ? true : p.requireSensitive,
      updated_at: new Date().toISOString(),
      updated_by: superAdmin.id,
    }));
  const supabase = getSupabase();
  const { error } = await supabase.from("sensitive_policies").upsert(rows, { onConflict: "action_key" });
  if (error) return NextResponse.json({ error: "保存失败: " + error.message }, { status: 500 });
  invalidatePolicyCache();
  await writeAuditLog({
    admin: superAdmin,
    action: "sensitive_policies.update",
    detail: { policies: rows.map((r) => ({ k: r.action_key, v: r.require_sensitive })) },
    req,
  });
  return NextResponse.json({ success: true, message: "敏感操作策略已更新" });
}
