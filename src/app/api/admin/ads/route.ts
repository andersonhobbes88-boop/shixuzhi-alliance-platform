import { NextRequest, NextResponse } from "next/server";
import "server-only";
import { parse } from "node:url";
import { requirePermission, gateByPolicy } from "@/lib/auth/permissions";
import { createBanner, listAllBanners } from "@/lib/data/banners";
import { compressDataUri, compressNoticeField } from "@/lib/image/tinify";
import { z } from "zod";

const BannerSchema = z.object({
  title: z.string().trim().max(120).default(""),
  // 仅允许图片 data URI（png/jpg/webp/gif），且限制 ≤ ~1.4MB（前端 800KB 校验，服务端兜底）
  image_url: z
    .string()
    .min(1, "请上传广告图片")
    .max(1_400_000, "图片过大，请压缩到 800KB 以内")
    .regex(/^data:image\/(png|jpe?g|webp|gif);base64,/i, "仅支持 png/jpg/webp/gif 图片"),
  link_url: z
    .string()
    .trim()
    .max(1000)
    .refine((u) => u === "" || /^https?:\/\//i.test(u), "链接需以 http(s):// 开头")
    .default(""),
  positions: z.array(z.enum(["calculator", "cart", "float"])).min(1, "请至少选择一个广告位").default(["calculator"]),
  pages: z.string().trim().max(200).optional(),
  intervalMs: z.coerce.number().int().min(200).max(60000).optional(),
  sort_order: z.coerce.number().int().min(0).default(0),
  active: z.boolean().default(true),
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

export async function GET(req: Request) {
  try {
    await requirePermission("ads");
  } catch {
    return NextResponse.json({ error: "无权限，如需请联系铁铁" }, { status: 403 });
  }
  const { position } = parse(req.url ?? "", true).query;
  try {
    const banners = await listAllBanners(typeof position === "string" ? position : undefined);
    return NextResponse.json({ data: banners });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const denied = await ensureAdmin(req);
  if (denied) return denied;
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "请求体不合法" }, { status: 400 });
  }
  const parsed = BannerSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "参数不合法", detail: parsed.error.flatten() }, { status: 400 });
  try {
    const img = await compressDataUri(parsed.data.image_url);
    const banner = await createBanner({ ...parsed.data, image_url: img.dataUri });
    return NextResponse.json({ data: banner, ...compressNoticeField(img) });
  } catch (e) {
    return NextResponse.json({ error: `新建广告失败: ${(e as Error).message}` }, { status: 500 });
  }
}