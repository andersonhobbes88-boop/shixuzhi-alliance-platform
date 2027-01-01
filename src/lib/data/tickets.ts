import { getSupabase } from "@/storage/database/supabase-client";

export type TicketStatus = "pending" | "processing" | "resolved" | "closed";
export type TicketCategory = "bug" | "suggest" | "other";

export const TICKET_STATUSES: TicketStatus[] = ["pending", "processing", "resolved", "closed"];
export const TICKET_CATEGORIES: TicketCategory[] = ["bug", "suggest", "other"];

export const TICKET_STATUS_LABEL: Record<string, string> = {
  pending: "待处理",
  processing: "处理中",
  resolved: "已解决",
  closed: "已关闭",
};

export const TICKET_CATEGORY_LABEL: Record<string, string> = {
  bug: "功能异常",
  suggest: "建议",
  other: "其他",
};

export interface TicketRow {
  id: number;
  member_id: number | null;
  member_name: string;
  contact: string;
  category: string;
  title: string;
  content: string;
  images: string[];
  status: string;
  handled_by_id: number | null;
  handled_by_name: string | null;
  created_at: string;
  updated_at: string;
}

export interface TicketReplyRow {
  id: number;
  ticket_id: number;
  sender: "user" | "admin";
  sender_id: number | null;
  sender_name: string;
  content: string;
  image_url: string | null;
  read_by_user: boolean;
  read_by_admin: boolean;
  created_at: string;
}

export function ticketNo(id: number): string {
  return `#${String(id).padStart(5, "0")}`;
}

export async function createTicket(input: {
  memberId: number | null;
  memberName: string;
  contact: string;
  category: string;
  title: string;
  content: string;
  images: string[];
  sourceNotificationId?: number | null;
}): Promise<TicketRow> {
  const db = getSupabase();
  const { data, error } = await db
    .from("tickets")
    .insert({
      member_id: input.memberId,
      member_name: input.memberName,
      contact: input.contact,
      category: input.category,
      title: input.title,
      content: input.content,
      images: input.images,
      status: "pending",
      ...(input.sourceNotificationId
        ? { source_notification_id: input.sourceNotificationId }
        : {}),
    })
    .select("*")
    .single();
  if (error) throw error;
  return data as TicketRow;
}

export interface TicketListOptions {
  memberId?: number;
  scopeAll?: boolean;
  status?: string;
  limit?: number;
}

export async function listTickets(opts: TicketListOptions): Promise<TicketRow[]> {
  const db = getSupabase();
  let query = db
    .from("tickets")
    .select("*")
    .order("updated_at", { ascending: false })
    .limit(Math.min(Math.max(opts.limit ?? 50, 1), 200));
  if (!opts.scopeAll && opts.memberId) query = query.eq("member_id", opts.memberId);
  if (opts.status && TICKET_STATUSES.includes(opts.status as TicketStatus)) {
    query = query.eq("status", opts.status);
  }
  const { data, error } = await query;
  if (error) throw error;
  return (data ?? []).map((r: Record<string, unknown>) => ({
    ...(r as unknown as TicketRow),
    images: Array.isArray(r.images) ? (r.images as string[]) : [],
  }));
}

