"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Bell, BellRing, CheckCheck, Coins, Megaphone, MessageSquareWarning, Recycle, ShieldCheck, Trophy } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ScrollArea } from "@/components/ui/scroll-area";
import { formatNumber } from "@/lib/format";
import type { NotificationItem } from "@/lib/data/notifications";
import { NotificationDetailDialog } from "@/components/notify/notification-detail-dialog";
import { centerToast } from "@/components/notify/center-toast";
import {
  browserNotifyNewItems,
  browserNotifyState,
  disableBrowserNotify,
  enableBrowserNotify,
  markBrowserNotifySeen,
  type BrowserNotifyState,
} from "@/lib/browser-notify";

const POLL_MS = 30_000;

const TYPE_META: Record<string, { icon: typeof Bell; label: string; tone: string }> = {
  ticket: { icon: MessageSquareWarning, label: "工单", tone: "text-accent" },
  recycle: { icon: Recycle, label: "回收", tone: "text-success" },
  balance: { icon: Coins, label: "资金", tone: "text-warning" },
  level: { icon: Trophy, label: "晋升", tone: "text-accent" },
  account: { icon: ShieldCheck, label: "账号", tone: "text-ink-2" },
  system: { icon: Megaphone, label: "系统", tone: "text-ink-3" },
};

/** 重要程度 → 底色（未读卡与图标底） */
export const SEVERITY_BG: Record<string, string> = {
  info: "bg-accent-soft",
  important: "bg-warning/10",
  urgent: "bg-danger/10",
};

export const SEVERITY_LABEL: Record<string, string> = {
  info: "普通",
  important: "重要",
  urgent: "紧急",
};

