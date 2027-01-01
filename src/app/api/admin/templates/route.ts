import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireSuperAdmin, writeAuditLog, ALL_ADMIN_PERMISSIONS } from "@/lib/auth/permissions";
import { getSupabase } from "@/storage/database/supabase-client";
import { listAdminTemplates, createAdminTemplate, updateAdminTemplate, deleteAdminTemplate } from "@/lib/data/admin-template";
import { compressDataUri, compressNoticeField } from "@/lib/image/tinify";

export const dynamic = "force-dynamic";

const mimeWhitelist = ["data:image/png", "data:image/jpeg", "data:image/webp", "data:image/gif"];

function validIcon(icon?: string | null): boolean {
  if (!icon) return true;
  if (typeof icon !== "string") return false;
  if (!mimeWhitelist.some((m) => icon.startsWith(m))) return false;
  // 粗略限制长度（data URI ≤ 600KB：base64 前缀 + 内容）
  return icon.length <= 900_000;
}

export async function GET() {
  try {
    await requireSuperAdmin();
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message || "无权限" }, { status: 403 });
  }
  const templates = await listAdminTemplates();
  return NextResponse.json({ data: templates });
}

const schema = z.object({
  name: z.string().trim().min(1, "模板名称不能为空").max(24, "模板名称过长"),
  iconUrl: z.string().max(900_000).nullable().optional(),
  description: z.string().max(255).optional(),
  permissions: z.array(z.enum(ALL_ADMIN_PERMISSIONS as [string, ...string[]])).default([]),
});

export async function POST(req: NextRequest) {
  let superAdmin;
  try {
    superAdmin = await requireSuperAdmin();
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message || "无权限" }, { status: 403 });
  }
  let body;
  try {
    body = schema.parse(await req.json());
  } catch (e) {
    return NextResponse.json({ error: "请求参数有误", detail: (e as Error).message }, { status: 400 });
  }
  const supabase = getSupabase();
  const { data } = await supabase.from("admin_templates").select("count").limit(1);
  void data;
  if (!validIcon(body.iconUrl)) return NextResponse.json({ error: "图标格式不合法（仅支持 PNG/JPG/WebP/GIF）" }, { status: 400 });
  const img = body.iconUrl ? await compressDataUri(body.iconUrl) : null;
  const created = await createAdminTemplate({
    name: body.name,
    iconUrl: img ? img.dataUri : body.iconUrl ?? null,
    description: body.description ?? "",
    permissions: body.permissions,
  });
  if (!created) return NextResponse.json({ error: "创建模板失败" }, { status: 500 });
  await writeAuditLog({
    admin: superAdmin,
    action: "admin_template.create",
    targetType: "template",
    targetId: created.id,
    detail: { name: created.name, permissions: created.permissions },
    req,
  });
  return NextResponse.json({ success: true, data: created, ...compressNoticeField(img) }, { status: 201 });
}

const patchSchema = z.object({
  id: z.number().int().positive(),
  name: z.string().trim().min(1).max(24).optional(),
  iconUrl: z.string().max(900_000).nullable().optional(),
  description: z.string().max(255).optional(),
  permissions: z.array(z.enum(ALL_ADMIN_PERMISSIONS as [string, ...string[]])).optional(),
});

export async function PATCH(req: NextRequest) {
  let superAdmin;
  try {
    superAdmin = await requireSuperAdmin();
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message || "无权限" }, { status: 403 });
  }
  let body;
  try {
    body = patchSchema.parse(await req.json());
  } catch (e) {
    return NextResponse.json({ error: "请求参数有误", detail: (e as Error).message }, { status: 400 });
  }
  if (!validIcon(body.iconUrl)) return NextResponse.json({ error: "图标格式不合法" }, { status: 400 });
  const img = body.iconUrl ? await compressDataUri(body.iconUrl) : null;
  const updated = await updateAdminTemplate(body.id, {
    name: body.name,
    iconUrl: img ? img.dataUri : body.iconUrl,
    description: body.description,
    permissions: body.permissions,
  });
  if (!updated) return NextResponse.json({ error: "模板不存在或更新失败" }, { status: 404 });
  await writeAuditLog({
    admin: superAdmin,
    action: "admin_template.update",
    targetType: "template",
    targetId: updated.id,
    detail: { name: updated.name },
    req,
  });
  return NextResponse.json({ success: true, data: updated, ...compressNoticeField(img) });
}

const delSchema = z.object({ id: z.number().int().positive() });

export async function DELETE(req: NextRequest) {
  let superAdmin;
  try {
    superAdmin = await requireSuperAdmin();
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message || "无权限" }, { status: 403 });
  }
  let body;
  try {
    body = delSchema.parse(await req.json());
  } catch (e) {
    return NextResponse.json({ error: "请求参数有误" }, { status: 400 });
  }
  const ok = await deleteAdminTemplate(body.id);
  if (!ok) return NextResponse.json({ error: "模板不存在或删除失败" }, { status: 404 });
  await writeAuditLog({
    admin: superAdmin,
    action: "admin_template.delete",
    targetType: "template",
    targetId: body.id,
    detail: { id: body.id },
    req,
  });
  return NextResponse.json({ success: true, message: "模板已删除" });
}