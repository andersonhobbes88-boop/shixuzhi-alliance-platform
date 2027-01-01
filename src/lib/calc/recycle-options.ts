// 材料回收相关共享常量（前后端复用）

// 回收结算方式
export const RECYCLE_PAYOUT_METHODS = [
  { value: "silver", label: "银币出售" },
  { value: "balance", label: "充入会员余额" },
] as const;

export type RecyclePayoutMethod = (typeof RECYCLE_PAYOUT_METHODS)[number]["value"];

// 交付地点（游戏内场景，下拉选择）
export const DELIVERY_PLACES = [
  "阿图姆一层",
  "阿图姆二层",
  "望帝一层",
  "望帝二层",
  "格里一层",
  "格里二层",
  "丹峰城寨",
] as const;

// 可交付时间段（下拉选择）
export const DELIVERY_TIMES = [
  "上午 (08:00-12:00)",
  "下午 (12:00-18:00)",
  "晚上 (18:00-24:00)",
  "全天均可",
  "工作日",
  "周末",
] as const;

// 回收单状态
export const RECYCLE_STATUS = {
  pending: { label: "待管理员确认", key: "pending" },
  confirmed: { label: "已确认待完成", key: "confirmed" },
  done: { label: "已完成", key: "done" },
  cancelled: { label: "已取消", key: "cancelled" },
} as const;

export type RecycleStatus = keyof typeof RECYCLE_STATUS;

// 会员可修改/取消的状态（仅未完成处理的单据）
export const MEMBER_EDITABLE_STATUS: RecycleStatus[] = ["pending"];
