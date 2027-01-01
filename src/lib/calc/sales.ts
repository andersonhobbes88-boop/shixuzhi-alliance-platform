// 装备销售档位规则（前后端共用，纯函数，无 server-only 依赖）
import type { Equipment, EquipmentLevel } from "./types";

/**
 * 本店销售档位规则：
 * 1. 采集工具仅 TX.0（伐木斧/矿镐/石锤/剥皮刀/采棉刀），选 .1~.4 属于下错单，需改回 .0。
 * 2. 普通装备的 T4.0/T5.0/T6.0/T7.0/T8.0「.0 档」只展示价格、不销售（本店不出售普通 .0 装备）；
 *    T2.0/T3.0 是该装备唯一档位，正常销售。
 * 3. 后台「售卖管理-出售开关」关闭的档位暂不出售（DB 驱动，关闭集合由调用方传入；
 *    服务端读库，前端随 /api/quote 下发，两端口径一致）。
 * 4. 同级自动比价复用这些规则，另核对制造资格、材料及库存。
 */
export interface SalesBlock {
  blocked: boolean;
  reason: string | null;
}

/** 销售规则开关（后台「库存管理-出售开关」页可配置，缺省 = 全部启用） */
export interface SalesRules {
  /** 普通 .0 档禁售规则；false = .0 档正常销售（划线与提示消失） */
  zeroTierBan?: boolean;
}

export function getSalesBlock(
  equipment: Pick<Equipment, "category">,
  level: EquipmentLevel,
  closedLevels?: ReadonlySet<string>,
  rules?: SalesRules,
): SalesBlock {
  const major = Number(level.slice(1, 2));
  const minor = Number(level.slice(3, 4));
  const isGather = equipment.category === "采集";

  // T2/T3 已取消制造与计价：前台不提供选项，直接拒绝（含小程序/接口传参）
  if (major <= 3) {
    return {
      blocked: true,
      reason: "本店不制造 T2/T3 等级装备，请改选 T4 及以上档位",
    };
  }
  if (isGather && minor !== 0) {
    return {
      blocked: true,
      reason: "采集工具仅可制作 TX.0 档位，请改选 .0 档后再下单",
    };
  }
  // 普通 .0 档禁售规则：后台开关可关闭（关闭后 .0 档正常销售）
  if (!isGather && minor === 0 && major >= 4 && rules?.zeroTierBan !== false) {
    return {
      blocked: true,
      reason: "本店不销售普通 .0 档装备，请选择已开放的 .1 及以上档位",
    };
  }
  // 后台「出售开关」关闭的档位（如 T4.3 临时下架）：前台展示暂不出售标识，下单整单拒绝
  if (closedLevels?.has(level)) {
    return {
      blocked: true,
      reason: `${level} 档装备暂不出售，请改选其他档位`,
    };
  }
  return { blocked: false, reason: null };
}
