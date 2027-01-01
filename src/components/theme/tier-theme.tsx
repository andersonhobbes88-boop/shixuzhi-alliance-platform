"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";

/**
 * 会员等级专属主题：根据当前登录会话的等级（levelSortOrder）在 <html> 上挂 data-tier，
 * 驱动全局强调色与顶栏炫彩光晕（含暗夜模式兼容，暗色下各自独立映射）。
 * 未登录 / 不知名等级 = base 蓝白（data-tier 移除）。
 * 监听路径变化以在登录/登出跳转后刷新主题（client-side 导航下 layout 不重新挂载）。
 */
export function TierTheme() {
  const pathname = usePathname();

  useEffect(() => {
    let cancel = false;

    fetch("/api/auth/session", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        if (cancel) return;
        const user = json?.data?.user ?? json?.user ?? null;
        applyTier(user);
      })
      .catch(() => {
        if (!cancel) applyTier(null);
      });

    return () => {
      cancel = true;
    };
  }, [pathname]);

  return <div className="tier-glow" aria-hidden />;
}

function applyTier(user: { role?: string; levelSortOrder?: number | null } | null) {
  const root = document.documentElement;
  const tier = resolveTier(user);
  if (tier) root.setAttribute("data-tier", tier);
  else root.removeAttribute("data-tier");
}

function resolveTier(user: { role?: string; levelSortOrder?: number | null } | null): string | null {
  if (!user) return null;
  const order = user.levelSortOrder;
  if (user.role === "admin") return "admin"; // 管理员（含 id=1）恒为红白炫彩
  if (typeof order !== "number") {
    return null; // 无等级信息 → base
  }
  if (order <= 2) return null; // 铜牌/银牌 → base 蓝白
  if (order === 3) return "gold";
  if (order === 4) return "diamond";
  if (order === 5) return "supreme";
  if (order >= 6) return "admin";
  return null;
}