function timeAgo(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const m = Math.floor(diff / 60_000);
  if (m < 1) return "刚刚";
  if (m < 60) return `${m} 分钟前`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} 小时前`;
  const d = Math.floor(h / 24);
  if (d < 30) return `${d} 天前`;
  return new Date(iso).toLocaleDateString("zh-CN");
}

export function NotificationBell() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [unread, setUnread] = useState(0);
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [detail, setDetail] = useState<NotificationItem | null>(null);
  const [flash, setFlash] = useState(false);
  const [bnState, setBnState] = useState<BrowserNotifyState>("off");
  const aliveRef = useRef(true);
  const clickTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prevUnreadRef = useRef<number | null>(null);
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const triggerFlash = useCallback(() => {
    setFlash(true);
    if (flashTimer.current) clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setFlash(false), 3600);
  }, []);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  const refreshCount = useCallback(async () => {
    try {
      // 拉轻量列表（同时拿未读数与最新条目）：页面后台时用于弹浏览器通知
      const res = await fetch("/api/notifications?limit=8", { cache: "no-store" });
      if (!res.ok) return;
      const j = await res.json();
      if (aliveRef.current && typeof j?.data?.unread === "number") {
        const next = j.data.unread as number;
        const prev = prevUnreadRef.current;
        if (prev !== null && next > prev) {
          if (document.visibilityState === "visible") triggerFlash();
          browserNotifyNewItems(Array.isArray(j?.data?.items) ? j.data.items : []);
        }
        prevUnreadRef.current = next;
        setUnread(next);
      }
    } catch {
      // 轮询失败静默
    }
  }, [triggerFlash]);

  const loadList = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/notifications?limit=20", { cache: "no-store" });
      const j = await res.json();
      if (aliveRef.current && res.ok) {
        setItems(Array.isArray(j?.data?.items) ? j.data.items : []);
        if (typeof j?.data?.unread === "number") {
          prevUnreadRef.current = j.data.unread as number;
          setUnread(j.data.unread);
        }
      }
    } catch {
      // 静默
    } finally {
      if (aliveRef.current) setLoading(false);
    }
  }, []);

  // 轮询 + 页面切回立即刷新；页面后台时降频轮询（浏览器通知依赖后台发现新通知）
  useEffect(() => {
    void refreshCount();
    let hiddenTicks = 0;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") {
        void refreshCount();
        return;
      }
      hiddenTicks += 1;
      if (hiddenTicks % 2 === 0) void refreshCount(); // 后台约 60s 一次
    }, POLL_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") void refreshCount();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [refreshCount]);

  // 浏览器通知开关状态同步
  useEffect(() => {
    setBnState(browserNotifyState());
  }, []);

  const handleToggleBrowserNotify = useCallback(async () => {
    const current = browserNotifyState();
    if (current === "on") {
      disableBrowserNotify();
      setBnState("off");
      centerToast({ kind: "info", message: "已关闭浏览器通知" });
      return;
    }
    if (current === "unsupported") {
      centerToast({ kind: "warn", message: "当前浏览器不支持网页通知" });
      return;
    }
    if (current === "denied") {
      centerToast({ kind: "warn", message: "通知权限已被拒绝，请在浏览器地址栏的站点设置中允许通知" });
      return;
    }
    const r = await enableBrowserNotify();
    if (!r.ok) {
      setBnState("denied");
      centerToast({ kind: "warn", message: "通知权限已被拒绝，请在浏览器设置中允许后重试" });
      return;
    }
    setBnState("on");
    // 以当前最新通知初始化已见游标，避免开启瞬间弹出历史通知
    try {
      const res = await fetch("/api/notifications?limit=1", { cache: "no-store" });
      const j = await res.json();
      const maxId = (Array.isArray(j?.data?.items) ? j.data.items[0]?.id : 0) || 0;
      markBrowserNotifySeen(maxId);
    } catch {
      // 静默
    }
    centerToast({ kind: "ok", message: "浏览器通知已开启，页面在后台时将提醒新消息" });
  }, []);

  const handleOpen = (next: boolean) => {
    setOpen(next);
    if (next) void loadList();
  };

  const markAll = async () => {
    try {
      await fetch("/api/notifications", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "read", all: true }),
      });
    } catch {
      // 静默
    }
    setItems((prev) => prev.map((it) => ({ ...it, isRead: true })));
    setUnread(0);
  };

  const markRead = async (it: NotificationItem) => {
    if (it.isRead) return;
    setItems((prev) => prev.map((x) => (x.id === it.id ? { ...x, isRead: true } : x)));
    setUnread((u) => Math.max(0, u - 1));
    try {
      await fetch("/api/notifications", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "read", id: it.id }),
      });
    } catch {
      // 静默
    }
  };

  // 单击：弹出详情放大查看（延时区分双击）；双击：直接进入个人中心消息通知
  const handleClick = (it: NotificationItem) => {
    if (clickTimer.current) return;
    clickTimer.current = setTimeout(() => {
      clickTimer.current = null;
      void markRead(it);
      setOpen(false);
      setDetail(it);
    }, 260);
  };

  const handleDoubleClick = () => {
    if (clickTimer.current) {
      clearTimeout(clickTimer.current);
      clickTimer.current = null;
    }
    setOpen(false);
    router.push("/account?tab=notifications");
  };

  return (
    <>
      <Popover open={open} onOpenChange={handleOpen}>
      <PopoverTrigger asChild>
        <span className="relative inline-flex">
          {flash && (
            <span className="pointer-events-none absolute right-0 top-full z-50 mt-1.5 flex animate-pulse items-center gap-1.5 whitespace-nowrap rounded-card border border-danger/30 bg-danger/10 px-2.5 py-1.5 text-[12px] font-medium text-danger shadow-sm">
              <Bell className="h-3.5 w-3.5" /> 收到新的消息提醒，请查看
            </span>
          )}
          <button
            type="button"
            aria-label={`消息通知${unread > 0 ? `（${unread} 条未读）` : ""}`}
            className={`relative rounded-full p-2 text-ink-2 transition-colors hover:bg-black/[0.06] hover:text-ink ${flash ? "animate-bounce text-danger" : ""}`}
          >
            <Bell className="h-[18px] w-[18px]" />
            {unread > 0 && (
              <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 animate-pulse items-center justify-center rounded-full bg-danger px-1 text-[10px] font-semibold leading-none text-white">
                {unread > 99 ? "99+" : formatNumber(unread)}
              </span>
            )}
          </button>
        </span>
      </PopoverTrigger>
      <PopoverContent align="end" sideOffset={10} className="w-[min(340px,calc(100vw-24px))] max-h-[75dvh] overflow-y-auto p-0">
        <div className="flex items-center justify-between border-b border-line-soft px-4 py-3">
          <p className="text-[13px] font-semibold text-ink">消息通知</p>
          <button
            type="button"
            onClick={markAll}
            disabled={unread === 0}
            className="flex items-center gap-1 text-[12px] text-ink-3 transition-colors hover:text-accent disabled:cursor-not-allowed disabled:opacity-40"
          >
            <CheckCheck className="h-3.5 w-3.5" />
            全部已读
          </button>
        </div>
        <ScrollArea className="h-[320px]">
          {loading ? (
            <p className="py-10 text-center text-[13px] text-ink-3">加载中…</p>
          ) : items.length === 0 ? (
            <div className="flex flex-col items-center gap-2 py-10 text-center">
              <Bell className="h-6 w-6 text-line" />
              <p className="text-[13px] text-ink-3">暂无通知</p>
            </div>
          ) : (
            <div className="flex flex-col">
              {items.map((it) => {
                const meta = TYPE_META[it.type] ?? TYPE_META.system;
                const Icon = meta.icon;
                const sevBg = SEVERITY_BG[it.severity] ?? SEVERITY_BG.info;
                return (
                  <button
                    key={it.id}
                    type="button"
                    onClick={() => handleClick(it)}
                    onDoubleClick={handleDoubleClick}
                    title="单击放大查看，双击进入消息中心"
                    className={`flex items-start gap-2.5 px-4 py-3 text-left transition-colors hover:bg-black/[0.03] ${
                      it.isRead ? "" : sevBg
                    } ${!it.isRead && it.severity === "urgent" ? "border-l-2 border-l-danger" : ""}`}
                  >
                    <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${!it.isRead && it.severity === "urgent" ? "text-danger" : meta.tone}`} />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5">
                        <span className={`text-[13px] leading-snug ${it.isRead ? "text-ink-2" : "font-medium text-ink"} ${!it.isRead && it.severity === "urgent" ? "text-danger" : ""}`}>
                          {it.title}
                        </span>
                        {!it.isRead && it.severity === "urgent" && (
                          <span className="shrink-0 rounded-pill bg-danger px-1.5 py-px text-[10px] font-semibold leading-[1.4] text-white">紧急</span>
                        )}
                        {!it.isRead && it.severity !== "urgent" && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-danger" />}
                      </span>
                      {it.content && (
                        <span className="mt-0.5 block truncate text-[12px] text-ink-3">{it.content}</span>
                      )}
                      <span className="mt-0.5 flex items-center gap-1.5 text-[11px] text-ink-3/70">
                        {it.senderName ? (
                          <span className="rounded-pill bg-black/[0.05] px-1.5 py-px font-medium text-ink-2">
                            来自 {it.senderName}
                          </span>
                        ) : null}
                        {timeAgo(it.createdAt)}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </ScrollArea>
        <button
          type="button"
          onClick={() => void handleToggleBrowserNotify()}
          className="flex w-full items-center gap-2 border-t border-line-soft px-3.5 py-2.5 text-[12px] text-ink-2 transition-colors hover:bg-black/[0.03]"
          title="开启后，页面在后台时收到新通知会弹出系统级浏览器通知"
        >
          <BellRing className={`h-4 w-4 shrink-0 ${bnState === "on" ? "text-success" : "text-ink-3"}`} />
          <span className="flex-1 text-left">浏览器通知</span>
          <span
            className={`shrink-0 rounded-pill px-1.5 py-px text-[11px] font-medium ${
              bnState === "on" ? "bg-success/10 text-success" : "bg-black/[0.05] text-ink-3"
            }`}
          >
            {bnState === "on" ? "已开启" : bnState === "denied" ? "权限被拒" : bnState === "unsupported" ? "不支持" : "未开启"}
          </span>
        </button>
        <button
          type="button"
          onClick={() => {
            setOpen(false);
            router.push("/account?tab=notifications");
          }}
          className="w-full border-t border-line-soft py-2.5 text-center text-[12px] text-ink-3 transition-colors hover:bg-black/[0.03] hover:text-ink"
        >
          查看全部通知
        </button>
      </PopoverContent>
      </Popover>
      <NotificationDetailDialog
        item={detail}
        onClose={() => setDetail(null)}
        onRead={(id) => {
          setItems((prev) => prev.map((x) => (x.id === id ? { ...x, isRead: true } : x)));
          setUnread((u) => (detail && !detail.isRead ? Math.max(0, u - 1) : u));
          setDetail(null);
          void refreshCount();
        }}
      />
    </>
  );
}
