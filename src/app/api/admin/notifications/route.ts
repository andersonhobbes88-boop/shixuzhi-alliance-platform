import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth/admin";
import {
  sendAdminNotification,
  listAdminNotifications,
  deleteAdminNotifications,
  NOTIFICATION_SEVERITIES,
} from "@/lib/data/notifications";

const sendSchema = z.object({
  scope: z.enum(["all", "member"]),
  memberId: z.number().int().positive().optional(),
  title: z.string().trim().min(1, "请填写标题").max(60, "标题过长"),
  content: z.string().trim().min(1, "请填写内容").max(1000, "内容过长"),
  severity: z.enum(["info", "important", "urgent"]).default("info"),
  link: z.string().trim().max(200).optional().default(""),
});

/**
 * 管理员发送站内通知：
 * - scope=all 全体广播（所有账号各一条）
 * - scope=member 私信指定会员
 * 发送人记录当前管理员（前端展示「来自 XXX」）。
 */
export async function POST(req: NextRequest) {
  let admin: Awaited<ReturnType<typeof requireAdmin>>;
  try {
    admin = await requireAdmin();
  } catch {
    return NextResponse.json({ error: "仅管理员可发送通知" }, { status: 401 });
  }
  const body = await req.json().catch(() => null);
  const parsed = sendSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "参数不合法" }, { status: 400 });
  }
  const { scope, memberId, title, content, severity, link } = parsed.data;
  if (scope === "member" && !memberId) {
    return NextResponse.json({ error: "请选择接收会员" }, { status: 400 });
  }
  if (!NOTIFICATION_SEVERITIES.includes(severity)) {
    return NextResponse.json({ error: "重要程度不合法" }, { status: 400 });
  }
  const sent = await sendAdminNotification({
    scope,
    memberId,
    title,
    content,
    link,
    severity,
    senderId: admin.id,
    senderName: admin.name,
  });
  if (sent === 0) {
    return NextResponse.json(
      { error: scope === "member" ? "未找到该会员，请重新选择" : "发送失败，请稍后再试" },
      { status: 400 }
    );
  }
  return NextResponse.json({ data: { sent } });
}

const READ_VALUES = new Set(["read", "unread"]);
const PAGE_SIZE_MAX = 100;

/** 管理员分页查看全部站内通知记录（可按标题关键词/类型/已读状态筛选） */
export async function GET(req: NextRequest) {
  let admin: Awaited<ReturnType<typeof requireAdmin>>;
  try {
    admin = await requireAdmin();
  } catch {
    return NextResponse.json({ error: "仅管理员可查看通知记录" }, { status: 401 });
  }
  void admin;
  const sp = req.nextUrl.searchParams;
  const page = Math.max(1, Number(sp.get("page")) || 1);
  const pageSize = Math.min(Math.max(1, Number(sp.get("pageSize")) || 50), PAGE_SIZE_MAX);
  const read = sp.get("read") ?? "";
  const { rows, total } = await listAdminNotifications({
    page,
    pageSize,
    keyword: sp.get("keyword") ?? undefined,
    type: sp.get("type") ?? undefined,
    read: READ_VALUES.has(read) ? (read as "read" | "unread") : undefined,
  });
  return NextResponse.json({ data: { rows, total, page, pageSize } });
}

const deleteSchema = z.object({
  ids: z.array(z.number().int().positive()).max(2000).optional(),
  all: z.boolean().optional(),
  keyword: z.string().trim().max(60).optional(),
  type: z.string().trim().max(20).optional(),
  read: z.enum(["read", "unread"]).optional(),
});

/** 管理员批量删除通知记录：ids 精确删除 / all+filter 按筛选条件删除（拒绝无条件全表删除） */
export async function DELETE(req: NextRequest) {
  let admin: Awaited<ReturnType<typeof requireAdmin>>;
  try {
    admin = await requireAdmin();
  } catch {
    return NextResponse.json({ error: "仅管理员可删除通知记录" }, { status: 401 });
  }
  void admin;
  const body = await req.json().catch(() => null);
  const parsed = deleteSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "参数不合法" }, { status: 400 });
  }
  const { ids, all, keyword, type, read } = parsed.data;
  try {
    let deleted = 0;
    if (ids?.length) {
      deleted = await deleteAdminNotifications({ ids });
    } else if (all) {
      deleted = await deleteAdminNotifications({ filter: { keyword, type, read } });
    } else {
      return NextResponse.json({ error: "请先勾选要删除的通知或设置筛选条件" }, { status: 400 });
    }
    return NextResponse.json({ data: { deleted } });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "删除失败，请稍后再试" },
      { status: 400 }
    );
  }
}
