import { NextResponse, type NextRequest } from "next/server";
import { requireSuperAdmin, writeAuditLog } from "@/lib/auth/permissions";
import { deleteMemberTransaction } from "@/lib/data/shop";

// 删除一条储值流水（核心管理员纠错），会同步回退余额与后续流水快照
export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const txId = Number(id);
  if (!Number.isInteger(txId) || txId <= 0) {
    return NextResponse.json({ error: "流水ID不合法" }, { status: 400 });
  }

  try {
    const admin = await requireSuperAdmin();
    const result = await deleteMemberTransaction(txId);
    await writeAuditLog({
      admin: { id: admin.id, name: admin.name },
      action: "tx.delete",
      targetType: "transaction",
      targetId: txId,
      detail: { memberId: result.memberId, memberName: result.memberName, removedAmount: result.removedAmount, newBalance: result.newBalance },
      req: _req,
    });
    return NextResponse.json({ data: { ok: true, ...result } });
  } catch (err) {
    const message = err instanceof Error ? err.message : "删除失败";
    const status = message.includes("登录") ? 401 : message.includes("仅") || message.includes("无权限") ? 403 : 400;
    return NextResponse.json({ error: message }, { status });
  }
}
