import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requirePermission, gateByPolicy } from "@/lib/auth/permissions";
import { listTags, createTag, updateTag, deleteTag } from "@/lib/data/shop";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await requirePermission("levels");
  } catch {
    return NextResponse.json({ error: "无权限" }, { status: 403 });
  }
  try {
    return NextResponse.json({ data: await listTags() });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "读取标签失败" }, { status: 500 });
  }
}

const tagSchema = z.object({
  name: z.string().trim().min(1).max(32),
  color: z.string().max(24).optional(),
  isRecycle: z.boolean().optional(),
});

export async function POST(request: NextRequest) {
  try {
    await requirePermission("levels");
    await gateByPolicy(request, "tag.write");
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message || "无权限" }, { status: 403 });
  }
  try {
    const parsed = tagSchema.safeParse(await request.json());
    if (!parsed.success) return NextResponse.json({ error: "标签参数不合法" }, { status: 400 });
    const tag = await createTag({ name: parsed.data.name, color: parsed.data.color, isRecycle: parsed.data.isRecycle });
    return NextResponse.json({ data: tag });
  } catch (err) {
    const message = err instanceof Error ? err.message : "创建标签失败";
    const status = /duplicate|unique|已存在/i.test(message) ? 409 : 400;
    return NextResponse.json({ error: status === 409 ? "标签已存在" : message }, { status });
  }
}

export async function PUT(request: NextRequest) {
  try {
    await requirePermission("levels");
    await gateByPolicy(request, "tag.write");
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message || "无权限" }, { status: 403 });
  }
  try {
    const id = Number(request.nextUrl.searchParams.get("id"));
    if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: "标签 ID 不合法" }, { status: 400 });
    const parsed = tagSchema.partial().safeParse(await request.json());
    if (!parsed.success) return NextResponse.json({ error: "标签参数不合法" }, { status: 400 });
    await updateTag(id, parsed.data);
    return NextResponse.json({ data: { ok: true } });
  } catch (err) {
    const message = err instanceof Error ? err.message : "修改标签失败";
    const status = /duplicate|unique|已存在/i.test(message) ? 409 : 400;
    return NextResponse.json({ error: status === 409 ? "标签已存在" : message }, { status });
  }
}

export async function DELETE(request: NextRequest) {
  try {
    await requirePermission("levels");
    await gateByPolicy(request, "tag.write");
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message || "无权限" }, { status: 403 });
  }
  try {
    const id = Number(request.nextUrl.searchParams.get("id"));
    if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: "标签 ID 不合法" }, { status: 400 });
    await deleteTag(id);
    return NextResponse.json({ data: { ok: true } });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "删除标签失败" }, { status: 400 });
  }
}
