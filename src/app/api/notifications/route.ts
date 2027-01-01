import { NextResponse } from "next/server";
import { z } from "zod";
import { requireLogin } from "@/lib/auth/admin";
import {
  deleteNotifications,
  listNotifications,
  markNotificationsRead,
  shapeNotification,
  type NotificationType,
} from "@/lib/data/notifications";

export const dynamic = "force-dynamic";

const NOTIFICATION_TYPES: NotificationType[] = [
  "ticket",
  "recycle",
  "balance",
  "level",
  "account",
  "system",
];

const readSchema = z
  .object({
    id: z.number().int().positive().optional(),
    all: z.boolean().optional(),
  })
  .refine((v) => v.all === true || typeof v.id === "number", {
    message: "缺少已读目标",
  });

const actionSchema = z.object({
  action: z.enum(["read", "delete"]),
  id: z.number().int().positive().optional(),
  ids: z.array(z.number().int().positive()).max(500).optional(),
  all: z.boolean().optional(),
});

/** GET /api/notifications?limit=20&unreadOnly=1&type=ticket - 本人通知列表 */
export async function GET(request: Request) {
  let session;
  try {
    session = await requireLogin();
  } catch {
    return NextResponse.json({ error: "请先登录" }, { status: 401 });
  }

  const url = new URL(request.url);
  const limitRaw = Number(url.searchParams.get("limit") ?? 20);
  const limit = Number.isFinite(limitRaw)
    ? Math.min(Math.max(Math.trunc(limitRaw), 1), 50)
    : 20;
  const unreadOnly = url.searchParams.get("unreadOnly") === "1";
  const typeParam = url.searchParams.get("type");
  const type =
    typeParam && NOTIFICATION_TYPES.includes(typeParam as NotificationType)
      ? (typeParam as NotificationType)
      : undefined;

  try {
    const rows = await listNotifications(session.id, {
      limit,
      unreadOnly,
      type,
    });
    const items = rows.map((n) => {
      const s = shapeNotification(n);
      return {
        id: s.id,
        type: s.type,
        title: s.title,
        content: s.content,
        link: s.link,
        isRead: s.isRead,
        createdAt: s.createdAt,
        severity: s.severity,
        senderName: s.senderName,
      };
    });
    return NextResponse.json({
      data: {
        items,
        unread: items.filter((n) => !n.isRead).length,
      },
    });
  } catch (err) {
    console.error("[notifications] list failed:", err);
    return NextResponse.json({ error: "通知读取失败" }, { status: 500 });
  }
}

/** POST /api/notifications { id } 或 { all: true } - 标记已读 */
export async function POST(request: Request) {
  let session;
  try {
    session = await requireLogin();
  } catch {
    return NextResponse.json({ error: "请先登录" }, { status: 401 });
  }

  const body = await request.json().catch(() => null);
  const parsed = actionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "参数不合法" }, { status: 400 });
  }
  const { action, id, ids, all } = parsed.data;

  if (action === "delete") {
    const targetIds = ids ?? (typeof id === "number" ? [id] : []);
    if (targetIds.length === 0) {
      return NextResponse.json({ error: "缺少删除目标" }, { status: 400 });
    }
    try {
      const deleted = await deleteNotifications(session.id, targetIds);
      return NextResponse.json({ data: { deleted } });
    } catch (err) {
      console.error("[notifications] delete failed:", err);
      return NextResponse.json({ error: "删除失败" }, { status: 500 });
    }
  }

  if (!all && typeof id !== "number" && !(ids && ids.length > 0)) {
    return NextResponse.json({ error: "参数不合法" }, { status: 400 });
  }

  try {
    const updated = await markNotificationsRead(session.id, {
      id,
      ids,
      all: all === true,
    });
    return NextResponse.json({ data: { updated } });
  } catch (err) {
    console.error("[notifications] mark read failed:", err);
    return NextResponse.json({ error: "操作失败" }, { status: 500 });
  }
}
