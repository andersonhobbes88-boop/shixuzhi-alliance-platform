import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSuperAdmin } from "@/lib/auth/permissions";
import { getTicket, ticketNo, updateTicketStatus, type TicketStatus } from "@/lib/data/tickets";
import { createNotification } from "@/lib/data/notifications";

const schema = z.object({
  status: z.enum(["pending", "processing", "resolved", "closed"]),
});

const STATUS_LABEL: Record<TicketStatus, string> = {
  pending: "待处理",
  processing: "处理中",
  resolved: "已解决",
  closed: "已关闭",
};

/** 核心管理员更新工单处理状态（提交人收到通知）。 */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  let auth: Awaited<ReturnType<typeof requireSuperAdmin>>;
  try {
    auth = await requireSuperAdmin();
  } catch (err) {
    const msg = err instanceof Error ? err.message : "无权操作";
    return NextResponse.json({ error: msg }, { status: 403 });
  }
  const { id } = await params;
  const ticketId = Number(id);
  if (!Number.isInteger(ticketId) || ticketId <= 0) {
    return NextResponse.json({ error: "参数不合法" }, { status: 400 });
  }
  let body: z.infer<typeof schema>;
  try {
    body = schema.parse(await req.json());
  } catch (err) {
    const msg = err instanceof z.ZodError ? err.issues[0]?.message ?? "参数不合法" : "参数不合法";
    return NextResponse.json({ error: msg }, { status: 400 });
  }
  const ticket = await getTicket(ticketId).catch(() => null);
  if (!ticket) {
    return NextResponse.json({ error: "工单不存在" }, { status: 404 });
  }
  if (body.status === ticket.status) {
    return NextResponse.json({ data: { ticket, changed: false } });
  }
  const updated = await updateTicketStatus(ticketId, body.status, {
    id: auth.id,
    name: auth.name,
  });
  if (ticket.member_id) {
    await createNotification({
      memberId: ticket.member_id,
      type: "ticket",
      title: `工单 ${ticketNo(ticketId)} 状态更新为「${STATUS_LABEL[body.status]}」`,
      content: ticket.title.slice(0, 80),
      link: `/account?tab=tickets&tid=${ticketId}`,
    }).catch(() => {});
  }
  return NextResponse.json({ data: { ticket: updated, changed: true } });
}
