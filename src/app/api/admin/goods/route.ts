import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requirePermission, gateByPolicy, writeAuditLog } from "@/lib/auth/permissions";
import { listGoods, createGoods, updateGoods, deleteGoods, type GoodsInput } from "@/lib/data/goods-admin";
import { compressDataUri, compressNoticeField } from "@/lib/image/tinify";

export const dynamic = "force-dynamic";

const iconSchema = z
  .string()
  .trim()
  .max(20_000_000, "图片过大")
  .refine((v) => v === "" || /^data:image\/(png|jpe?g|webp|gif);base64,/i.test(v), "仅支持 png/jpg/webp/gif 图片")
  .default("");

const goodsSchema = z.object({
  cat1: z.string().trim().min(1, "请填写一级分类").max(20),
  cat2: z.string().trim().min(1, "请填写二级分类").max(20),
  raw: z.string().trim().min(1, "请填写完整名称").max(60),
  name: z.string().trim().max(60).default(""),
  level: z.coerce.number().int().min(0).max(99).nullable().optional(),
  quality: z.string().trim().max(10).default(""),
  iconUrl: iconSchema,
  source: z.string().trim().max(120).default(""),
  sort: z.coerce.number().int().default(0),
});

export async function GET(request: NextRequest) {
  try {
    await requirePermission("equipment");
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message || "无权限" }, { status: 403 });
  }
  try {
    const withIcons = request.nextUrl.searchParams.get("icons") !== "0";
    const items = await listGoods(withIcons);
    return NextResponse.json({ data: items });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "读取物品库失败" }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  let operator;
  try {
    operator = await requirePermission("equipment");
    await gateByPolicy(request, "equipment.write");
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message || "无权限，如需请联系铁铁" }, { status: 403 });
  }
  try {
    const parsed = goodsSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues?.[0]?.message || "参数不合法" }, { status: 400 });
    }
    const d = parsed.data;
    const img = await compressDataUri(d.iconUrl);
    const input: GoodsInput = {
      cat1: d.cat1,
      cat2: d.cat2,
      raw: d.raw,
      name: d.name,
      level: d.level ?? null,
      quality: d.quality,
      iconUrl: img.dataUri,
      source: d.source,
      sort: d.sort,
    };
    const item = await createGoods(input);
    await writeAuditLog({ admin: operator, action: "goods.create", detail: { id: item.id, raw: item.raw }, req: request }).catch(() => {});
    return NextResponse.json({ data: item, ...compressNoticeField(img) });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "新增物品失败" }, { status: 500 });
  }
}

export async function PUT(request: NextRequest) {
  let operator;
  try {
    operator = await requirePermission("equipment");
    await gateByPolicy(request, "equipment.write");
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message || "无权限，如需请联系铁铁" }, { status: 403 });
  }
  try {
    const body = await request.json();
    const id = Number(body?.id);
    if (!Number.isInteger(id) || id <= 0) {
      return NextResponse.json({ error: "缺少有效 id" }, { status: 400 });
    }
    const parsed = goodsSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues?.[0]?.message || "参数不合法" }, { status: 400 });
    }
    const d = parsed.data;
    const img = await compressDataUri(d.iconUrl);
    const input: GoodsInput = {
      cat1: d.cat1,
      cat2: d.cat2,
      raw: d.raw,
      name: d.name,
      level: d.level ?? null,
      quality: d.quality,
      iconUrl: img.dataUri,
      source: d.source,
      sort: d.sort,
    };
    const item = await updateGoods(id, input);
    await writeAuditLog({ admin: operator, action: "goods.update", detail: { id, raw: item.raw }, req: request }).catch(() => {});
    return NextResponse.json({ data: item, ...compressNoticeField(img) });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "更新物品失败" }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  let operator;
  try {
    operator = await requirePermission("equipment");
    await gateByPolicy(request, "equipment.write");
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message || "无权限，如需请联系铁铁" }, { status: 403 });
  }
  try {
    const id = Number(request.nextUrl.searchParams.get("id"));
    if (!Number.isInteger(id) || id <= 0) {
      return NextResponse.json({ error: "缺少有效 id" }, { status: 400 });
    }
    await deleteGoods(id);
    await writeAuditLog({ admin: operator, action: "goods.delete", detail: { id }, req: request }).catch(() => {});
    return NextResponse.json({ data: { ok: true } });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "删除物品失败" }, { status: 500 });
  }
}
