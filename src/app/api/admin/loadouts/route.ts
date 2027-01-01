import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { listLoadoutsForAdmin, setLoadoutsPublic, setLoadoutPinned } from "@/lib/data/loadouts";
import { requireAnyPermission, requirePermission, writeAuditLog, PermissionError } from "@/lib/auth/permissions";
import { AdminAuthError } from "@/lib/auth/admin";

function errorStatus(err: unknown): number {
  if (err instanceof AdminAuthError) return 401;
  if (err instanceof PermissionError) return err.status;
  return 500;
}

export const dynamic = "force-dynamic";

/**
 * 后台「共享攻略」版块：
 * - GET  列表（需 loadoutManage 或 loadoutPin）
 * - PATCH 批量下架/恢复共享（loadoutManage）；批量精选/取消精选（loadoutPin）
 */

const patchSchema = z.object({
  ids: z.array(z.number().int().positive()).min(1, "请至少选择一条方案").max(200),
  action: z.enum(["unpublish", "publish", "pin", "unpin"]),
});

export async function GET() {
  try {
    await requireAnyPermission(["loadoutManage", "loadoutPin"]);
    const rows = await listLoadoutsForAdmin();
    return NextResponse.json({ data: rows });
  } catch (err) {
    if (err instanceof AdminAuthError) return NextResponse.json({ error: err.message }, { status: 401 });
    if (err instanceof PermissionError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error("[admin/loadouts GET]", err);
    return NextResponse.json({ error: err instanceof Error ? err.message : "读取失败" }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest) {
  const body = await request.json().catch(() => null);
  const parsed = patchSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "参数不合法" }, { status: 400 });
  }
  const { ids, action } = parsed.data;
  try {
    if (action === "unpublish" || action === "publish") {
      const operator = await requirePermission("loadoutManage");
      const affected = await setLoadoutsPublic(ids, action === "publish");
      await writeAuditLog({
        admin: { id: operator.id, name: operator.name },
        action: action === "publish" ? "loadout.admin_share" : "loadout.admin_unshare",
        detail: { count: affected, ids: ids.slice(0, 50) },
      });
      return NextResponse.json({ data: { affected } });
    }
    const operator = await requirePermission("loadoutPin");
    const pinned = action === "pin";
    let affected = 0;
    for (const id of ids) {
      await setLoadoutPinned(id, pinned);
      affected += 1;
    }
    await writeAuditLog({
      admin: { id: operator.id, name: operator.name },
      action: "loadout.pin_bulk",
      detail: { count: affected, pinned, ids: ids.slice(0, 50) },
    });
    return NextResponse.json({ data: { affected } });
  } catch (err) {
    if (err instanceof AdminAuthError) return NextResponse.json({ error: err.message }, { status: 401 });
    if (err instanceof PermissionError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error("[admin/loadouts PATCH]", err);
    return NextResponse.json({ error: err instanceof Error ? err.message : "操作失败" }, { status: 500 });
  }
}
