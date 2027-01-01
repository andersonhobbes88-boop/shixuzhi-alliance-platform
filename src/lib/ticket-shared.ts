/** 工单共享常量与展示工具（前后台共用）。 */

export const TICKET_CATEGORIES = ["bug", "suggest", "other"] as const;
export type TicketCategory = (typeof TICKET_CATEGORIES)[number];

export const TICKET_CATEGORY_LABELS: Record<TicketCategory, string> = {
  bug: "功能异常",
  suggest: "建议反馈",
  other: "其他问题",
};

export const TICKET_STATUSES = ["pending", "processing", "resolved", "closed"] as const;
export type TicketStatus = (typeof TICKET_STATUSES)[number];

export const TICKET_STATUS_LABELS: Record<TicketStatus, string> = {
  pending: "待处理",
  processing: "处理中",
  resolved: "已解决",
  closed: "已关闭",
};

/** 工单展示编号：TK + 5 位自增号。 */
export function ticketNo(id: number): string {
  return `TK-${String(id).padStart(5, "0")}`;
}
