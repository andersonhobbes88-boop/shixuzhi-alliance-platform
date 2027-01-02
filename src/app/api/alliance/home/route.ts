import { NextResponse } from "next/server";
import { getAllianceCatalog, listAllianceMaterials, listAlliancePrices } from "@/lib/alliance/catalog";
import { allianceBuildInfo } from "@/lib/build-info";

export const dynamic = "force-dynamic";

/** 首页只展示目录快照中的可核验价格样本，不把样本伪装成平台销量。 */
export async function GET() {
  try {
    const catalog = getAllianceCatalog();
    const prices = listAlliancePrices({ limit: 2000 })
      .filter((item) => item.itemType === "material" && Number(item.price) > 0)
      .sort((a, b) => Number(b.price) - Number(a.price));
    const materialByKey = new Map(listAllianceMaterials({ limit: 500 }).map((item) => [item.sourceKey, item]));
    const rows = prices.slice(0, 5).map((item) => {
      const material = materialByKey.get(item.itemSourceKey);
      return {
        name: `${item.tier ? `T${item.tier.replace(".0", "")}` : ""} ${item.itemName}`.trim(),
        category: `材料 · ${material?.cat1 || material?.cat2 || "目录"}`,
        sell: Math.round(Number(item.price)),
        buy: null,
        age: item.observedAt || item.sourceUpdatedAt || catalog.generatedAt,
        historical: Boolean(item.metadata?.historical),
      };
    });
    const response = NextResponse.json({
      data: {
        rows,
        counts: {
          materials: catalog.summary.materialCount,
          equipment: catalog.summary.equipmentCount,
          prices: catalog.summary.priceCount,
        },
        generatedAt: catalog.generatedAt,
        sourceMode: catalog.source.mode,
        sourceName: "原万事屋联盟目录快照",
        build: allianceBuildInfo,
      },
    });
    response.headers.set("Cache-Control", "no-store");
    response.headers.set("X-Alliance-Build-Commit", allianceBuildInfo.commit);
    response.headers.set("X-Alliance-Data-Source", catalog.source.mode);
    return response;
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "读取联盟首页数据失败" }, { status: 503 });
  }
}
