import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireSuperAdmin, writeAuditLog, ADMIN_PERMISSIONS, ALL_ADMIN_PERMISSIONS } from "@/lib/auth/permissions";
import { getSupabase } from "@/storage/database/supabase-client";
import { requireSensitive } from "@/lib/auth/sensitive";
import { getAdminTemplate } from "@/lib/data/admin-template";
import { compressDataUri, compressNoticeField, type CompressOutcome } from "@/lib/image/tinify";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await requireSuperAdmin();
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message || "无权限" }, { status: 403 });
  }
  const supabase = getSupabase();
  const { data, error } = await supabase
    .from("members")
    .select("id,name,login_name,role,is_super_admin,admin_permissions,active,admin_icon_url")
    .or("role.eq.admin,is_super_admin.eq.true")
    .order("is_super_admin", { ascending: false })
    .order("id", { ascending: true });
  if (error) return NextResponse.json({ error: "读取管理员列表失败" }, { status: 500 });
  const admins = (data ?? []).map((m) => ({
    id: m.id,
    name: m.name,
    loginName: m.login_name,
    role: m.role,
    isSuperAdmin: Boolean(m.is_super_admin),
    permissions: m.is_super_admin ? ["*"] : Array.isArray(m.admin_permissions) ? m.admin_permissions : [],
    active: Boolean(m.active),
    iconUrl: m.admin_icon_url ?? null,
  }));
  // 可授权的普通会员候选（非管理员）
  const { data: candidates } = await supabase
    .from("members")
    .select("id,name,login_name")
    .eq("role", "member")
    .eq("active", true)
    .order("id", { ascending: true })
    .limit(500);
  // 模板列表（供授权/编辑管理员时选择）
  const { data: tpl } = await supabase
    .from("admin_templates")
    .select("id,name,icon_url,permissions,description")
    .order("id", { ascending: true });
  const templates = (tpl ?? []).map((t) => ({
    id: t.id,
    name: t.name,
    iconUrl: t.icon_url ?? null,
    permissions: Array.isArray(t.permissions) ? t.permissions : [],
    description: t.description ?? "",
  }));
  return NextResponse.json({
    data: {
      admins,
      candidates: (candidates ?? []).map((c) => ({ id: c.id, name: c.name, loginName: c.login_name })),
      allPermissions: ALL_ADMIN_PERMISSIONS,
      templates,
    },
  });
}

const permsArray = z.array(z.enum(ALL_ADMIN_PERMISSIONS as [string, ...string[]]));

const bodySchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("grant"),
    memberId: z.number().int().positive(),
    permissions: permsArray.default([]),
    templateId: z.number().int().positive().nullish(),
    iconUrl: z.string().nullish(),
  }),
  z.object({ action: z.literal("revoke"), memberId: z.number().int().positive() }),
  z.object({
    action: z.literal("permissions"),
    memberId: z.number().int().positive(),
    permissions: permsArray,
    iconUrl: z.string().nullish(),
  }),
  z.object({
    action: z.literal("icon"),
    memberId: z.number().int().positive(),
    iconUrl: z.string().nullish(),
  }),
]);

