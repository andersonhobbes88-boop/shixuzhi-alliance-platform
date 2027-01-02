import { NextRequest, NextResponse } from "next/server";
import { checkRateLimit, getClientIp } from "@/lib/auth/rate-limit";
import { issueCaptchaToken } from "@/lib/auth/captcha";
import { rejectCrossOriginRequest } from "@/lib/auth/request-security";

export const dynamic = "force-dynamic";

const noStoreHeaders = {
  "Cache-Control": "no-store, no-cache, max-age=0, must-revalidate",
  Pragma: "no-cache",
};

/**
 * GET /api/auth/captcha
 * 滑动验证通过后由前端调用，签发一次性注册验证 token。
 * 按 IP 限流：10 分钟 30 次，防止脚本批量取 token。
 */
export async function GET(request: NextRequest) {
  const originError = rejectCrossOriginRequest(request);
  if (originError) return originError;
  const ip = getClientIp(request);
  const limit = checkRateLimit(`captcha:ip:${ip}`, {
    windowMs: 10 * 60_000,
    max: 30,
  });
  if (!limit.allowed) {
    return NextResponse.json(
      { error: `验证请求过于频繁，请 ${limit.retryAfterSec} 秒后再试` },
      { status: 429, headers: { ...noStoreHeaders, "Retry-After": String(limit.retryAfterSec) } },
    );
  }
  try {
    return NextResponse.json({ data: { token: issueCaptchaToken({ ip }) } }, { headers: noStoreHeaders });
  } catch (error) {
    // A missing production secret is a deployment/configuration error. Return
    // a clear status instead of an opaque 500 so the form can explain it.
    console.error("captcha secret is not configured", error);
    return NextResponse.json(
      { error: "安全验证服务尚未配置，请联系平台管理员" },
      { status: 503, headers: noStoreHeaders },
    );
  }
}
