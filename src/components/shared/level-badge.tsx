import { Medal, Award, Crown, Gem, Trophy, ShieldCheck } from "lucide-react";

/**
 * 会员等级徽章：配色统一跟随主题（亮/暗两套，不再按等级差异化着色），
 * 仅以图标区分等级身份。优先按等级名（铜/银/金/钻/至尊/管理）稳定匹配——
 * 等级顺序可由管理员手动调整，因此不能依赖 sort_order，否则调排序后图标会错位；
 * 名称无法识别时才回退到 sort_order。
 */

type TierStyle = { Icon: typeof Medal; label: string };

// 图标阶梯：由低到高，仅图标不同；配色统一由主题变量控制
const TIERS: TierStyle[] = [
  { Icon: Medal, label: "铜牌会员" },
  { Icon: Award, label: "银牌会员" },
  { Icon: Crown, label: "金牌会员" },
  { Icon: Gem, label: "钻石会员" },
  { Icon: Trophy, label: "至尊会员" },
  { Icon: ShieldCheck, label: "核心管理员" },
];

/** 按等级名关键字推断阶梯序号（0 起），无法识别返回 -1 */
export function tierIndexFromName(name?: string | null): number {
  if (!name) return -1;
  if (name.includes("管理") || name.includes("核心")) return 5;
  if (name.includes("至尊")) return 4;
  if (name.includes("钻")) return 3;
  if (name.includes("金")) return 2;
  if (name.includes("银")) return 1;
  if (name.includes("铜")) return 0;
  return -1;
}

function resolveStyle(sortOrder?: number | null, name?: string | null): TierStyle {
  // 1) 优先按等级名稳定匹配（排序调整不影响图标）
  let idx = tierIndexFromName(name);
  // 2) 名称无法识别的自定义等级，才回退按 sort_order（映射到 [1..6] 阶梯）
  if (idx < 0 && typeof sortOrder === "number" && sortOrder >= 1) {
    idx = Math.min(sortOrder, TIERS.length) - 1;
  }
  return TIERS[idx] ?? { Icon: Medal, label: name ?? "" };
}

export function LevelBadge({
  name,
  sortOrder,
  iconUrl,
  size = "sm",
  className = "",
}: {
  name?: string | null;
  sortOrder?: number | null;
  iconUrl?: string | null;
  size?: "xs" | "sm" | "md";
  className?: string;
}) {
  if (!name) return null;
  const { Icon } = resolveStyle(sortOrder, name);
  const dims =
    size === "xs" ? "h-3.5 w-3.5" : size === "md" ? "h-5 w-5" : "h-4 w-4";
  const iconPad = size === "xs" ? "h-4 w-4" : size === "md" ? "h-6 w-6" : "h-5 w-5";
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1 rounded-pill bg-black/[0.04] py-0.5 pl-0.5 pr-2 text-[12px] font-medium text-ink-1 dark:bg-white/10 ${className}`}
    >
      {iconUrl ? (
        // 自定义等级图标（AI 自动生成）：1:1 圆形裁切，无渐变底，与内置图标同位
        <span className={`inline-flex ${iconPad} shrink-0 overflow-hidden rounded-full bg-black/5 ring-1 ring-black/10 dark:bg-white/10 dark:ring-white/15`}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={iconUrl} alt={name} className="h-full w-full object-cover" />
        </span>
      ) : (
        <span
          className={`inline-flex ${iconPad} items-center justify-center rounded-full bg-primary/10 text-primary ring-1 ring-primary/25`}
        >
          <Icon className={dims} strokeWidth={2.2} />
        </span>
      )}
      {name}
    </span>
  );
}
