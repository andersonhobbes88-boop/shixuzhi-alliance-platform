"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  ChevronDown,
  LayoutDashboard,
  Megaphone,
  LogOut,
  MessageCirclePlus,
  RefreshCw,
  ShieldCheck,
  UserRound,
  Wallet,
} from "lucide-react";
import { LevelBadge } from "@/components/shared/level-badge";
import { formatNumber } from "@/lib/format";

export interface AccountBadgeInfo {
  name: string;
  role?: string | null;
  isSuperAdmin?: boolean | null;
  levelName?: string | null;
  levelSortOrder?: number | null;
  levelIconUrl?: string | null;
  balance?: number | null;
}

/**
 * 前后台顶栏共用的账号信息块：
 * 图标 + 昵称 + 等级徽章 + 余额，点击弹出菜单（个人账号信息 / 切换账号 / 退出登录）。
 */
export function AccountBadge({
  info,
  onLogout,
  onSwitchAccount,
  onFeedback,
}: {
  info: AccountBadgeInfo;
  onLogout?: () => void;
  onSwitchAccount?: () => void;
  onFeedback?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);
  const pathname = usePathname();
  // 管理后台入口：仅管理员可见；已在 /admin 内则不再重复显示
  const showAdminEntry = info.role === "admin" && pathname !== "/admin";

  useEffect(() => {
    function onDoc(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, []);

  const hasBalance = typeof info.balance === "number";

  return (
    <div className="account-trigger relative min-w-0" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex items-center gap-1.5 rounded-pill bg-black/[0.05] px-3 py-1.5 transition-colors hover:bg-black/[0.08]"
        aria-label={info.name + "，账号菜单"} aria-haspopup="menu"
        aria-expanded={open}
      >
        {info.role === "admin" ? (
          <ShieldCheck
            className={`h-3.5 w-3.5 shrink-0 ${info.isSuperAdmin === false ? "text-info" : "text-accent"}`}
            aria-hidden
          />
        ) : (
          <UserRound className="h-3.5 w-3.5 shrink-0 text-ink-2" aria-hidden />
        )}
        <span className="max-w-[7rem] truncate text-[12.5px] font-medium text-ink sm:max-w-[9rem]">{info.name}</span>
        {info.levelName && (
          <span className="hidden shrink-0 sm:block">
            <LevelBadge name={info.levelName} sortOrder={info.levelSortOrder ?? undefined} iconUrl={info.levelIconUrl} size="xs" />
          </span>
        )}
        {hasBalance && (
          <span className="hidden shrink-0 items-center gap-1 text-[12px] text-ink-2 md:flex">
            <Wallet className="h-3 w-3" aria-hidden />
            <span className={`num font-medium ${(info.balance ?? 0) < 0 ? "text-danger" : ""}`}>
              {formatNumber(info.balance ?? 0)}
            </span>
          </span>
        )}
        <ChevronDown
          className={`h-3.5 w-3.5 shrink-0 text-ink-2 transition-transform ${open ? "rotate-180" : ""}`}
          aria-hidden
        />
      </button>

      {open && (
        <div
          role="menu"
          className="absolute right-0 top-full z-50 mt-1.5 w-52 max-h-[calc(100dvh-5rem)] overflow-y-auto rounded-control border border-line-soft bg-white p-1 shadow-lg"
        >
          <div className="space-y-1 border-b border-line-soft p-3 text-[13px] [overflow-wrap:anywhere] sm:hidden">
            <p className="font-medium">{info.name}</p>
            {info.levelName && <LevelBadge name={info.levelName} sortOrder={info.levelSortOrder ?? undefined} iconUrl={info.levelIconUrl} size="xs"/>}
          </div>
          <Link
            href="/account"
            role="menuitem"
            onClick={() => setOpen(false)}
            className="flex items-center gap-2 rounded-pill px-3 py-2 text-[13px] font-medium text-ink transition-colors hover:bg-black/5"
          >
            <UserRound className="h-3.5 w-3.5 text-ink-2" aria-hidden />
            个人账号信息
          </Link>
          <Link
            href="/account?tab=promo"
            role="menuitem"
            onClick={() => setOpen(false)}
            className="flex items-center gap-2 rounded-pill px-3 py-2 text-[13px] font-medium text-ink transition-colors hover:bg-black/5"
          >
            <Megaphone className="h-3.5 w-3.5 text-ink-2" aria-hidden />
            我的推广
          </Link>
          {showAdminEntry && (
            <Link
              href="/admin"
              role="menuitem"
              onClick={() => setOpen(false)}
              className="flex items-center gap-2 rounded-pill px-3 py-2 text-[13px] font-medium text-ink transition-colors hover:bg-black/5"
            >
              <LayoutDashboard className="h-3.5 w-3.5 text-ink-2" aria-hidden />
              管理员后台
            </Link>
          )}
          {onFeedback && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                onFeedback();
              }}
              className="flex w-full items-center gap-2 rounded-pill px-3 py-2 text-[13px] font-medium text-ink transition-colors hover:bg-black/5"
            >
              <MessageCirclePlus className="h-3.5 w-3.5 text-ink-2" aria-hidden />
              问题反馈
            </button>
          )}
          {onSwitchAccount && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                onSwitchAccount();
              }}
              className="flex w-full items-center gap-2 rounded-pill px-3 py-2 text-left text-[13px] font-medium text-ink transition-colors hover:bg-black/5"
            >
              <RefreshCw className="h-3.5 w-3.5 text-ink-2" aria-hidden />
              切换账号
            </button>
          )}
          {onLogout && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                onLogout();
              }}
              className="flex w-full items-center gap-2 rounded-pill px-3 py-2 text-left text-[13px] font-medium text-danger transition-colors hover:bg-danger/10"
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden />
              退出登录
            </button>
          )}
        </div>
      )}
    </div>
  );
}
