import "server-only";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requirePermission, gateByPolicy } from "@/lib/auth/permissions";
import { listMaterialImages, upsertMaterialImage, type MaterialImageKind } from "@/lib/data/materials";
import { compressDataUri, compressNoticeField } from "@/lib/image/tinify";

const KINDS = ["raw", "semi"] as const;

const schema = z.object({
  material: z.string().trim().min(1).max(20),
  tier: z.string().trim().min(1).max(12),
  // 库别：raw 原材料库（默认）/ semi 半成品库
  kind: z.enum(KINDS).optional().default("raw"),
  // AI 识别补全可能携带大体积高清图：不限制大小，仅做 MIME/长度安全兜底
  imageUrl: z.string().max(20_000_000),
});

// GET 材料参考截图列表（仅管理员；?kind=semi 只取半成品库）
export async function GET(request: NextRequest) {
  try {
    await requirePermission("price");
  } catch {
    return NextResponse.json({ error: "无权限，如需请联系铁铁" }, { status: 403 });
  }
  const kind = request.nextUrl.searchParams.get("kind");
  const list = await listMaterialImages(kind === "semi" ? "semi" : kind === "raw" ? "raw" : undefined);
  return NextResponse.json({ data: list });
}

// POST 上传/更新某材料某档位的参考截图（data URI，仅管理员可改）
export async function POST(request: NextRequest) {
  try {
    await requirePermission("price");
    await gateByPolicy(request, "material.image");
  } catch {
    return NextResponse.json({ error: "无权限或需要敏感验证，如需请联系铁铁" }, { status: 403 });
  }
  const parsed = schema.safeParse(await request.json());
  if (!parsed.success) return NextResponse.json({ error: "参数不合法" }, { status: 400 });
  const img = await compressDataUri(parsed.data.imageUrl);
  await upsertMaterialImage(
    parsed.data.material,
    parsed.data.tier,
    img.dataUri,
    parsed.data.kind as MaterialImageKind,
  );
  return NextResponse.json({ data: { ok: true }, ...compressNoticeField(img) });
}