import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { authenticate, setSessionCookie } from "@/lib/auth/admin";
import { checkRateLimit, getClientIp, resetRateLimit } from "@/lib/auth/rate-limit";
import { rejectCrossOriginRequest } from "@/lib/auth/request-security";

export const dynamic = "force-dynamic";

// 兼容旧后台登录：用户名 + 密码（仅管理员角色可登录后台）
const loginSchema = z.object({
  loginName: z.string().trim().min(1, "请输入用户名").max(64),
  password: z.string().min(1, "请输入密码").max(200),
});

export async function POST(request: NextRequest) {
  const originError = rejectCrossOriginRequest(request);
  if (originError) return originError;
  try {
    const body = (await request.json()) as unknown;
    const parsed = loginSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "参数不合法" }, { status: 400 });
    }
    const ip = getClientIp(request);
    const ipLimit = checkRateLimit(`admin-login:ip:${ip}`, { windowMs: 60_000, max: 10, blockMs: 60_000 });
    const acctKey = parsed.data.loginName.toLowerCase();
    const accountLimit = checkRateLimit(`admin-login:acct:${acctKey}`, { windowMs: 60_000, max: 5, blockMs: 120_000 });
    if (!ipLimit.allowed || !accountLimit.allowed) {
      const retryAfter = Math.max(ipLimit.retryAfterSec, accountLimit.retryAfterSec);
      return NextResponse.json(
        { error: `尝试过于频繁，请 ${retryAfter} 秒后再试` },
        { status: 429, headers: { "Retry-After": String(retryAfter) } },
      );
    }
    const member = await authenticate(parsed.data.loginName, parsed.data.password);
    if (!member) return NextResponse.json({ error: "用户名或密码错误" }, { status: 401 });
    if (member.role !== "admin") return NextResponse.json({ error: "该账号没有后台权限" }, { status: 403 });
    await setSessionCookie(member.id);
    resetRateLimit(`admin-login:ip:${ip}`);
    resetRateLimit(`admin-login:acct:${acctKey}`);
    return NextResponse.json({ data: { ok: true, name: member.name, mustChangePassword: member.must_change_password } });
  } catch (err) {
    const message = err instanceof Error ? err.message : "登录失败";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
