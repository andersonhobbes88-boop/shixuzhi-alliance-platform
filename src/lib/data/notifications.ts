import { getSupabase } from "@/storage/database/supabase-client";

export type NotificationType =
  | "ticket"
  | "recycle"
  | "balance"
  | "level"
  | "account"
  | "system";

/** 重要程度：info 普通（蓝）/ important 重要（橙）/ urgent 紧急（红）。 */
export type NotificationSeverity = "info" | "important" | "urgent";

export const NOTIFICATION_SEVERITIES: NotificationSeverity[] = ["info", "important", "urgent"];

export const NOTIFICATION_SEVERITY_LABELS: Record<NotificationSeverity, string> = {
  info: "普通",
  important: "重要",
  urgent: "紧急",
};

/** 各业务类型默认重要程度（管理员手动发送时可在 API 覆盖）。 */
export function severityForType(type: NotificationType): NotificationSeverity {
  switch (type) {
    case "ticket":
    case "recycle":
    case "balance":
      return "important";
    case "account":
      return "urgent";
    default:
      return "info";
  }
}

export interface NotificationRow {
  id: number;
  member_id: number;
  type: string;
  title: string;
  content: string;
  link: string;
  is_read: boolean;
  severity: string;
  sender_id: number | null;
  sender_name: string | null;
  created_at: string;
}

/** 前端使用的驼峰视图 */
export interface NotificationItem {
  id: number;
  type: NotificationType;
  title: string;
  content: string;
  link: string;
  isRead: boolean;
  createdAt: string;
  severity: NotificationSeverity;
  senderName: string | null;
}

export function shapeNotification(row: NotificationRow): NotificationItem {
  const type = (row.type as NotificationType) ?? "system";
  const severity = (["info", "important", "urgent"] as string[]).includes(row.severity)
    ? (row.severity as NotificationSeverity)
    : severityForType(type);
  return {
    id: row.id,
    type,
    title: row.title ?? "",
    content: row.content ?? "",
    link: row.link ?? "",
    isRead: Boolean(row.is_read),
    createdAt: row.created_at,
    severity,
    senderName: row.sender_name ?? null,
  };
}

/**
 * 写一条站内通知。通知属于旁路能力：失败一律静默（记 console），
 * 绝不影响主流程（下单/审批/资金操作等）。
 */
export async function createNotification(input: {
  memberId: number;
  type: NotificationType;
  title: string;
  content?: string;
  link?: string;
  severity?: NotificationSeverity;
  senderId?: number | null;
  senderName?: string | null;
}): Promise<void> {
  try {
    const db = getSupabase();
    const { error } = await db.from("notifications").insert({
      member_id: input.memberId,
      type: input.type,
      title: input.title,
      content: input.content ?? "",
      link: input.link ?? "",
      is_read: false,
      severity: input.severity ?? severityForType(input.type),
      sender_id: input.senderId ?? null,
      sender_name: input.senderName ?? null,
    });
    if (error) throw error;
  } catch (err) {
    console.error("[notify] createNotification failed:", err);
  }
}

/** 批量给多人写同内容通知（互不影响，全部静默）。 */
export async function createNotificationsForMembers(
  memberIds: number[],
  input: {
    type: NotificationType;
    title: string;
    content?: string;
    link?: string;
    severity?: NotificationSeverity;
    senderId?: number | null;
    senderName?: string | null;
  }
): Promise<void> {
  const unique = [...new Set(memberIds)].filter((id) => Number.isFinite(id) && id > 0);
  if (unique.length === 0) return;
  await Promise.all(unique.map((memberId) => createNotification({ memberId, ...input })));
}

/** 删除本人的一条通知 */
export async function deleteNotification(memberId: number, id: number): Promise<void> {
  const db = getSupabase();
  const { error } = await db
    .from("notifications")
    .delete()
    .eq("id", id)
    .eq("member_id", memberId);
  if (error) throw error;
}

/** 批量删除本人通知（最多 500 条/次；仅删本人范围内的）。返回实际删除条数。 */
export async function deleteNotifications(memberId: number, ids: number[]): Promise<number> {
  const unique = Array.from(new Set(ids));
  if (unique.length === 0) return 0;
  const db = getSupabase();
  const { data, error } = await db
    .from("notifications")
    .delete({ count: "exact" })
    .eq("member_id", memberId)
    .in("id", unique)
    .select("id");
  if (error) throw error;
  return data?.length ?? 0;
}

