import { NextRequest, NextResponse } from "next/server";
import "server-only";
import { requirePermission, gateByPolicy } from "@/lib/auth/permissions";
import { deleteBanner, updateBanner } from "@/lib/data/banners";
import { compressDataUri, compressNoticeField } from "@/lib/image/tinify";
import { z } from "zod";

const BannerPatch = z.object({
  title: z.string().trim().max(120).optional(),
  image_url: z
    .string()
    .min(1)
    .max(1_400_000, "图片过大，请压缩到 800KB 以内")
    .regex(/^data:image\/(png|jpe?g|webp|gif);base64,/i, "仅支持 png/jpg/webp/gif 图片")
    .optional(),
  link_url: z
    .string()
    .trim()
    .max(1000)
    .refine((u) => u === "" || /^https?:\/\//i.test(u), "链接需以 http(s):// 开头")
    .optional(),
  positions: z.array(z.enum(["calculator", "cart", "float"])).min(1).optional(),
  pages: z.string().trim().max(200).optional(),
  intervalMs: z.coerce.number().int().min(200).max(60000).optional(),
  sort_order: z.coerce.number().int().min(0).optional(),
  active: z.boolean().optional(),
  endAt: z.string().datetime({ offset: true }).nullable().optional(),
});

async function ensureAdmin(req?: NextRequest): Promise<NextResponse | null> {
  try {
    await requirePermission("ads");
    if (req) await gateByPolicy(req, "banner.write");
    return null;
  } catch (e) {
    const status = /敏感|SENSITIVE/i.test((e as Error).message || "") ? 400 : 403;
    return NextResponse.json({ error: (e as Error).message || "无权限，如需请联系铁铁" }, { status });
  }
}

export async function PUT(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const denied = await ensureAdmin(req);
  if (denied) return denied;
  const { id } = await ctx.params;
  const bid = Number(id);
  if (!Number.isInteger(bid)) return NextResponse.json({ error: "参数不合法" }, { status: 400 });
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "请求体不合法" }, { status: 400 });
  }
  const parsed = BannerPatch.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "参数不合法", detail: parsed.error.flatten() }, { status: 400 });
  try {
    const img = parsed.data.image_url ? await compressDataUri(parsed.data.image_url) : null;
    const banner = await updateBanner(bid, img ? { ...parsed.data, image_url: img.dataUri } : parsed.data);
    return NextResponse.json({ data: banner, ...compressNoticeField(img) });
  } catch (e) {
    return NextResponse.json({ error: `修改广告失败: ${(e as Error).message}` }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const denied = await ensureAdmin(req);
  if (denied) return denied;
  const { id } = await ctx.params;
  const bid = Number(id);
  if (!Number.isInteger(bid)) return NextResponse.json({ error: "参数不合法" }, { status: 400 });
  try {
    await deleteBanner(bid);
    return NextResponse.json({ data: { ok: true } });
  } catch (e) {
    return NextResponse.json({ error: `删除广告失败: ${(e as Error).message}` }, { status: 500 });
  }
}