import "server-only";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { ADMIN_PERMISSIONS, requireAnyPermission, gateByPolicy, writeAuditLog, type AdminSession } from "@/lib/auth/permissions";
import { getRecycleRates, saveRecycleRates } from "@/lib/data/pricing";

const VIEW_PERMS = [ADMIN_PERMISSIONS.price, ADMIN_PERMISSIONS.priceView, ADMIN_PERMISSIONS.priceEdit, ADMIN_PERMISSIONS.priceMarkupEdit];
const EDIT_PERMS = [ADMIN_PERMISSIONS.price, ADMIN_PERMISSIONS.priceEdit];

// GET 当前回收比例（仅管理员，价格查看权限）：rawRate 原材料比例 / semiRate 半成品比例
export async function GET() {
  let admin: AdminSession;
  try {
    admin = await requireAnyPermission(VIEW_PERMS);
  } catch {
    return NextResponse.json({ error: "无权限，如需请联系铁铁" }, { status: 403 });
  }
  void admin;
  const rates = await getRecycleRates();
  return NextResponse.json({ data: rates });
}

// PUT 保存回收比例（价格修改权限，price.write 门禁 + recycle.rate 强制敏感操作密码）
export async function PUT(request: NextRequest) {
  let admin: AdminSession;
  try {
    admin = await requireAnyPermission(EDIT_PERMS);
    await gateByPolicy(request, "recycle.rate");
  } catch {
    return NextResponse.json({ error: "无权限或敏感验证未通过，如需请联系铁铁" }, { status: 403 });
  }
  const parsed = z
    .object({
      rawRate: z.number().min(0.01).max(2),
      semiRate: z.number().min(0.01).max(2),
    })
    .safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: "回收比例需在 1%~200% 之间，请检查后重试" },
      { status: 400 },
    );
  }
  await saveRecycleRates(parsed.data);
  await writeAuditLog({
    admin: { id: admin.id, name: admin.name },
    action: "recycle.rate",
    detail: { rawRate: parsed.data.rawRate, semiRate: parsed.data.semiRate },
    req: request,
  });
  return NextResponse.json({ data: parsed.data });
}
