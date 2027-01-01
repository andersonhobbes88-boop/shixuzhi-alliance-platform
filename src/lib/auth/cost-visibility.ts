/**
 * 成本可见性判断（前后端共用）。
 *
 * 管理员天然可见成本；「制造联盟」等制造方等级（等级名含「制造」关键字，
 * 兼容制造联盟/制造盟友等命名）与核心管理员一样在前台可见成本价。
 * 仅放宽成本展示，会员价口径与普通会员完全一致，不影响售价计算。
 */
export function canSeeCost(role?: string | null, levelName?: string | null): boolean {
  if (role === "admin") return true;
  return Boolean(levelName && levelName.includes("制造"));
}

/**
 * 黑市计算「制造成本列」可见性（2026-10-07 用户确认口径）。
 * 管理员、会员等级名为「核心管理员」、「制造」类等级（制造联盟等）可见制造成本；
 * 其余会员看「装备价格」= 按其等级加成率计算的会员价（倒卖差价口径），制造成本数字不下发。
 */
export function canSeeMarketCost(role?: string | null, levelName?: string | null): boolean {
  if (role === "admin") return true;
  if (!levelName) return false;
  return levelName.includes("制造") || levelName.includes("核心管理员");
}
