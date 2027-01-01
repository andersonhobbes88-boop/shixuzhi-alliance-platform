// 成本计算相关类型定义

export type MaterialName = "木" | "铁" | "石" | "棉" | "皮";

// 半成品材料档位（参数配置表 B~AB 共 27 档，与装备等级一一对应）。
// 其中 T4.4 / T5.4 / T6.4 / T7.4 / T8.x 表内暂无原料价与递推公式，半成品按 0 计并告警。
export const MATERIAL_TIERS = [
  "T2.0",
  "T3.0",
  "T4.0",
  "T4.1",
  "T4.2",
  "T4.3",
  "T4.4",
  "T5.0",
  "T5.1",
  "T5.2",
  "T5.3",
  "T5.4",
  "T6.0",
  "T6.1",
  "T6.2",
  "T6.3",
  "T6.4",
  "T7.0",
  "T7.1",
  "T7.2",
  "T7.3",
  "T7.4",
  "T8.0",
  "T8.1",
  "T8.2",
  "T8.3",
  "T8.4",
] as const;

export type MaterialTier = (typeof MATERIAL_TIERS)[number];

// 装备等级（完整档位）：T2.0 / T3.0；T4.0~T4.4；T5.0~T5.4；T6.0~T8.4
export const EQUIPMENT_LEVELS = [
  "T2.0",
  "T3.0",
  "T4.0",
  "T4.1",
  "T4.2",
  "T4.3",
  "T4.4",
  "T5.0",
  "T5.1",
  "T5.2",
  "T5.3",
  "T5.4",
  "T6.0",
  "T6.1",
  "T6.2",
  "T6.3",
  "T6.4",
  "T7.0",
  "T7.1",
  "T7.2",
  "T7.3",
  "T7.4",
  "T8.0",
  "T8.1",
  "T8.2",
  "T8.3",
  "T8.4",
] as const;

export type EquipmentLevel = (typeof EQUIPMENT_LEVELS)[number];

/** 神器大等级：装备等级前缀映射（T4.x→4 … T8.x→8；T2/T3 无神器） */
export type ArtifactTier = 4 | 5 | 6 | 7 | 8;

export interface Equipment {
  id: number;
  category: string;
  part: string;
  name: string;
  display_name: string;
  alias: string;
  material1: string | null;
  amount1: number;
  material2: string | null;
  amount2: number;
  artifact_key: string;
  artifact_amount: number;
  sort_order: number;
  image_url: string;
}

export interface MaterialPriceRow {
  material: string;
  tier: string;
  price: number | string;
}

export interface ArtifactPriceRow {
  artifact_key: string;
  series: string;
  price_t4: number | string;
  price_t5: number | string;
  price_t6: number | string;
  price_t7: number | string;
  price_t8: number | string;
}

export interface MarkupSettings {
  guildMarkup: number;
  resellerMarkup: number;
  marketMarkup: number;
}

export interface MaterialCostDetail {
  material: string;
  amount: number;
  semiFinishedUnitPrice: number;
  subtotal: number;
}

export interface CostBreakdown {
  equipment: Equipment;
  level: EquipmentLevel;
  quantity: number;
  materials: MaterialCostDetail[];
  materialCostPerUnit: number;
  artifactCostPerUnit: number;
  /** 含神器的单件总成本（对应 Excel M 列） */
  costPerUnit: number;
  /** 不含神器的单件成本（会内管理/队长成本价） */
  costPerUnitWithoutArtifact: number;
  materialCostTotal: number;
  artifactCostTotal: number;
  costTotal: number;
  costTotalWithoutArtifact: number;
  guildPricePerUnit: number;
  guildPriceTotal: number;
  resellerPricePerUnit: number;
  resellerPriceTotal: number;
  marketPricePerUnit: number;
  marketPriceTotal: number;
  /** 当前结算等级的售价（单件/合计） */
  memberPricePerUnit: number;
  memberPriceTotal: number;
  /** 会员价相对市场价的折扣率（会员价/市场价） */
  discountRate: number | null;
  levelName: string | null;
  warnings: string[];
  /** 未核价时禁止下单或参与比价，由界面显示询价。 */
  notReady: boolean;
}

