import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireLogin } from "@/lib/auth/admin";
import { getMemberNotification } from "@/lib/data/notifications";
import {
  addTicketReply,
  createTicket,
  getTicketBySourceNotification,
  ticketNo,
} from "@/lib/data/tickets";
import { createNotification, listSuperAdminIds } from "@/lib/data/notifications";
import { pushNewTicketNotify, pushTicketReplyNotify } from "@/lib/data/notify";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  content: z.string().trim().min(1, "回复内容不能为空").max(1000, "回复内容过长"),
});

/**
 * POST /api/notifications/[id]/reply - 用户就某条通知直接回复（免跳转）
 * 回复走工单闭环：首次回复自动创建关联工单，之后回复合并到同一工单；
 * 核心管理员在后台工单面板收到通知并可回复，用户在自己工单时间线看到。
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  let session;
  try {
    session = await requireLogin();
  } catch {
    return NextResponse.json({ error: "请先登录" }, { status: 401 });
  }

  const { id: idRaw } = await params;
  const notificationId = Number(idRaw);
  if (!Number.isInteger(notificationId) || notificationId <= 0) {
    return NextResponse.json({ error: "通知不存在" }, { status: 400 });
  }

  const body = await request.json().catch(() => null);
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "参数不合法" },
      { status: 400 }
    );
  }

  try {
    const notif = await getMemberNotification(session.id, notificationId);
    if (!notif) {
      return NextResponse.json({ error: "通知不存在或已删除" }, { status: 404 });
    }

    const existing = await getTicketBySourceNotification(session.id, notificationId);
    if (existing) {
      await addTicketReply({
        ticketId: existing.id,
        sender: "user",
        senderId: session.id,
        senderName: session.name,
        content: parsed.data.content,
      });
      // ntfy 手机推送：站内信继续回复=用户追评（发后即忘）
      pushTicketReplyNotify({
        ticketNo: ticketNo(existing.id),
        memberName: session.name,
        summary: parsed.data.content.slice(0, 120),
      });
      return NextResponse.json({ data: { ticketId: existing.id, ticketNo: ticketNo(existing.id), appended: true } });
    }

    const titleSource = notif.title?.trim() || "管理员通知";
    const title = `回复：${titleSource}`.slice(0, 40);
    const ticket = await createTicket({
      memberId: session.id,
      memberName: session.name,
      contact: "",
      category: "other",
      title,
      content: parsed.data.content,
      images: [],
      sourceNotificationId: notificationId,
    });

    // 通知全部核心管理员（与普通工单一致）
    try {
      const adminIds = await listSuperAdminIds();
      await Promise.all(
        adminIds.map((aid) =>
          createNotification({
            memberId: aid,
            type: "ticket",
            title: `收到新工单 ${ticketNo(ticket.id)}`,
            content: `${session.name}：${title}`,
            link: "/admin?tab=tickets",
          })
        )
      );
    } catch {
      // 通知失败不影响主流程
    }
    // ntfy 手机推送：站内信回复自动转工单=新工单（发后即忘）
    pushNewTicketNotify({ ticketNo: ticketNo(ticket.id), memberName: session.name, category: "other", title });
    return NextResponse.json({ data: { ticketId: ticket.id, ticketNo: ticketNo(ticket.id), appended: false } });
  } catch (err) {
    console.error("[notifications-reply] failed:", err);
    return NextResponse.json({ error: "回复发送失败，请稍后再试" }, { status: 500 });
  }
}
