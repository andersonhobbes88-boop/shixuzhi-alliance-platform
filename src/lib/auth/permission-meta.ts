/**
 * 管理员权限元数据（client-safe：纯常量与纯函数，禁止引入服务端依赖）。
 * 服务端判定在 src/lib/auth/permissions.ts，两端共用同一份 key 与 label，避免文案与语义漂移。
 */

export const ADMIN_PERMISSIONS = {
  price: "price", // 价格全量权限（旧版兼容 = 查看材料/神器/半成品/加成率 + 全部修改）
  priceView: "priceView", // 价格查看（材料/神器市价、半成品价格表、加成率，只读）
  priceEdit: "priceEdit", // 材料与神器市价修改（含回收比例等价格参数）
  priceMarkupEdit: "priceMarkupEdit", // 加成率修改（半成品加成系数、市场基准利润率）
  equipment: "equipment", // 装备库
  members: "members", // 会员资料/等级/标签
  orders: "orders", // 打造申请与退款
  recycle: "recycle", // 材料回收审批
  levels: "levels", // 会员等级/标签配置
  ads: "ads", // 广告位
  account: "account", // 前台下单/代客（管理员账号本身）
  aiLib: "aiLib", // 材料库/装备库 AI 图像与文字识别补全（识别入口；确认落库仍需对应库权限）
  loadoutPin: "loadoutPin", // 配装方案精选置顶（分享广场排序优先 + 徽章）
  loadoutManage: "loadoutManage", // 配装方案管理（下架/取消共享、违规内容处理、AI 巡查）
} as const;

export type AdminPermission = (typeof ADMIN_PERMISSIONS)[keyof typeof ADMIN_PERMISSIONS];

export const ALL_ADMIN_PERMISSIONS: AdminPermission[] = Object.values(ADMIN_PERMISSIONS);

export const PERMISSION_LABELS: Record<AdminPermission, string> = {
  price: "价格全量（查看 + 材料/神器市价 + 加成率修改）",
  priceView: "价格查看（材料/神器/半成品/加成率，只读）",
  priceEdit: "材料与神器市价修改",
  priceMarkupEdit: "加成率修改（半成品系数/利润率）",
  equipment: "装备库管理",
  members: "会员管理（资料/等级/标签）",
  orders: "打造申请与退款",
  recycle: "材料回收审批",
  levels: "会员等级与标签配置",
  ads: "广告位管理",
  account: "前台购买与代客下单",
  aiLib: "材料库/装备库 AI 识别补全",
  loadoutPin: "配装方案精选置顶",
  loadoutManage: "配装方案管理（下架/取消共享/违规处理）",
};

/** 以下能力一旦授予，也自动允许进入对应后台 Tab（前端用） */
export const PERMISSION_TABS: Record<string, AdminPermission[]> = {
  dashboard: ALL_ADMIN_PERMISSIONS,
  prices: [ADMIN_PERMISSIONS.price, ADMIN_PERMISSIONS.priceView, ADMIN_PERMISSIONS.priceEdit, ADMIN_PERMISSIONS.priceMarkupEdit],
  equipment: [ADMIN_PERMISSIONS.equipment],
  orders: [ADMIN_PERMISSIONS.orders],
  members: [ADMIN_PERMISSIONS.members],
  recycle: [ADMIN_PERMISSIONS.recycle],
  levels: [ADMIN_PERMISSIONS.levels, ADMIN_PERMISSIONS.members],
  ads: [ADMIN_PERMISSIONS.ads],
  account: [ADMIN_PERMISSIONS.price],
  guide: [ADMIN_PERMISSIONS.loadoutPin, ADMIN_PERMISSIONS.loadoutManage],
};

const PRICE_VIEW_KEYS: string[] = [
  ADMIN_PERMISSIONS.price,
  ADMIN_PERMISSIONS.priceView,
  ADMIN_PERMISSIONS.priceEdit,
  ADMIN_PERMISSIONS.priceMarkupEdit,
];
const PRICE_EDIT_KEYS: string[] = [ADMIN_PERMISSIONS.price, ADMIN_PERMISSIONS.priceEdit];
const MARKUP_EDIT_KEYS: string[] = [ADMIN_PERMISSIONS.price, ADMIN_PERMISSIONS.priceMarkupEdit];

function anyOf(perms: string[], keys: string[]): boolean {
  return perms.includes("*") || keys.some((k) => perms.includes(k));
}

/** 能否查看价格（材料/神器市价、半成品价格表、加成率）：查看或任一修改权限均可 */
export function canViewPrices(perms: string[]): boolean {
  return anyOf(perms ?? [], PRICE_VIEW_KEYS);
}

/** 能否修改材料/神器市价 */
export function canEditPrices(perms: string[]): boolean {
  return anyOf(perms ?? [], PRICE_EDIT_KEYS);
}

/** 能否修改加成率（半成品加成系数/利润率） */
export function canEditMarkups(perms: string[]): boolean {
  return anyOf(perms ?? [], MARKUP_EDIT_KEYS);
}
