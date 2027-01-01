import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSession, requireLogin, type SessionUser } from "@/lib/auth/admin";
import { requireSuperAdmin } from "@/lib/auth/permissions";
import { checkRateLimit } from "@/lib/auth/rate-limit";
import { createTicket, listTickets, countUnreadAdminReplies, countUnreadUserRepliesForAdmin, ticketNo } from "@/lib/data/tickets";
import { listSuperAdminIds, createNotification } from "@/lib/data/notifications";
import { pushNewTicketNotify } from "@/lib/data/notify";
import { compressDataUri } from "@/lib/image/tinify";

const imageSchema = z
  .string()
  .max(2_000_000, "截图过大，请压缩后重试")
  .regex(/^data:image\/(png|jpe?g|webp|gif);base64,/i, "仅支持 png/jpg/webp/gif 图片");

const createSchema = z.object({
  category: z.enum(["bug", "suggest", "other"]).default("bug"),
  title: z.string().trim().min(2, "标题至少 2 个字").max(60, "标题过长"),
  content: z.string().trim().min(5, "描述至少 5 个字").max(2000, "描述过长"),
  contact: z.string().trim().max(60).optional().default(""),
  images: z.array(imageSchema).max(3, "最多上传 3 张截图").optional().default([]),
});

function clientIp(req: NextRequest): string {
  return (
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    req.headers.get("x-real-ip") ||
    "unknown"
  );
}

/** 提交工单（仅登录用户；每 IP 10 分钟限 3 条）。 */
export async function POST(req: NextRequest) {
  const gate = checkRateLimit(`ticket:${clientIp(req)}`, { windowMs: 10 * 60_000, max: 3 });
  if (!gate.allowed) {
    return NextResponse.json(
      { error: "提交过于频繁，请稍后再试" },
      { status: 429, headers: { "Retry-After": String(Math.ceil(gate.retryAfterSec)) } }
    );
  }
  let member: SessionUser;
  try {
    member = await requireLogin();
  } catch {
    return NextResponse.json({ error: "请先登录后再提交反馈" }, { status: 401 });
  }
  const body = await req.json().catch(() => null);
  const parsed = createSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "参数不合法" }, { status: 400 });
  }
  const { category, title, content, contact, images } = parsed.data;
  let compressed = images as string[];
  try {
    const outs = await Promise.all(images.map((img) => compressDataUri(img).catch(() => null)));
    compressed = outs.map((o, i) => o?.dataUri ?? images[i]);
  } catch {
    compressed = images;
  }
  try {
    const row = await createTicket({
      memberId: member.id,
      memberName: member.name,
      contact: contact || member.name || "",
      category,
      title,
      content,
      images: compressed,
    });
    // 通知全部核心管理员
    try {
      const adminIds = await listSuperAdminIds();
      await Promise.all(
        adminIds.map((aid) =>
          createNotification({
            memberId: aid,
            type: "ticket",
            title: `收到新工单 ${ticketNo(row.id)}`,
            content: `${member.name}：${title}`,
            link: "/admin?tab=tickets",
          })
        )
      );
    } catch {
      // 通知失败不影响主流程
    }
    // ntfy 手机推送（发后即忘，失败不影响提单）
    pushNewTicketNotify({ ticketNo: ticketNo(row.id), memberName: member.name, category, title });
    return NextResponse.json({ data: { id: row.id, ticketNo: ticketNo(row.id) } });
  } catch (err) {
    console.error("[tickets] create failed", err);
    return NextResponse.json({ error: "工单提交失败，请稍后再试" }, { status: 500 });
  }
}

/** 工单列表：本人 ?mine=1（默认）；核心管理员 ?scope=all 查看全部。 */
export async function GET(req: NextRequest) {
  const scope = req.nextUrl.searchParams.get("scope");
  const status = req.nextUrl.searchParams.get("status") ?? undefined;
  if (scope === "all") {
    try {
      await requireSuperAdmin();
    } catch {
      return NextResponse.json({ error: "仅核心管理员可查看全部工单" }, { status: 403 });
    }
    const rows = await listTickets({ scopeAll: true, status });
    const unread = await countUnreadUserRepliesForAdmin(rows.map((r) => r.id)).catch(
      () => ({}) as Record<number, number>
    );
    const unreadMap: Record<string, number> = {};
    for (const [k, v] of Object.entries(unread)) unreadMap[k] = v;
    return NextResponse.json({ data: { tickets: rows, unread: unreadMap } });
  }
  let session: Awaited<ReturnType<typeof requireLogin>>;
  try {
    session = await requireLogin();
  } catch {
    return NextResponse.json({ error: "请先登录" }, { status: 401 });
  }
  const [rows, unread] = await Promise.all([
    listTickets({ memberId: session.id, status }),
    countUnreadAdminReplies(session.id).catch(() => new Map<number, number>()),
  ]);
  const unreadMap: Record<string, number> = {};
  for (const [k, v] of unread) unreadMap[String(k)] = v;
  return NextResponse.json({ data: { tickets: rows, unread: unreadMap } });
}