/** 查本人单条通知（供回复入口校验归属） */
export async function getMemberNotification(
  memberId: number,
  id: number
): Promise<NotificationRow | null> {
  const db = getSupabase();
  const { data, error } = await db
    .from("notifications")
    .select("*")
    .eq("id", id)
    .eq("member_id", memberId)
    .maybeSingle();
  if (error) throw error;
  return (data as NotificationRow | null) ?? null;
}

/**
 * 管理员发送通知（全体广播或私信单人）。返回成功送达人数；
 * 失败不抛异常（返回 0），调用方按需提示。
 */
export async function sendAdminNotification(input: {
  scope: "all" | "member";
  memberId?: number;
  title: string;
  content: string;
  link?: string;
  severity: NotificationSeverity;
  senderId: number;
  senderName: string;
}): Promise<number> {
  try {
    const db = getSupabase();
    let targets: number[] = [];
    if (input.scope === "member") {
      if (!input.memberId) return 0;
      const { data, error } = await db.from("members").select("id").eq("id", input.memberId).limit(1);
      if (error) throw error;
      targets = (data ?? []).map((r: { id: number }) => r.id);
      if (targets.length === 0) return 0;
    } else {
      // 全体广播：所有账号（含管理员）各插一条
      const { data, error } = await db.from("members").select("id");
      if (error) throw error;
      targets = (data ?? []).map((r: { id: number }) => r.id);
    }
    if (targets.length === 0) return 0;
    const rows = targets.map((memberId) => ({
      member_id: memberId,
      type: "system",
      title: input.title,
      content: input.content,
      link: input.link ?? "",
      is_read: false,
      severity: input.severity,
      sender_id: input.senderId,
      sender_name: input.senderName,
    }));
    // 分批插入（每批 200，避免超大 payload）
    let sent = 0;
    for (let i = 0; i < rows.length; i += 200) {
      const { error: insErr } = await db.from("notifications").insert(rows.slice(i, i + 200));
      if (insErr) throw insErr;
      sent += Math.min(200, rows.length - i);
    }
    return sent;
  } catch (err) {
    console.error("[notify] sendAdminNotification failed:", err);
    return 0;
  }
}

/** 全部核心管理员 id（含店主，id=1）。 */
export async function listSuperAdminIds(): Promise<number[]> {
  try {
    const db = getSupabase();
    const { data, error } = await db
      .from("members")
      .select("id")
      .or("id.eq.1,is_super_admin.eq.true");
    if (error) throw error;
    return (data ?? []).map((r: { id: number }) => r.id);
  } catch (err) {
    console.error("[notify] listSuperAdminIds failed:", err);
    return [];
  }
}

export async function countUnreadNotifications(memberId: number): Promise<number> {
  const db = getSupabase();
  const { count, error } = await db
    .from("notifications")
    .select("id", { count: "exact", head: true })
    .eq("member_id", memberId)
    .eq("is_read", false);
  if (error) throw error;
  return count ?? 0;
}

export async function listNotifications(
  memberId: number,
  opts: { limit?: number; unreadOnly?: boolean; type?: NotificationType } = {}
): Promise<NotificationRow[]> {
  const db = getSupabase();
  let query = db
    .from("notifications")
    .select("*")
    .eq("member_id", memberId)
    .order("created_at", { ascending: false })
    .limit(Math.min(Math.max(opts.limit ?? 30, 1), 100));
  if (opts.unreadOnly) query = query.eq("is_read", false);
  if (opts.type) query = query.eq("type", opts.type);
  const { data, error } = await query;
  if (error) throw error;
  return (data ?? []) as NotificationRow[];
}

/** 标记已读：id 精确单条；ids 批量；all 全部（仅本人范围）。 */
export async function markNotificationsRead(
  memberId: number,
  opts: { id?: number; ids?: number[]; all?: boolean }
): Promise<void> {
  const db = getSupabase();
  if (opts.all) {
    const { error } = await db
      .from("notifications")
      .update({ is_read: true })
      .eq("member_id", memberId)
      .eq("is_read", false);
    if (error) throw error;
    return;
  }
  if (opts.ids && opts.ids.length > 0) {
    const { error } = await db
      .from("notifications")
      .update({ is_read: true })
      .eq("member_id", memberId)
      .in("id", opts.ids);
    if (error) throw error;
    return;
  }
  if (opts.id) {
    const { error } = await db
      .from("notifications")
      .update({ is_read: true })
      .eq("member_id", memberId)
      .eq("id", opts.id);
    if (error) throw error;
  }
}