/** 按来源通知查找本人回复工单（同一通知的多次回复合并到同一工单） */
export async function getTicketBySourceNotification(
  memberId: number,
  notificationId: number
): Promise<TicketRow | null> {
  const db = getSupabase();
  const { data, error } = await db
    .from("tickets")
    .select("*")
    .eq("member_id", memberId)
    .eq("source_notification_id", notificationId)
    .order("id", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return (data as TicketRow | null) ?? null;
}

export async function getTicket(id: number): Promise<TicketRow | null> {
  const db = getSupabase();
  const { data, error } = await db.from("tickets").select("*").eq("id", id).maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const row = data as Record<string, unknown>;
  return { ...(row as unknown as TicketRow), images: Array.isArray(row.images) ? (row.images as string[]) : [] };
}

export async function listTicketReplies(ticketId: number): Promise<TicketReplyRow[]> {
  const db = getSupabase();
  const { data, error } = await db
    .from("ticket_replies")
    .select("*")
    .eq("ticket_id", ticketId)
    .order("created_at", { ascending: true });
  if (error) throw error;
  return (data ?? []) as TicketReplyRow[];
}

export interface AddReplyInput {
  ticketId: number;
  sender: "user" | "admin";
  senderId: number | null;
  senderName: string;
  content: string;
  imageUrl?: string | null;
}

export async function addTicketReply(input: AddReplyInput): Promise<TicketReplyRow> {
  const db = getSupabase();
  const { data, error } = await db
    .from("ticket_replies")
    .insert({
      ticket_id: input.ticketId,
      sender: input.sender,
      sender_id: input.senderId,
      sender_name: input.senderName,
      content: input.content,
      image_url: input.imageUrl ?? null,
      // 新回复对发送方自动已读、对另一方未读（红点）
      read_by_user: input.sender === "user",
      read_by_admin: input.sender === "admin",
    })
    .select("*")
    .single();
  if (error) throw error;
  // 回复即触碰工单（列表按 updated_at 排序）
  await db.from("tickets").update({ updated_at: new Date().toISOString() }).eq("id", input.ticketId);
  return data as TicketReplyRow;
}

export async function markTicketRepliesRead(
  ticketId: number,
  viewer: "user" | "admin"
): Promise<void> {
  const db = getSupabase();
  const col = viewer === "user" ? "read_by_user" : "read_by_admin";
  const { error } = await db
    .from("ticket_replies")
    .update({ [col]: true })
    .eq("ticket_id", ticketId)
    .eq("sender", viewer === "user" ? "admin" : "user");
  if (error) throw error;
}

/** 后台处理台：多张工单中「用户回复未读」的计数（ticketId → 未读条数），用于列表红点。 */
export async function countUnreadUserRepliesForAdmin(
  ticketIds: number[],
): Promise<Record<number, number>> {
  if (ticketIds.length === 0) return {};
  const db = getSupabase();
  const { data, error } = await db
    .from("ticket_replies")
    .select("ticket_id")
    .in("ticket_id", ticketIds)
    .eq("sender", "user")
    .eq("read_by_admin", false);
  if (error) return {};
  const counts: Record<number, number> = {};
  for (const row of (data ?? []) as { ticket_id: number }[]) {
    counts[row.ticket_id] = (counts[row.ticket_id] ?? 0) + 1;
  }
  return counts;
}

export async function updateTicketStatus(
  id: number,
  status: TicketStatus,
  admin: { id: number; name: string }
): Promise<void> {
  const db = getSupabase();
  const { error } = await db
    .from("tickets")
    .update({
      status,
      handled_by_id: admin.id,
      handled_by_name: admin.name,
      updated_at: new Date().toISOString(),
    })
    .eq("id", id);
  if (error) throw error;
}

/** 本人未读的管理员回复数（用于工单列表红点）。 */
export async function countUnreadAdminReplies(memberId: number): Promise<Map<number, number>> {
  const db = getSupabase();
  const { data: ticketIds, error: err1 } = await db
    .from("tickets")
    .select("id")
    .eq("member_id", memberId);
  if (err1) throw err1;
  const ids = (ticketIds ?? []).map((r: { id: number }) => r.id);
  const result = new Map<number, number>();
  if (ids.length === 0) return result;
  const { data, error } = await db
    .from("ticket_replies")
    .select("ticket_id")
    .in("ticket_id", ids)
    .eq("sender", "admin")
    .eq("read_by_user", false);
  if (error) throw error;
  for (const r of data ?? []) {
    const tid = (r as { ticket_id: number }).ticket_id;
    result.set(tid, (result.get(tid) ?? 0) + 1);
  }
  return result;
}
