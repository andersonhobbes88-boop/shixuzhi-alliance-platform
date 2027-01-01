/**
 * 敏感操作策略的纯元数据（动作键、中文名、后台主支分组、强制红线）。
 * 该文件不含任何服务端依赖，可同时被服务端（permissions.ts）与客户端（后台面板）引用。
 */

export type SensitiveActionKey =
  | "price.write"
  | "price.excel"
  | "material.image"
  | "equipment.write"
  | "equipment.excel"
  | "aiLib.recognize"
  | "order.refund"
  | "promo.delete"
  | "recycle.approve"
  | "recycle.delete"
  | "member.fund"
  | "member.level"
  | "member.tags"
  | "member.profile"
  | "member.password"
  | "member.delete"
  | "level.write"
  | "tag.write"
  | "recycle.rate"
  | "banner.write"
  | "sensitive.change";

export interface SensitivePolicyGroup {
  key: string;
  label: string;
  keys: SensitiveActionKey[];
}

/** 按后台主支分组，用于策略配置区的切换筛选（顺序即展示顺序） */
export const SENSITIVE_POLICY_GROUPS: SensitivePolicyGroup[] = [
  {
    key: "database",
    label: "数据库",
    keys: ["price.write", "price.excel", "material.image", "equipment.write", "equipment.excel", "aiLib.recognize"],
  },
  {
    key: "orders",
    label: "订单管理",
    keys: ["order.refund", "promo.delete", "recycle.approve", "recycle.delete"],
  },
  {
    key: "members",
    label: "会员管理",
    keys: [
      "member.fund",
      "member.level",
      "member.tags",
      "member.profile",
      "member.password",
      "member.delete",
    ],
  },
  {
    key: "pricing",
    label: "等级与定价",
    keys: ["level.write", "tag.write", "recycle.rate"],
  },
  {
    key: "system",
    label: "系统/其他",
    keys: ["banner.write", "sensitive.change"],
  },
];

export const SENSITIVE_ACTION_KEYS = SENSITIVE_POLICY_GROUPS.flatMap((g) => g.keys) as SensitiveActionKey[];

export const SENSITIVE_ACTION_LABELS: Record<SensitiveActionKey, string> = {
  "price.write": "原材料/神器价格保存",
  "price.excel": "价格表 Excel 导入",
  "material.image": "材料库参考图上传",
  "equipment.write": "装备库新增/编辑/删除",
  "equipment.excel": "装备库 Excel 导入",
  "aiLib.recognize": "材料库/装备库 AI 识别",
  "order.refund": "装备订单退款",
  "promo.delete": "删除推广订单奖励记录",
  "recycle.approve": "回收单审批/确认/完成",
  "recycle.delete": "删除回收单",
  "member.fund": "代客储值/消费/调账/退款",
  "member.level": "修改会员等级",
  "member.tags": "修改会员标签",
  "member.profile": "修改会员资料/启停/角色",
  "member.password": "重置会员密码",
  "member.delete": "删除会员账号",
  "level.write": "会员等级/加成配置",
  "tag.write": "会员标签新增/编辑/删除",
  "recycle.rate": "修改材料回收比例",
  "banner.write": "广告位新增/编辑/删除",
  "sensitive.change": "修改敏感操作密码",
};

/** 安全红线：强制开启、不允许关闭（资金/密码/回收比例） */
export const FORCED_SENSITIVE_KEYS: SensitiveActionKey[] = [
  "member.fund",
  "member.password",
  "promo.delete",
  "recycle.delete",
  "recycle.rate",
];