export async function POST(req: NextRequest) {
  let superAdmin: Awaited<ReturnType<typeof requireSuperAdmin>>;
  try {
    superAdmin = await requireSuperAdmin();
    await requireSensitive(req);
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message || "需要验证敏感操作密码" }, { status: 403 });
  }
  let parsed;
  try {
    parsed = bodySchema.parse(await req.json());
  } catch (e) {
    return NextResponse.json({ error: "请求参数有误", detail: (e as Error).message }, { status: 400 });
  }
  const supabase = getSupabase();
  const { data: target, error: findErr } = await supabase
    .from("members")
    .select("id,name,role,is_super_admin")
    .eq("id", parsed.memberId)
    .maybeSingle();
  if (findErr || !target) return NextResponse.json({ error: "目标会员不存在" }, { status: 404 });
  // 硬锁：ID=1（核心超级管理员店主）永远不可被授权/撤销/改权限；其他人也无法取代
  if (target.id === 1 || target.is_super_admin) {
    return NextResponse.json({ error: "核心超级管理员（店主）的权限不可修改或取代" }, { status: 403 });
  }

  let compressOutcome: CompressOutcome | null = null;

  if (parsed.action === "grant") {
    let perms = parsed.permissions;
    let iconUrl: string | null = parsed.iconUrl ?? null;
    if (parsed.iconUrl) {
      compressOutcome = await compressDataUri(parsed.iconUrl);
      iconUrl = compressOutcome.dataUri;
    }
    let templateName: string | null = null;
    if (parsed.templateId) {
      const tpl = await getAdminTemplate(parsed.templateId);
      if (tpl) {
        perms = tpl.permissions;
        if (!iconUrl) iconUrl = tpl.iconUrl ?? null;
        templateName = tpl.name;
      }
    }
    const { error } = await supabase
      .from("members")
      .update({ role: "admin", admin_permissions: perms, admin_icon_url: iconUrl })
      .eq("id", target.id);
    if (error) return NextResponse.json({ error: "授权失败: " + error.message }, { status: 500 });
    await writeAuditLog({
      admin: superAdmin,
      action: "admin.grant",
      targetType: "member",
      targetId: target.id,
      detail: { name: target.name, permissions: perms, template: templateName },
      req,
    });
    return NextResponse.json({ success: true, message: `已授权 ${target.name} 为管理员`, ...compressNoticeField(compressOutcome) });
  }

  if (parsed.action === "revoke") {
    if (target.role !== "admin") return NextResponse.json({ error: "该会员不是管理员" }, { status: 400 });
    const { error } = await supabase
      .from("members")
      .update({ role: "member", admin_permissions: [] })
      .eq("id", target.id);
    if (error) return NextResponse.json({ error: "撤销失败: " + error.message }, { status: 500 });
    await writeAuditLog({
      admin: superAdmin,
      action: "admin.revoke",
      targetType: "member",
      targetId: target.id,
      detail: { name: target.name },
      req,
    });
    return NextResponse.json({ success: true, message: `已撤销 ${target.name} 的管理员权限` });
  }

  // icon（管理员头像/图标独立更新）
  if (parsed.action === "icon") {
    if (parsed.iconUrl) {
      compressOutcome = await compressDataUri(parsed.iconUrl);
    }
    const { error: iconErr } = await supabase
      .from("members")
      .update({ admin_icon_url: compressOutcome ? compressOutcome.dataUri : parsed.iconUrl ?? null })
      .eq("id", target.id);
    if (iconErr) return NextResponse.json({ error: "图标更新失败: " + iconErr.message }, { status: 500 });
    await writeAuditLog({
      admin: superAdmin,
      action: "admin.icon",
      targetType: "member",
      targetId: target.id,
      detail: { name: target.name, hasIcon: Boolean(parsed.iconUrl) },
      req,
    });
    return NextResponse.json({ success: true, ...compressNoticeField(compressOutcome) });
  }

  // permissions
  if (target.role !== "admin") return NextResponse.json({ error: "该会员尚未成为管理员" }, { status: 400 });
  if (parsed.iconUrl) {
    compressOutcome = await compressDataUri(parsed.iconUrl);
  }
  const { error } = await supabase
    .from("members")
    .update({ admin_permissions: parsed.permissions, admin_icon_url: compressOutcome ? compressOutcome.dataUri : parsed.iconUrl ?? undefined })
    .eq("id", target.id);
  if (error) return NextResponse.json({ error: "保存权限失败: " + error.message }, { status: 500 });
  await writeAuditLog({
    admin: superAdmin,
    action: "admin.permissions",
    targetType: "member",
    targetId: target.id,
    detail: { name: target.name, permissions: parsed.permissions },
    req,
  });
  return NextResponse.json({ success: true, message: "管理员权限已更新", ...compressNoticeField(compressOutcome) });
}
