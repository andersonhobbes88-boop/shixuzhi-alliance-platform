import { NextResponse } from "next/server";
import { getAdminSession } from "@/lib/auth/permissions";
import { getAdminDashboard } from "@/lib/data/stats";

export const dynamic = "force-dynamic";

// 时间范围：month=当月（自然月）、d30/d90/d180/d360=近 N 天（含今天）、all=历史全部（默认）
const RANGE_LABELS: Record<string, string> = {
  month: "当月",
  d30: "近30天",
  d90: "近90天",
  d180: "近180天",
  d360: "近360天",
};

function resolveSince(range: string | null): string | undefined {
  if (!range || range === "all") return undefined;
  if (range === "month") {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), 1).toISOString();
  }
  const days = { d30: 30, d90: 90, d180: 180, d360: 360 }[range];
  if (!days) return undefined;
  const t0 = new Date();
  t0.setHours(0, 0, 0, 0);
  return new Date(t0.getTime() - (days - 1) * 86400000).toISOString();
}

// 管理员数据看板：销售/储值/会员/回收/打赏等聚合指标（仅超级管理员可查看）
export async function GET(request: Request) {
  const admin = await getAdminSession();
  if (!admin) {
    return NextResponse.json({ error: "无权限，如需请联系铁铁" }, { status: 401 });
  }
  if (!admin.isSuperAdmin) {
    return NextResponse.json({ error: "数据看板仅超级管理员可查看" }, { status: 403 });
  }
  try {
    const { searchParams } = new URL(request.url);
    const range = searchParams.get("range");
    const since = resolveSince(range);
    const data = await getAdminDashboard(since);
    return NextResponse.json({
      data: { ...data, range: range ?? "all", rangeLabel: RANGE_LABELS[range ?? "all"] ?? "历史全部" },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "读取看板失败";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
