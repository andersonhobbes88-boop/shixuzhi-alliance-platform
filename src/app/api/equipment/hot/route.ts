import { NextResponse } from "next/server";
import { getHotEquipment } from "@/lib/data/stats";
import { listAllianceEquipment } from "@/lib/alliance/catalog";

export const dynamic = "force-dynamic";

/** 热销装备 Top10（配装背包装备快速推荐用，仅返回 id/名称/销量，不暴露成本售价） */
export async function GET() {
  try {
    const items = await getHotEquipment(10);
    if (items.length > 0) {
      return NextResponse.json({
        data: items,
        source: "platform_sales",
        note: "按平台已完成订单明细聚合。",
      });
    }

    // 平台尚无真实销量时，仍给配装编辑器可用的装备入口，但明确标记为目录候选，
    // 不能把目录排序误写成平台热销或销售数据。
    const fallback = listAllianceEquipment({ limit: 10 }).map((item) => ({
      equipmentId: item.sourceId ?? Number(item.sourceKey.replace("equipment:", "")),
      name: item.displayName || item.name,
      quantity: 0,
    }));
    return NextResponse.json({
      data: fallback,
      source: "catalog_fallback",
      note: "暂无平台销量，以下为联盟装备目录候选。",
    });
  } catch (err) {
    console.error("[equipment/hot] failed:", err instanceof Error ? err.message : err);
    try {
      const fallback = listAllianceEquipment({ limit: 10 }).map((item) => ({
        equipmentId: item.sourceId ?? Number(item.sourceKey.replace("equipment:", "")),
        name: item.displayName || item.name,
        quantity: 0,
      }));
      return NextResponse.json({
        data: fallback,
        source: "catalog_fallback",
        note: "平台销量暂不可用，以下为联盟装备目录候选。",
      });
    } catch {
      return NextResponse.json({ error: "读取装备目录失败" }, { status: 500 });
    }
  }
}
