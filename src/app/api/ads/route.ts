import { NextResponse } from "next/server";
import "server-only";
import { listActiveBanners } from "@/lib/data/banners";

export const dynamic = "force-dynamic";

/** 公开接口：获取启用的广告位（按形态位置 + 显示页面过滤） */
export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const position = searchParams.get("position") ?? undefined;
  const page = searchParams.get("page") ?? undefined;
  try {
    const banners = await listActiveBanners(position, page);
    return NextResponse.json({ data: banners });
  } catch (e) {
    console.error("[ads] failed:", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "读取广告失败" }, { status: 500 });
  }
}