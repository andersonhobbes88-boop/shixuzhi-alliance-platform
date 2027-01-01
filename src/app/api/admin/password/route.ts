import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin, verifyPassword } from "@/lib/auth/admin";
import { getRawMember, changeMemberPassword } from "@/lib/data/shop";
import { rejectCrossOriginRequest } from "@/lib/auth/request-security";

export const dynamic = "force-dynamic";

const passwordSchema = z
  .object({
    currentPassword: z.string().min(1).max(200),
    newPassword: z.string().min(6, "新密码至少 6 位").max(200),
  })
  .refine((v) => v.currentPassword !== v.newPassword, {
    message: "新密码不能与当前密码相同",
    path: ["newPassword"],
  });

// 管理员修改本人密码
export async function PUT(request: NextRequest) {
  const originError = rejectCrossOriginRequest(request);
  if (originError) return originError;
  let user;
  try {
    user = await requireAdmin();
  } catch {
    return NextResponse.json({ error: "未登录或无权限" }, { status: 401 });
  }
  try {
    const body = (await request.json()) as unknown;
    const parsed = passwordSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "参数不合法" }, { status: 400 });
    }
    const me = await getRawMember(user.id);
    if (!me || !verifyPassword(parsed.data.currentPassword, me.password_hash)) {
      return NextResponse.json({ error: "当前密码错误" }, { status: 400 });
    }
    await changeMemberPassword(user.id, parsed.data.newPassword, false);
    return NextResponse.json({ data: { ok: true } });
  } catch (err) {
    const message = err instanceof Error ? err.message : "修改失败";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
