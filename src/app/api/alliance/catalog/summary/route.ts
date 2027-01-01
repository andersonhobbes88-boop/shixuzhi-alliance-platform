import { NextResponse } from "next/server";
import { getAllianceCatalogSummary } from "@/lib/alliance/catalog";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const summary = getAllianceCatalogSummary();
    const sources = [
      { name: "materials", count: summary.summary.materialCount, connected: true, error: null },
      { name: "equipment", count: summary.summary.equipmentCount, connected: true, error: null },
      { name: "prices", count: summary.summary.priceCount, connected: summary.summary.priceCount > 0, error: summary.summary.priceCount > 0 ? null : "尚未配置原库价格只读凭据" },
      { name: "images", count: summary.summary.imageCount, connected: true, error: null },
      { name: "goods", count: summary.summary.materialCount, connected: true, error: null },
      { name: "artifacts", count: summary.summary.priceCount, connected: summary.summary.priceCount > 0, error: summary.summary.priceCount > 0 ? null : "尚未配置原库神器价格只读凭据" },
    ];
    return NextResponse.json({ data: { sources, connected: sources.every((source) => source.connected), generatedAt: summary.generatedAt, source: summary.source } });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "读取目录摘要失败" }, { status: 503 });
  }
}
