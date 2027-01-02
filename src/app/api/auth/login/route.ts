import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { authenticate, setSessionCookie } from "@/lib/auth/admin";
import { checkRateLimit, getClientIp, resetRateLimit } from "@/lib/auth/rate-limit";
import { rejectCrossOriginRequest } from "@/lib/auth/request-security";
import { readAuthJsonBody } from "@/lib/auth/request-body";

export const dynamic = "force-dynamic";

const loginSchema = z.object({
  loginName: z
    .string()
    .trim()
    .min(1, "请输入用户名或会员名")
    .regex(/^[0-9A-Za-z\u4e00-\u9fa5]+$/, "登录账号不可包含符号或空格"),
  password: z.string().min(1, "请输入密码").max(64, "密码过长").refine((p) => !/\s/.test(p), "密码不能包含空格"),
  // 入口角色范围：admin 入口仅管理员，member 入口仅会员/散客注册账号
  scope: z.enum(["admin", "member"]).optional(),
});

export async function POST(request: NextRequest) {
  const originError = rejectCrossOriginRequest(request);
  if (originError) return originError;
  try {
    // 登录限流：同一 IP 每分钟 10 次，同一账号每分钟 5 次，防止暴力破解
    const ip = getClientIp(request);
    const ipLimit = checkRateLimit(`login:ip:${ip}`, { windowMs: 60_000, max: 10, blockMs: 60_000 });
    if (!ipLimit.allowed) {
      return NextResponse.json(
        { error: `尝试过于频繁，请 ${ipLimit.retryAfterSec} 秒后再试` },
        { status: 429, headers: { "Retry-After": String(ipLimit.retryAfterSec) } },
      );
    }

    const body = await readAuthJsonBody(request);
    if (!body.ok) {
      return NextResponse.json(
        { error: body.status === 413 ? "请求体过大" : "请求参数不是有效 JSON" },
        { status: body.status },
      );
    }
    const parsed = loginSchema.safeParse(body.body);
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "参数不合法" }, { status: 400 });
    }

    const acctLimit = checkRateLimit(`login:acct:${parsed.data.loginName.toLowerCase()}`, {
      windowMs: 60_000,
      max: 5,
      blockMs: 120_000,
    });
    if (!acctLimit.allowed) {
      return NextResponse.json(
        { error: `该账号尝试过于频繁，请 ${acctLimit.retryAfterSec} 秒后再试` },
        { status: 429, headers: { "Retry-After": String(acctLimit.retryAfterSec) } },
      );
    }

    const member = await authenticate(parsed.data.loginName, parsed.data.password);
    if (!member) return NextResponse.json({ error: "账号或密码错误" }, { status: 401 });

    // 管理员入口仅允许管理员；会员入口对所有已注册账号开放（管理员也可从此登录，进入管理员后台）
    if (parsed.data.scope === "admin" && member.role !== "admin") {
      return NextResponse.json({ error: "该入口仅限管理员登录" }, { status: 403 });
    }

    await setSessionCookie(member.id);
    // 登录成功即清零失败计数，避免正常的多次登录累计触发限流
    resetRateLimit(`login:ip:${ip}`);
    resetRateLimit(`login:acct:${parsed.data.loginName.toLowerCase()}`);
    return NextResponse.json({
      data: {
        ok: true,
        role: member.role,
        name: member.name,
        mustChangePassword: member.must_change_password,
      },
    });
  } catch (err) {
    // 原始错误仅留服务端日志：登录入口对未认证者开放，不回传内部细节
    console.error("[login] failed:", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "登录失败，请稍后再试" }, { status: 500 });
  }
}
