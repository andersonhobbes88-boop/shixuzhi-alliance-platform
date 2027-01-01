import { NextRequest, NextResponse } from "next/server";
import { getDesignAsset } from "@/lib/data/design-assets";

export const dynamic = "force-dynamic";

/** 公开只读：按 id 返回设计素材图片（前台/文档统一引用 /api/design/assets/<id>） */
export async function GET(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const assetId = Number(id);
  if (!Number.isInteger(assetId) || assetId <= 0) {
    return NextResponse.json({ error: "素材 ID 不合法" }, { status: 400 });
  }
  try {
    const asset = await getDesignAsset(assetId);
    if (!asset || !asset.active) {
      return NextResponse.json({ error: "素材不存在" }, { status: 404 });
    }
    const base64 = asset.dataUri.replace(/^data:[^,]+;base64,/, "");
    const buffer = Buffer.from(base64, "base64");
    return new NextResponse(new Uint8Array(buffer), {
      headers: {
        "Content-Type": asset.mime,
        "Cache-Control": "public, max-age=300, stale-while-revalidate=3600",
        // SVG 直接打开时可执行内嵌脚本：sandbox 禁脚本 + 断外链，素材仅作图片使用
        "Content-Security-Policy": "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return NextResponse.json({ error: "读取素材失败" }, { status: 500 });
  }
}
