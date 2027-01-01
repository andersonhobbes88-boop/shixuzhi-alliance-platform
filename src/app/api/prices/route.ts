import { NextResponse } from "next/server";
import {
  getMarkupSettings,
  listArtifactPrices,
  listMaterialPrices,
} from "@/lib/data/pricing";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const [materials, artifacts, markups] = await Promise.all([
      listMaterialPrices(),
      listArtifactPrices(),
      getMarkupSettings(),
    ]);
    return NextResponse.json({ data: { materials, artifacts, markups } });
  } catch (err) {
    console.error("[prices] failed:", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "读取价格失败" }, { status: 500 });
  }
}
