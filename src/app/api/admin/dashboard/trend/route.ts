import { NextResponse } from "next/server";
import { getAdminSession } from "@/lib/auth/permissions";
import { getDashboardTrend } from "@/lib/data/stats";

export const dynamic = "force-dynamic";

// 经营趋势（销售/回收/储值/打赏任选数据维度 + 自定义时长天数）
export async function GET(request: Request) {
  const admin = await getAdminSession();
  if (!admin) return NextResponse.json({ error: "无权限，如需请联系铁铁" }, { status: 401 });
  if (!admin.isSuperAdmin) {
    return NextResponse.json({ error: "数据看板仅超级管理员可查看" }, { status: 403 });
  }
  try {
    const { searchParams } = new URL(request.url);
    const dim = (searchParams.get("dim") as "sales" | "recycle" | "recharge" | "tips") ?? "sales";
    const days = Math.min(366, Math.max(7, Number(searchParams.get("days")) || 30));
    const { trend, labels } = await getDashboardTrend(dim, days);
    return NextResponse.json({ data: { dim, days, trend, labels } });
  } catch (err) {
    const message = err instanceof Error ? err.message : "读取趋势失败";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}