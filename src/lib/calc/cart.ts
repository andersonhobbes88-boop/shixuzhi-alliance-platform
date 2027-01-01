// 购物篮条目类型（客户端，价格来自 /api/quote，按当前会员等级计价）
import type { EquipmentLevel } from "./types";

export interface QuoteMaterialLine {
  part?: string;
  material: string;
  tier?: string;
  amount?: number;
  quantity?: number;
  unitPrice: number;
  subtotal: number;
  /** 半成品库存跨城剩余（仅管理员/制造类会员可见，接口按 canSeeCost 下发） */
  stock?: number;
}

export interface QuoteArtifactLine {
  key?: string;
  tier?: string;
  amount?: number;
  unitPrice: number;
  subtotal: number;
}

export interface QuoteLine {
  delay?:string;
  equipment: { id: number; display_name: string; category: string; part: string; image_url?: string };
  level: EquipmentLevel;
  quantity: number;
  levelName: string | null;
  materials: QuoteMaterialLine[];
  crafting?: number;
  artifact: QuoteArtifactLine | null;
  pricePerUnit: number;
  priceTotal: number;
  marketPricePerUnit: number;
  marketPriceTotal: number;
  discountRate: number | null;
  costPerUnit?: number;
  costTotal?: number;
  warnings: string[];
  notReady?: boolean; // 材料市价未维护，禁止下单
  saleBlocked?: boolean; // 档位不可销售（采集非 .0 / 普通 .0），禁止下单
  saleBlockReason?: string | null;
}

export interface CartItem {
  key: string; // 去重键：equipmentId:level
  equipmentId: number;
  equipmentName: string;
  category: string;
  part: string;
  level: EquipmentLevel;
  quantity: number;
  line: QuoteLine | null; // 价格行（quote 返回）
}

export type PaymentMethod = "silver" | "balance";
