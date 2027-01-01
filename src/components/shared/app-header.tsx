"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { NotificationBell } from "@/components/notify/notification-bell";
import { ThemeToggle } from "@/components/shared/theme-toggle";
import { AccountBadge, type AccountBadgeInfo } from "@/components/shared/account-badge";

/**
 * 全站统一顶栏：左侧品牌/标题区 + 右侧（返回按钮/铃铛 + 主题切换 + 账号胶囊）。
 * 前台首页、个人中心(/account)、管理后台(/admin)共用同一形态，避免各页重写顶部。
 *
 * - left        左侧内容，缺省显示品牌名「万事屋」
 * - rightExtra  附加到右侧动作区的自定义项（如「返回万事屋」链接），渲染在最左
 * - session     AccountBadge 所需账号信息；缺省为 null 时不渲染账号胶囊与铃铛
 */
export function AppHeader({
  left,
  rightExtra,
  session,
  onLogout,
  onSwitchAccount,
  onFeedback,
  showBell = true,
  containerClass = "max-w-6xl",
}: {
  left?: ReactNode;
  rightExtra?: ReactNode;
  session?: AccountBadgeInfo | null;
  onLogout?: () => void;
  onSwitchAccount?: () => void;
  onFeedback?: () => void;
  showBell?: boolean;
  containerClass?: string;
}) {
  return (
    <header className="store-header glass sticky top-0 z-40 border-b border-line-soft">
      <div className={`mx-auto flex h-14 items-center justify-between px-4 ${containerClass} sm:px-5`}>
        <div className="flex min-w-0 items-center gap-2">
          {left ?? (
            <Link href="/" className="flex items-center" aria-label="万事屋">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/brand-logo.png"
                alt="万事屋"
                width={90}
                height={30}
                className="h-[30px] w-auto shrink-0 object-contain"
              />
            </Link>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {rightExtra}
          {showBell && session && <NotificationBell />}
          <ThemeToggle />
          {session ? (
            <AccountBadge
              info={{
                name: session.name,
                role: session.role,
                isSuperAdmin: session.isSuperAdmin,
                levelName: session.levelName,
                levelSortOrder: session.levelSortOrder,
                levelIconUrl: session.levelIconUrl,
                balance: session.balance,
              }}
              onLogout={onLogout}
              onSwitchAccount={onSwitchAccount}
              onFeedback={onFeedback}
            />
          ) : null}
        </div>
      </div>
    </header>
  );
}