import "server-only";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requirePermission, gateByPolicy } from "@/lib/auth/permissions";
import { getRecycleScope, saveRecycleScope } from "@/lib/data/pricing";

// GET 收购范围开关（仅管理员）：acceptRaw 收购原材料 / acceptSemi 收购半成品
export async function GET() {
  try {
    await requirePermission("price");
  } catch {
    return NextResponse.json({ error: "无权限，如需请联系铁铁" }, { status: 403 });
  }
  const scope = await getRecycleScope();
  return NextResponse.json({ data: scope });
}

// PUT 保存收购范围开关（仅管理员，price.write 门禁）
export async function PUT(request: NextRequest) {
  try {
    await requirePermission("price");
    await gateByPolicy(request, "price.write");
  } catch {
    return NextResponse.json({ error: "无权限或需要敏感验证，如需请联系铁铁" }, { status: 403 });
  }
  const parsed = z
    .object({ acceptRaw: z.boolean(), acceptSemi: z.boolean() })
    .refine((v) => v.acceptRaw || v.acceptSemi, { message: "至少勾选一个收购品类" })
    .safeParse(await request.json());
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || "参数不合法" }, { status: 400 });
  }
  await saveRecycleScope(parsed.data);
  return NextResponse.json({ data: parsed.data });
}
