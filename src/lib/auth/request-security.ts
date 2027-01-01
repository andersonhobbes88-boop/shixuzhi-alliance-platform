import { NextRequest, NextResponse } from "next/server";

/**
 * State-changing browser requests must come from the same origin. This is a
 * lightweight CSRF boundary that works with the existing HttpOnly session
 * cookie and does not require exposing a second long-lived token to the UI.
 * Requests without Origin are allowed for server-to-server jobs, while
 * Sec-Fetch-Site still rejects cross-site browser requests when available.
 */
export function rejectCrossOriginRequest(request: NextRequest): NextResponse | null {
  const fetchSite = request.headers.get("sec-fetch-site")?.toLowerCase();
  if (fetchSite && !["same-origin", "same-site", "none"].includes(fetchSite)) {
    return NextResponse.json({ error: "请求来源不受信任" }, { status: 403 });
  }
  const origin = request.headers.get("origin")?.trim();
  if (!origin) return null;
  try {
    const requestOrigin = new URL(request.url).origin;
    const allowed = new Set<string>([requestOrigin]);
    for (const value of [process.env.COZE_PROJECT_DOMAIN_DEFAULT, process.env.NEXT_PUBLIC_SITE_URL]) {
      if (!value) continue;
      try { allowed.add(new URL(value).origin); } catch { /* ignore malformed optional config */ }
    }
    if (!allowed.has(new URL(origin).origin)) {
      return NextResponse.json({ error: "请求来源不受信任" }, { status: 403 });
    }
  } catch {
    return NextResponse.json({ error: "请求来源无效" }, { status: 403 });
  }
  return null;
}

