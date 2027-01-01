import { NextResponse } from "next/server";
import { getAllianceCatalogSummary, listAllianceEquipment, listAllianceMaterials, listAlliancePrices } from "@/lib/alliance/catalog";
import { checkRateLimit, getClientIp } from "@/lib/auth/rate-limit";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const rate = checkRateLimit(`alliance-catalog:${getClientIp(request)}`, { windowMs: 60_000, max: 120, blockMs: 60_000 });
  if (!rate.allowed) return NextResponse.json({ error: "目录查询过于频繁，请稍后再试" }, { status: 429, headers: { "Retry-After": String(rate.retryAfterSec) } });
  try {
    const url = new URL(request.url);
    const kind = url.searchParams.get("kind") ?? "summary";
    const q = url.searchParams.get("q") ?? undefined;
    const tier = url.searchParams.get("tier") ?? undefined;
    const category = url.searchParams.get("category") ?? undefined;
    const limit = Number(url.searchParams.get("limit") ?? "100");
    const includeIcons = url.searchParams.get("includeIcons") === "1";

    if (kind === "materials") {
      const rows = listAllianceMaterials({ q, tier, category, limit });
      return NextResponse.json({ data: includeIcons ? rows : rows.map(({ iconUrl: _iconUrl, ...row }) => row) });
    }
    if (kind === "equipment") {
      const rows = listAllianceEquipment({ q, category, limit });
      return NextResponse.json({ data: includeIcons ? rows : rows.map(({ imageUrl: _imageUrl, ...row }) => row) });
    }
    if (kind === "prices") {
      return NextResponse.json({ data: listAlliancePrices({ q, limit }) });
    }
    return NextResponse.json({ data: getAllianceCatalogSummary() });
  } catch (error) {
    console.error("[alliance/catalog] failed", error instanceof Error ? error.message : error);
    return NextResponse.json({ error: "联盟目录尚未完成导入" }, { status: 503 });
  }
}
