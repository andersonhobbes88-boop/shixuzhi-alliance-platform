import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession, requireLogin } from "@/lib/auth/admin";
import { requireSuperAdmin } from "@/lib/auth/permissions";
import { checkRateLimit } from "@/lib/auth/rate-limit";
import { compressDataUri } from "@/lib/image/tinify";
import { addTicketReply, getTicket, ticketNo, updateTicketStatus, type TicketStatus } from "@/lib/data/tickets";
import { createNotification, listSuperAdminIds } from "@/lib/data/notifications";
import { pushTicketReplyNotify } from "@/lib/data/notify";

const MAX_REPLY_IMAGE = 1_500_000;

const schema = z.object({
  content: z.string().trim().min(1, "请填写回复内容").max(2000),
  image: z
    .string()
    .max(MAX_REPLY_IMAGE)
    .optional()
    .nullable(),
  /** 核心管理员回复时可顺带更新工单状态。 */
  status: z.enum(["pending", "processing", "resolved", "closed"]).optional(),
});

/** 工单追加回复：提交人可补充说明，核心管理员可反馈处理进展（可顺带更新状态）。 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ticketId = Number(id);
  if (!Number.isInteger(ticketId) || ticketId <= 0) {
    return NextResponse.json({ error: "参数不合法" }, { status: 400 });
  }
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "请先登录" }, { status: 401 });
  }
  let admin: { id: number; name: string } | null = null;
  try {
    const s = await requireSuperAdmin();
    admin = { id: s.id, name: s.name };
  } catch {
    admin = null;
  }
  const ticket = await getTicket(ticketId).catch(() => null);
  if (!ticket) {
    return NextResponse.json({ error: "工单不存在" }, { status: 404 });
  }
  const isSuper = !!admin;
  const isOwner = ticket.member_id === session.id;
  if (!isSuper && !isOwner) {
    return NextResponse.json({ error: "无权操作该工单" }, { status: 403 });
  }

  let body: z.infer<typeof schema>;
  try {
    body = schema.parse(await req.json());
  } catch (err) {
    const msg = err instanceof z.ZodError ? err.issues[0]?.message ?? "参数不合法" : "参数不合法";
    return NextResponse.json({ error: msg }, { status: 400 });
  }

  // 已关闭工单：用户不可再补充；管理员可回复
  if (ticket.status === "closed" && !isSuper) {
    return NextResponse.json({ error: "工单已关闭，如仍有问题请提交新工单" }, { status: 422 });
  }
  // 用户回复限流：10 分钟 20 条，防刷屏
  if (!isSuper) {
    const rl = checkRateLimit(`ticket-reply:${session.id}`, { windowMs: 10 * 60_000, max: 20 });
    if (!rl.allowed) {
      return NextResponse.json({ error: "回复过于频繁，请稍后再试" }, { status: 429 });
    }
  }

  let imageUrl: string | null = null;
  if (body.image) {
    const out = await compressDataUri(body.image).catch(() => null);
    imageUrl = out?.dataUri ?? body.image;
  }

  const reply = await addTicketReply({
    ticketId,
    sender: isSuper ? "admin" : "user",
    senderId: session.id,
    senderName: session.name,
    content: body.content,
    imageUrl,
  });

  let statusChanged = false;
  if (isSuper && body.status && body.status !== ticket.status) {
    await updateTicketStatus(ticketId, body.status as TicketStatus, { id: admin!.id, name: admin!.name });
    statusChanged = true;
  }

  // 通知：管理员回复 → 通知提交人；用户补充 → 通知全部核心管理员
  try {
    if (isSuper && ticket.member_id) {
      await createNotification({
        memberId: ticket.member_id,
        type: "ticket",
        title: `工单 ${ticketNo(ticketId)} 有新回复`,
        content: body.content.slice(0, 120),
        link: `/account?tab=tickets&tid=${ticketId}`,
      });
    } else if (!isSuper) {
      const adminIds = await listSuperAdminIds();
      await Promise.all(
        adminIds.map((memberId) =>
          createNotification({
            memberId,
            type: "ticket",
            title: `工单 ${ticketNo(ticketId)} 有用户补充`,
            content: body.content.slice(0, 120),
            link: `/admin?tab=tickets&tid=${ticketId}`,
          })
        )
      );
      // ntfy 手机推送：用户追评（发后即忘，失败不影响回复）
      pushTicketReplyNotify({
        ticketNo: ticketNo(ticketId),
        memberName: session.name,
        summary: body.content.slice(0, 120),
      });
    }
  } catch {
    // 通知失败不影响回复
  }

  return NextResponse.json({ data: { reply, statusChanged } });
}
