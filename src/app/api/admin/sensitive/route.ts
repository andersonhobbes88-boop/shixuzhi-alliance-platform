import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth/admin";
import { sanitizePassword as sanitizePasswordInput } from "@/lib/auth/sanitize";
import { requireSuperAdmin, writeAuditLog, getAdminSession } from "@/lib/auth/permissions";
import { getClientIp, resetRateLimit } from "@/lib/auth/rate-limit";
import { rejectCrossOriginRequest } from "@/lib/auth/request-security";
import {
  getSensitiveHash,
  setSensitivePassword,
  verifySensitivePassword,
  upgradeSensitiveHashIfLegacy,
  signSensitiveToken,
  sensitiveVerifyAllowed,
} from "@/lib/auth/sensitive";

export const dynamic = "force-dynamic";

// 敏感操作密码强度：8 位以上，至少含字母与数字，不得含空白
function strongPassword(p: string): boolean {
  return p.length >= 8 && p.length <= 64 && !/\s/.test(p) && /[A-Za-z]/.test(p) && /[0-9]/.test(p);
}

const verifySchema = z.object({
  // 敏感密码未配置（首次）时允许为空，由下方逻辑按是否已配置决定是否免密
  password: z.string().optional().default(""),
  // scope=admins 表示进入「管理员」核心板块：除密码外还要求登录账号为 id=1 的店主
  scope: z.enum(["action", "admins"]).optional().default("action"),
});

const setSchema = z.object({
  oldPassword: z.string().optional().default(""),
  newPassword: z.string().min(1, "新敏感操作密码不能为空"),
  confirmPassword: z.string().optional().default(""),
});

export async function GET() {
  try {
    await requireAdmin();
    const configured = Boolean(await getSensitiveHash());
    return NextResponse.json({ data: { configured } });
  } catch {
    return NextResponse.json({ error: "未登录或无权限" }, { status: 403 });
  }
}

/** 输入敏感操作密码 → 校验通过返回短期 token；失败按 IP 限流防爆破 */
export async function POST(request: NextRequest) {
  const originError = rejectCrossOriginRequest(request);
  if (originError) return originError;
  let adminSession: Awaited<ReturnType<typeof requireAdmin>>;
  try {
    adminSession = await requireAdmin();
  } catch {
    return NextResponse.json({ error: "未登录或无权限" }, { status: 403 });
  }
  const parsed = verifySchema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: "敏感操作密码不能为空" }, { status: 400 });
  }
  // 进入核心「管理员」板块：必须是 id=1 的店主 本人（未配置密码时也同样强制）
  if (parsed.data.scope === "admins") {
    const session = await getAdminSession();
    if (!session || session.id !== 1) {
      return NextResponse.json({ error: "校验未通过" }, { status: 403 });
    }
  }
  const password = sanitizePasswordInput(parsed.data.password);
  const hash = await getSensitiveHash();
  // 首次使用（敏感密码尚未配置）：直接免密签发短期 token，供核心管理员进入后自行设置密码
  if (!hash) {
    return NextResponse.json({ data: { token: signSensitiveToken(adminSession.id), expiresIn: 600, firstTime: true } });
  }
  // 已配置密码：走密码校验 + 限流防爆破
  const ip = getClientIp(request);
  const gate = sensitiveVerifyAllowed(ip);
  if (!gate.allowed) {
    return NextResponse.json(
      { error: `验证失败次数过多，请 ${gate.retryAfterSec} 秒后再试` },
      { status: 429, headers: { "Retry-After": String(gate.retryAfterSec) } },
    );
  }
  const { ok, legacy } = await verifySensitivePassword(password);
  if (!ok) return NextResponse.json({ error: "敏感操作密码不正确" }, { status: 401 });
  // 验证成功即清零失败计数，避免正常的多次敏感操作累计触发限流
  resetRateLimit(`sens-verify:ip:${ip}`);
  // 旧强度哈希校验通过后静默升级为高强度 scrypt
  if (legacy) await upgradeSensitiveHashIfLegacy(parsed.data.password);
  return NextResponse.json({ data: { token: signSensitiveToken(adminSession.id), expiresIn: 600 } });
}

/**
 * 修改敏感操作密码：
 * - 已配置时必须提供原敏感操作密码（且通过限流）；首次设置无需旧密码。
 * - 新密码必须满足强度要求，并与确认密码一致。
 * - 全程不回显任何密码字段。
 */
export async function PUT(request: NextRequest) {
  const originError = rejectCrossOriginRequest(request);
  if (originError) return originError;
  let superAdmin: Awaited<ReturnType<typeof requireSuperAdmin>>;
  try {
    superAdmin = await requireSuperAdmin();
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message || "仅核心管理员可修改敏感操作密码" }, { status: 403 });
  }
  const parsed = setSchema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: "参数不合法" }, { status: 400 });
  }
  const oldPassword = sanitizePasswordInput(parsed.data.oldPassword);
  const newPassword = sanitizePasswordInput(parsed.data.newPassword);
  const confirmPassword = sanitizePasswordInput(parsed.data.confirmPassword);

  if (!strongPassword(newPassword)) {
    return NextResponse.json(
      { error: "敏感操作密码需至少 8 位，且同时包含字母和数字，不能含空格" },
      { status: 400 },
    );
  }
  if (confirmPassword && confirmPassword !== newPassword) {
    return NextResponse.json({ error: "两次输入的新密码不一致" }, { status: 400 });
  }

  const hasConfigured = Boolean(await getSensitiveHash());
  if (hasConfigured) {
    const ip = getClientIp(request);
    const gate = sensitiveVerifyAllowed(ip);
    if (!gate.allowed) {
      return NextResponse.json(
        { error: `验证失败次数过多，请 ${gate.retryAfterSec} 秒后再试` },
        { status: 429, headers: { "Retry-After": String(gate.retryAfterSec) } },
      );
    }
    const { ok } = await verifySensitivePassword(oldPassword);
    if (!ok) return NextResponse.json({ error: "原敏感操作密码不正确" }, { status: 401 });
    // 新旧不得相同，避免无效轮换
    if (oldPassword === newPassword) {
      return NextResponse.json({ error: "新密码不能与原密码相同" }, { status: 400 });
    }
  }

  await setSensitivePassword(newPassword);
  await writeAuditLog({
    admin: superAdmin,
    action: "sensitive_password.change",
    targetType: "system",
    req: request,
  });
  return NextResponse.json({ data: { ok: true } });
}
