import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getSession } from "@/lib/auth/admin";
import { completeKookOAuth, KOOK_STATE_COOKIE, verifyKookOAuthState } from "@/lib/alliance/kook";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code")?.trim() || "";
  const returnedState = url.searchParams.get("state")?.trim() || "";
  const cookieState = (await cookies()).get(KOOK_STATE_COOKIE)?.value || "";
  // state 必须同时来自 KOOK 回调和本机 HttpOnly cookie，避免登录 CSRF 或把他人的授权码绑定到当前账号。
  const stateMatchesCookie = Boolean(returnedState && cookieState && returnedState === cookieState);
  const state = stateMatchesCookie ? verifyKookOAuthState(returnedState) : null;
  const session = await getSession();
  const target = new URL("/profile", url.origin);
  if (!session || !code || !state || state.memberId !== session.id) {
    target.searchParams.set("kook", "failed");
    target.searchParams.set("reason", "授权状态无效或已过期");
    return NextResponse.redirect(target);
  }
  try {
    const result = await completeKookOAuth(code, session.id, returnedState || cookieState);
    target.searchParams.set("kook", result.joinedGuild ? "connected" : "bound_not_joined");
  } catch (error) {
    target.searchParams.set("kook", "failed");
    target.searchParams.set("reason", error instanceof Error ? error.message : "KOOK 绑定失败");
  }
  const response = NextResponse.redirect(target);
  response.cookies.delete(KOOK_STATE_COOKIE);
  response.headers.set("Cache-Control", "no-store");
  return response;
}
