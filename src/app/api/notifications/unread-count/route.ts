import { NextResponse } from "next/server";
import { requireLogin } from "@/lib/auth/admin";
import { countUnreadNotifications } from "@/lib/data/notifications";

export const dynamic = "force-dynamic";

/** GET /api/notifications/unread-count - 本人未读通知数（铃铛轮询用，轻量） */
export async function GET() {
  let session;
  try {
    session = await requireLogin();
  } catch {
    return NextResponse.json({ error: "请先登录" }, { status: 401 });
  }

  try {
    const count = await countUnreadNotifications(session.id);
    return NextResponse.json({ data: { count } });
  } catch (err) {
    console.error("[notifications] unread count failed:", err);
    return NextResponse.json({ error: "读取失败" }, { status: 500 });
  }
}
