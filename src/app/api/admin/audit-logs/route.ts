import { NextRequest, NextResponse } from "next/server";
import { requireSuperAdmin, listAuditLogs } from "@/lib/auth/permissions";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    await requireSuperAdmin();
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message || "无权限" }, { status: 403 });
  }
  const sp = req.nextUrl.searchParams;
  const limit = Number(sp.get("limit") ?? "50");
  const offset = Number(sp.get("offset") ?? "0");
  const adminIdRaw = sp.get("adminId");
  const action = sp.get("action") ?? undefined;
  const adminId = adminIdRaw && adminIdRaw !== "all" ? Number(adminIdRaw) : undefined;
  try {
    const logs = await listAuditLogs({
      limit: Number.isFinite(limit) ? limit : 50,
      offset: Number.isFinite(offset) ? offset : 0,
      adminId: Number.isFinite(adminId) ? adminId : undefined,
      action: action || undefined,
    });
    return NextResponse.json({ data: logs });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}
