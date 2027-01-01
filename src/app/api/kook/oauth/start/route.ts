import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/admin";
import { createKookOAuthState, getKookConfig, KOOK_STATE_COOKIE } from "@/lib/alliance/kook";
import { checkRateLimit, getClientIp } from "@/lib/auth/rate-limit";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const rate = checkRateLimit(`kook-oauth-start:${getClientIp(request)}`, { windowMs: 10 * 60_000, max: 10, blockMs: 10 * 60_000 });
  if (!rate.allowed) return NextResponse.json({ error: "KOOK 绑定请求过于频繁，请稍后再试" }, { status: 429, headers: { "Retry-After": String(rate.retryAfterSec) } });
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "请先登录联盟平台" }, { status: 401 });
  const config = getKookConfig();
  if (!config.configured || !config.authorizeUrl) {
    return NextResponse.json({ error: "KOOK OAuth 尚未配置，请先设置 KOOK_CLIENT_ID、KOOK_CLIENT_SECRET、KOOK_REDIRECT_URI 和 KOOK_GUILD_ID" }, { status: 503 });
  }
  const state = createKookOAuthState(session.id);
  const response = NextResponse.redirect(config.authorizeUrl + `&state=${encodeURIComponent(state.token)}`);
  response.cookies.set(KOOK_STATE_COOKIE, state.token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: state.maxAge,
    path: "/",
  });
  response.headers.set("Cache-Control", "no-store");
  return response;
}
