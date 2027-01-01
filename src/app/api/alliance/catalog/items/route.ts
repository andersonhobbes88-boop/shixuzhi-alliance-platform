import { NextRequest, NextResponse } from "next/server";
import { listAllianceEquipment, listAllianceMaterials, listAlliancePrices } from "@/lib/alliance/catalog";
import { checkRateLimit, getClientIp } from "@/lib/auth/rate-limit";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const rate = checkRateLimit(`alliance-catalog-items:${getClientIp(request)}`, { windowMs: 60_000, max: 120, blockMs: 60_000 });
  if (!rate.allowed) return NextResponse.json({ error: "目录查询过于频繁，请稍后再试" }, { status: 429, headers: { "Retry-After": String(rate.retryAfterSec) } });
  const query = (request.nextUrl.searchParams.get("q") || "").trim().toLowerCase();
  try {
    const materials = listAllianceMaterials({ q: query, limit: 500 });
    const equipment = listAllianceEquipment({ q: query, limit: 500 });
    const prices = listAlliancePrices({ q: query, limit: 1000 });
    const priceMap = new Map(prices.map((price) => [`${price.itemSourceKey}|${price.tier || ""}`, price]));
    const materialItems = materials.map((row) => ({
      kind: "material" as const,
      id: row.sourceKey,
      name: row.displayName || row.rawName,
      category: `材料 · ${row.cat1 || row.cat2}`,
      price: priceMap.get(`${row.sourceKey}|${row.tier || ""}`)?.price ?? null,
      source: priceMap.get(`${row.sourceKey}|${row.tier || ""}`)?.sourceName ?? "万事屋材料价格库",
      updatedAt: priceMap.get(`${row.sourceKey}|${row.tier || ""}`)?.observedAt ?? row.sourceUpdatedAt,
      priceStatus: priceMap.get(`${row.sourceKey}|${row.tier || ""}`)?.price && Number(priceMap.get(`${row.sourceKey}|${row.tier || ""}`)?.price) > 0 ? "available" : "pending",
      priceHistorical: Boolean(priceMap.get(`${row.sourceKey}|${row.tier || ""}`)?.metadata?.historical),
    }));
    const equipmentItems = equipment.map((row) => ({
      kind: "equipment" as const,
      id: row.sourceKey,
      name: row.displayName || row.name,
      category: `装备 · ${row.category}`,
      price: null,
      source: "万事屋装备库",
      updatedAt: row.sourceUpdatedAt,
      imageUrl: row.imageUrl || "",
    }));
    const all = [...materialItems, ...equipmentItems];
    const filtered = query ? all.filter((item) => `${item.name} ${item.category}`.toLowerCase().includes(query)) : all;
    return NextResponse.json({ data: filtered.slice(0, 300), total: filtered.length, generatedAt: new Date().toISOString() });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "读取材料和装备库失败" }, { status: 503 });
  }
}
