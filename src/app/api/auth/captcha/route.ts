import { NextRequest, NextResponse } from "next/server";
import { checkRateLimit, getClientIp } from "@/lib/auth/rate-limit";
import { issueCaptchaToken } from "@/lib/auth/captcha";

export const dynamic = "force-dynamic";

/**
 * GET /api/auth/captcha
 * 滑动验证通过后由前端调用，签发一次性注册验证 token。
 * 按 IP 限流：10 分钟 30 次，防止脚本批量取 token。
 */
export async function GET(request: NextRequest) {
  const ip = getClientIp(request);
  const limit = checkRateLimit(`captcha:ip:${ip}`, {
    windowMs: 10 * 60_000,
    max: 30,
  });
  if (!limit.allowed) {
    return NextResponse.json(
      { error: `验证请求过于频繁，请 ${limit.retryAfterSec} 秒后再试` },
      { status: 429 },
    );
  }
  return NextResponse.json({ data: { token: issueCaptchaToken() } });
}
