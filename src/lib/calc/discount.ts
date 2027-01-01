/**
 * 折扣率换算
 *
 * 需求口径：界面统一显示「折扣率」而非「加成率」。
 * 市场价格基准加成固定为 MARKET_BASE_MARKUP（80%），即市场价 = 成本 × (1 + 0.8)。
 * 某等级售价 = 成本 × (1 + markup)，其相对市场参考价的折扣率：
 *     discountRate = (1 + markup) / (1 + MARKET_BASE_MARKUP)
 * 等级加成越高 → 折扣率越高（越接近市场原价、优惠越少）；
 * 等级加成越低 → 折扣率越低（越低于市场价、优惠越多）。
 *
 * 说明：仅用于展示换算，不改变底层市场价/成本/售价的存储与计算。
 */

/** 市场价格基准加成率（80%，作为市场参考价的统一基准） */
export const MARKET_BASE_MARKUP = 0.8;

/** 由加成率换算折扣率（0~1，如 0.917 表示市场参考价的 91.7%） */
export function markupToDiscountRate(markup: number): number {
  const safe = Number.isFinite(markup) ? markup : 0;
  return (1 + safe) / (1 + MARKET_BASE_MARKUP);
}

/** 折扣率百分比字符串，如 91.7% */
export function formatDiscountRate(markup: number): string {
  return `${Math.round(markupToDiscountRate(markup) * 100)}%`;
}

/** 折扣率折数字符串，如 9.2 折 */
export function formatDiscountFold(markup: number): string {
  const fold = Math.round(markupToDiscountRate(markup) * 10) / 10;
  return `${fold} 折`;
}