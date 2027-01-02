import { NextResponse } from "next/server";
import { getSupabase } from "@/storage/database/supabase-client";

export const dynamic = "force-dynamic";

type PlatformStats = {
  verifiedUsers: number | null;
  serviceOrders: number | null;
  pointsPool: number | null;
  available: boolean;
  source: "alliance_database" | "unavailable";
  reason?: string;
};

/**
 * 首页运营统计。只返回聚合值，不暴露订单、会员或积分流水明细。
 * 生产数据库未配置或迁移未完成时返回明确的 unavailable，而不是伪造运营数字。
 */
export async function GET() {
  try {
    const supabase = getSupabase();
    const [verified, orders, ledger] = await Promise.all([
      supabase.from("alliance_identity_verifications").select("member_id", { count: "exact", head: true }).eq("status", "verified"),
      supabase.from("alliance_service_orders").select("id", { count: "exact", head: true }).neq("status", "cancelled"),
      supabase.from("alliance_point_entries").select("points,direction").limit(100000),
    ]);
    const firstError = verified.error || orders.error || ledger.error;
    if (firstError) throw firstError;
    let pointsPool = 0;
    for (const row of ledger.data || []) {
      const points = Number((row as { points?: unknown }).points) || 0;
      pointsPool += (row as { direction?: string }).direction === "debit" ? -points : points;
    }
    const data: PlatformStats = {
      verifiedUsers: verified.count ?? 0,
      serviceOrders: orders.count ?? 0,
      pointsPool,
      available: true,
      source: "alliance_database",
    };
    const response = NextResponse.json({ data });
    response.headers.set("Cache-Control", "no-store");
    response.headers.set("X-Alliance-Stats-Source", "alliance_database");
    return response;
  } catch (error) {
    const reason = error instanceof Error ? error.message.slice(0, 180) : "联盟统计数据暂不可用";
    const data: PlatformStats = { verifiedUsers: null, serviceOrders: null, pointsPool: null, available: false, source: "unavailable", reason };
    const response = NextResponse.json({ data }, { status: 503 });
    response.headers.set("Cache-Control", "no-store");
    response.headers.set("X-Alliance-Stats-Source", "unavailable");
    return response;
  }
}