// ============ 后台通知记录管理（查看 + 批量删除） ============

export interface AdminNotificationFilter {
  /** 按通知标题模糊匹配 */
  keyword?: string;
  /** 按业务类型精确匹配 */
  type?: string;
  /** 已读状态 */
  read?: "read" | "unread";
}

/** 后台通知记录行（跨用户行级：一条广播=每人一行） */
export interface AdminNotificationRow {
  id: number;
  memberId: number;
  memberName: string;
  type: string;
  title: string;
  content: string;
  isRead: boolean;
  severity: string;
  senderName: string | null;
  createdAt: string;
}

/** 管理员分页查看全部通知记录（最新在前），返回当前页与总数 */
export async function listAdminNotifications(
  opts: { page?: number; pageSize?: number } & AdminNotificationFilter
): Promise<{ rows: AdminNotificationRow[]; total: number }> {
  const db = getSupabase();
  const page = Math.max(1, opts.page ?? 1);
  const pageSize = Math.min(Math.max(1, opts.pageSize ?? 50), 100);
  let query = db
    .from("notifications")
    .select(
      "id, member_id, type, title, content, is_read, severity, sender_name, created_at, member:members(name)",
      { count: "exact" },
    );
  const kw = opts.keyword?.trim();
  if (kw) query = query.ilike("title", `%${kw}%`);
  if (opts.type) query = query.eq("type", opts.type);
  if (opts.read === "read") query = query.eq("is_read", true);
  if (opts.read === "unread") query = query.eq("is_read", false);
  const { data, error, count } = await query
    .order("created_at", { ascending: false })
    .range((page - 1) * pageSize, page * pageSize - 1);
  if (error) throw error;
  // supabase 嵌套 join 的类型推断对「一对一引用」可能给成数组，这里统一归一化
  type RawRow = {
    id: number;
    member_id: number;
    type: string;
    title: string;
    content: string;
    is_read: boolean;
    severity: string;
    sender_name: string | null;
    created_at: string;
    member: { name: string } | { name: string }[] | null;
  };
  const rows = ((data ?? []) as unknown as RawRow[]).map((row) => {
    const m = Array.isArray(row.member) ? row.member[0] : row.member;
    return {
      id: row.id,
      memberId: row.member_id,
      memberName: m?.name ?? `会员#${row.member_id}`,
      type: row.type,
      title: row.title ?? "",
      content: row.content ?? "",
      isRead: Boolean(row.is_read),
      severity: row.severity,
      senderName: row.sender_name ?? null,
      createdAt: row.created_at,
    };
  });
  return { rows, total: count ?? 0 };
}

/**
 * 管理员批量删除通知记录：
 *  - 传 ids：按 id 集合删除（单次上限 2000）
 *  - 传 filter：按筛选条件删除（至少一个条件，拒绝无条件全表删除）
 * 返回实际删除条数。
 */
export async function deleteAdminNotifications(
  p: { ids?: number[]; filter?: AdminNotificationFilter }
): Promise<number> {
  const db = getSupabase();
  if (p.ids?.length) {
    const ids = p.ids.filter((id) => Number.isInteger(id) && id > 0).slice(0, 2000);
    if (ids.length === 0) return 0;
    const { count, error } = await db
      .from("notifications")
      .delete({ count: "exact" })
      .in("id", ids)
      .select("id");
    if (error) throw error;
    return count ?? 0;
  }
  const f = p.filter ?? {};
  const kw = f.keyword?.trim();
  if (!kw && !f.type && !f.read) {
    throw new Error("拒绝无条件删除全部通知，请至少设置一个筛选条件");
  }
  let query = db.from("notifications").delete({ count: "exact" }).select("id");
  if (kw) query = query.ilike("title", `%${kw}%`);
  if (f.type) query = query.eq("type", f.type);
  if (f.read === "read") query = query.eq("is_read", true);
  if (f.read === "unread") query = query.eq("is_read", false);
  const { count, error } = await query;
  if (error) throw error;
  return count ?? 0;
}
