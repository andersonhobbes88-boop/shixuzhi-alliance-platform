import { NextResponse } from "next/server";
import "server-only";
import { requirePermission } from "@/lib/auth/permissions";
import { AD_DESIGN_GUIDE_CONTENT, AD_DESIGN_GUIDE_FILENAME } from "@/lib/content/ad-design-guide";

/**
 * 下载「广告位设计规范与 AI 生图提示词」文档（仅管理员）。
 * 供其他设计者查看 / 或作为 AI 生图提示词分发。
 * 内容内嵌于源码（lib/content/ad-design-guide.ts），不依赖 assets，生产产物包稳定可用。
 */
export async function GET() {
  try {
    await requirePermission("ads");
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message || "无权限，如需请联系铁铁" }, { status: 403 });
  }

  // RFC 5987：下载文件名含中文时，Content-Disposition 的 filename* 需 URL 编码（ASCII 安全）。
  // 直接写中文字符进 header 会在 Next/Undici 抛 "Cannot convert argument to a ByteString"
  // （字符 > 255），导致 500 → 前端「下载失败」。必须用 UTF-8 百分号编码。
  const encodedName = encodeURIComponent(AD_DESIGN_GUIDE_FILENAME);
  return new NextResponse(AD_DESIGN_GUIDE_CONTENT, {
    headers: {
      "Content-Type": "text/markdown; charset=utf-8",
      "Content-Disposition": `attachment; filename="design-guide.md"; filename*=UTF-8''${encodedName}`,
    },
  });
}