// 通用格式化
export function formatNumber(n: number): string {
  if (!Number.isFinite(n)) return "0";
  return Math.round(n).toLocaleString("zh-CN");
}

export function formatGold(n: number): string {
  return formatNumber(n);
}
