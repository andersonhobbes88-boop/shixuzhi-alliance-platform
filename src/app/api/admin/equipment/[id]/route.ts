import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requirePermission, gateByPolicy, writeAuditLog } from "@/lib/auth/permissions";
import { deleteEquipment, updateEquipment } from "@/lib/data/equipment-admin";
import { compressDataUri, compressNoticeField } from "@/lib/image/tinify";

export const dynamic = "force-dynamic";

const updateSchema = z.object({
  category: z.string().trim().min(1, "请填写分类"),
  part: z.string().trim().default(""),
  name: z.string().trim().min(1, "请填写装备名"),
  displayName: z.string().trim().default(""),
  alias: z.string().trim().default(""),
  material1: z.preprocess((v) => (v === undefined ? "" : v), z.string().trim().nullable()),
  amount1: z.coerce.number().int().min(0).default(0),
  material2: z.preprocess((v) => (v === undefined ? "" : v), z.string().trim().nullable()),
  amount2: z.coerce.number().int().min(0).default(0),
  artifactKey: z.string().trim().default(""),
  // 神器数量：0 表示无需神器材料
  artifactAmount: z.coerce.number().int().min(0).max(99).default(1),
  sortOrder: z.coerce.number().int().default(0),
  imageUrl: z
    .string()
    .trim()
    .max(20_000_000, "图片过大")
    .refine((v) => v === "" || /^data:image\/(png|jpe?g|webp|gif);base64,/i.test(v), "仅支持 png/jpg/webp/gif 图片")
    .default(""),
});

interface Ctx {
  params: Promise<{ id: string }>;
}

export async function PUT(request: NextRequest, { params }: Ctx) {
  let operator;
  try {
    operator = await requirePermission("equipment");
    await gateByPolicy(request, "equipment.write");
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message || "无权限，如需请联系铁铁" }, { status: 403 });
  }
  try {
    const { id } = await params;
    const numId = Number(id);
    if (!Number.isInteger(numId) || numId <= 0) {
      return NextResponse.json({ error: "装备 ID 不合法" }, { status: 400 });
    }
    const parsed = updateSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json({ error: "参数不合法", detail: parsed.error.flatten() }, { status: 400 });
    }
    const img = await compressDataUri(parsed.data.imageUrl);
    const updated = await updateEquipment(numId, { ...parsed.data, imageUrl: img.dataUri });
    await writeAuditLog({
      admin: operator,
      action: "equipment.update",
      targetType: "equipment",
      targetId: numId,
      detail: { name: updated?.display_name ?? parsed.data.name },
      req: request,
    });
    return NextResponse.json({ data: updated, ...compressNoticeField(img) });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "修改装备失败" }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest, { params }: Ctx) {
  let operator;
  try {
    operator = await requirePermission("equipment");
    await gateByPolicy(request, "equipment.write");
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message || "无权限，如需请联系铁铁" }, { status: 403 });
  }
  try {
    const { id } = await params;
    const numId = Number(id);
    if (!Number.isInteger(numId) || numId <= 0) {
      return NextResponse.json({ error: "装备 ID 不合法" }, { status: 400 });
    }
    await deleteEquipment(numId);
    await writeAuditLog({
      admin: operator,
      action: "equipment.delete",
      targetType: "equipment",
      targetId: numId,
      req: request,
    });
    return NextResponse.json({ data: { ok: true } });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "删除装备失败" }, { status: 500 });
  }
}
