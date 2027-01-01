import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/admin";
import { requireSuperAdmin } from "@/lib/auth/permissions";
import { getTicket, listTicketReplies, markTicketRepliesRead, ticketNo } from "@/lib/data/tickets";

/**
 * 工单详情（含时间线）。提交人或核心管理员可看；用户查看即已读管理员回复。
 * 游客提交的工单仅核心管理员可查看（游客凭工单号线下咨询）。
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ticketId = Number(id);
  if (!Number.isInteger(ticketId) || ticketId <= 0) {
    return NextResponse.json({ error: "参数不合法" }, { status: 400 });
  }
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "请先登录" }, { status: 401 });
  }
  let isSuper = false;
  try {
    await requireSuperAdmin();
    isSuper = true;
  } catch {
    isSuper = false;
  }
  const ticket = await getTicket(ticketId).catch(() => null);
  if (!ticket) {
    return NextResponse.json({ error: "工单不存在" }, { status: 404 });
  }
  const isOwner = ticket.member_id === session.id;
  if (!isOwner && !isSuper) {
    return NextResponse.json({ error: "无权查看该工单" }, { status: 403 });
  }
  const replies = await listTicketReplies(ticketId).catch(() => []);
  if (isOwner) {
    await markTicketRepliesRead(ticketId, "user").catch(() => {});
  }
  if (isSuper) {
    await markTicketRepliesRead(ticketId, "admin").catch(() => {});
  }
  return NextResponse.json({
    data: { ticket, replies, viewer: isSuper ? "admin" : "user", ticketNo: ticketNo(ticket.id) },
  });
}
