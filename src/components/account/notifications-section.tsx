"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Bell,
  BellRing,
  CheckCheck,
  Loader2,
  Megaphone,
  Recycle,
  Ticket,
  Trash2,
  TrendingUp,
  UserCog,
  Wallet,
} from "lucide-react";
import { centerNotify } from "@/components/notify/center-notify";
import { centerToast } from "@/components/notify/center-toast";
import { NotificationDetailDialog } from "@/components/notify/notification-detail-dialog";
import { confirmDialog } from "@/components/ui/confirm-dialog";
import {
  browserNotifyState,
  disableBrowserNotify,
  enableBrowserNotify,
  markBrowserNotifySeen,
  type BrowserNotifyState,
} from "@/lib/browser-notify";
import type {
  NotificationItem,
  NotificationSeverity,
  NotificationType,
} from "@/lib/data/notifications";

type NotificationRow = {
  id: number;
  type: NotificationType;
  title: string;
  content: string;
  link: string | null;
  isRead: boolean;
  createdAt: string;
  severity: NotificationSeverity;
  senderName: string | null;
};

const TYPE_META: Record<string, { label: string; icon: typeof Bell; cls: string }> = {
  ticket: { label: "工单", icon: Ticket, cls: "bg-accent/12 text-accent" },
  recycle: { label: "材料回收", icon: Recycle, cls: "bg-success/12 text-success" },
  balance: { label: "资金", icon: Wallet, cls: "bg-info/12 text-info" },
  level: { label: "等级", icon: TrendingUp, cls: "bg-warning/12 text-warning" },
  account: { label: "账号", icon: UserCog, cls: "bg-danger/12 text-danger" },
  system: { label: "系统", icon: Megaphone, cls: "bg-ink/10 text-ink-2" },
};

const SEVERITY_CLS: Record<string, string> = {
  urgent: "border-danger/30 bg-danger/6",
  important: "border-warning/30 bg-warning/6",
  info: "border-line-soft bg-surface-1",
};

const fmtTime = (iso: string) =>
  new Date(iso).toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });

/** 会员消息通知版块：点击查看详情（弹窗内跳转）+ 批量管理（勾选已读/删除） */
export function NotificationsSection({ onChanged }: { onChanged?: () => void }) {
  const [items, setItems] = useState<NotificationRow[] | null>(null);
  const [filter, setFilter] = useState<"all" | "unread">("all");
  const [typeFilter, setTypeFilter] = useState("all");
  const [batchMode, setBatchMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [detail, setDetail] = useState<NotificationItem | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch("/api/notifications?limit=50");
    if (!res.ok) {
      setItems([]);
      return;
    }
    const payload = (await res.json().catch(() => null)) as {
      data?: { items?: NotificationRow[] };
    } | null;
    setItems(payload?.data?.items ?? []);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const markRead = useCallback(async (id: number) => {
    const res = await fetch("/api/notifications", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "read", id }),
    });
    if (res.ok) {
      setItems((prev) => prev?.map((x) => (x.id === id ? { ...x, isRead: true } : x)) ?? null);
    }
  }, []);

  const shown = useMemo(() => {
    if (!items) return [];
    return items.filter(
      (n) => (filter === "all" || !n.isRead) && (typeFilter === "all" || n.type === typeFilter)
    );
  }, [items, filter, typeFilter]);

  const selectedCount = selectedIds.size;
  const allShownSelected = shown.length > 0 && shown.every((n) => selectedIds.has(n.id));

  // 浏览器通知开关
  const [bnState, setBnState] = useState<BrowserNotifyState>("off");
  useEffect(() => {
    setBnState(browserNotifyState());
  }, []);

  const toggleBrowserNotify = async () => {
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
      const payload = (await res.json().catch(() => null)) as { data?: { items?: Array<{ id: number }> } } | null;
      markBrowserNotifySeen(payload?.data?.items?.[0]?.id ?? 0);
    } catch {
      // 静默
    }
    centerToast({ kind: "ok", message: "浏览器通知已开启，页面在后台时将提醒新消息" });
  };

  const toggleSel = (id: number) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleAllShown = () => {
    setSelectedIds(allShownSelected ? new Set() : new Set(shown.map((n) => n.id)));
  };

  const exitBatch = () => {
    setBatchMode(false);
    setSelectedIds(new Set());
  };

  /** 单条删除（红底确认） */
  const removeOne = async (n: NotificationRow) => {
    const ok = await confirmDialog({
      title: "删除通知",
      description: `确定删除「${n.title}」？\n删除后不可恢复。`,
      actionText: "删除",
      danger: true,
    });
    if (!ok) return;
    setBusy(true);
    try {
      const res = await fetch("/api/notifications", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "delete", id: n.id }),
      });
      const payload = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) {
        centerToast({ kind: "err", message: payload?.error ?? "删除失败" });
        return;
      }
      setItems((prev) => prev?.filter((x) => x.id !== n.id) ?? null);
      centerToast({ kind: "ok", message: "通知已删除" });
      onChanged?.();
    } finally {
      setBusy(false);
    }
  };

  /** 批量删除所选 */
  const deleteSelected = async () => {
    const ids = [...selectedIds];
    if (ids.length === 0 || busy) return;
    const ok = await confirmDialog({
      title: "批量删除通知",
      description: `确定删除所选 ${ids.length} 条通知？\n删除后不可恢复。`,
      actionText: "删除",
      danger: true,
    });
    if (!ok) return;
    setBusy(true);
    try {
      const res = await fetch("/api/notifications", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "delete", ids }),
      });
      const payload = (await res.json().catch(() => null)) as
        | { error?: string; data?: { deleted?: number } }
        | null;
      if (!res.ok) {
        centerToast({ kind: "err", message: payload?.error ?? "删除失败" });
        return;
      }
      const n = payload?.data?.deleted ?? ids.length;
      setItems((prev) => prev?.filter((x) => !selectedIds.has(x.id)) ?? null);
      setSelectedIds(new Set());
      centerToast({ kind: "ok", message: `已删除 ${n} 条通知` });
      onChanged?.();
    } finally {
      setBusy(false);
    }
  };

  /** 批量标记所选为已读 */
  const readSelected = async () => {
    const ids = [...selectedIds];
    if (ids.length === 0 || busy) return;
    setBusy(true);
    try {
      const res = await fetch("/api/notifications", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "read", ids }),
      });
      const payload = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) {
        centerToast({ kind: "err", message: payload?.error ?? "操作失败" });
        return;
      }
      setItems(
        (prev) => prev?.map((x) => (selectedIds.has(x.id) ? { ...x, isRead: true } : x)) ?? null
      );
      centerToast({ kind: "ok", message: `已将 ${ids.length} 条通知标记为已读` });
      onChanged?.();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="card p-4 sm:p-5">
      {/* 头部：标题 + 工具条 */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-[15px] font-semibold text-ink">
          <Bell className="size-4 text-accent" />
          消息通知
        </h3>
        <div className="flex flex-wrap items-center gap-1.5">
          {batchMode ? (
            <>
              <button
                type="button"
                onClick={toggleAllShown}
                disabled={shown.length === 0}
                className="rounded-full border border-line px-2.5 py-1 text-[11px] text-ink-2 transition hover:bg-ink/5 disabled:opacity-40"
              >
                {allShownSelected ? "取消全选" : "全选"}
              </button>
              <button
                type="button"
                onClick={() => void readSelected()}
                disabled={selectedCount === 0 || busy}
                className="inline-flex items-center gap-1 rounded-full border border-line px-2.5 py-1 text-[11px] text-ink-2 transition hover:bg-ink/5 disabled:opacity-40"
              >
                <CheckCheck className="size-3.5" />
                标记已读（{selectedCount}）
              </button>
              <button
                type="button"
                onClick={() => void deleteSelected()}
                disabled={selectedCount === 0 || busy}
                className="inline-flex items-center gap-1 rounded-full border border-danger/30 px-2.5 py-1 text-[11px] text-danger transition hover:bg-danger/10 disabled:opacity-40"
              >
                <Trash2 className="size-3.5" />
                删除所选（{selectedCount}）
              </button>
              <button
                type="button"
                onClick={exitBatch}
                className="rounded-full border border-line px-2.5 py-1 text-[11px] text-ink-3 transition hover:bg-ink/5"
              >
                退出批量
              </button>
            </>
          ) : (
            <>
              <div className="flex rounded-full border border-line p-0.5">
                {(["all", "unread"] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setFilter(f)}
                    className={`rounded-full px-2.5 py-0.5 text-[11px] transition ${
                      filter === f ? "bg-accent text-white" : "text-ink-3 hover:text-ink-2"
                    }`}
                  >
                    {f === "all" ? "全部" : "未读"}
                  </button>
                ))}
              </div>
              <select
                value={typeFilter}
                onChange={(e) => setTypeFilter(e.target.value)}
                className="rounded-full border border-line bg-transparent px-2 py-1 text-[11px] text-ink-2 focus:outline-none"
                aria-label="按类型筛选"
              >
                <option value="all">全部类型</option>
                {Object.entries(TYPE_META).map(([k, m]) => (
                  <option key={k} value={k}>
                    {m.label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => {
                  if (busy) return;
                  setBusy(true);
                  void (async () => {
                    try {
                      const res = await fetch("/api/notifications", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ action: "read", all: true }),
                      });
                      if (res.ok) {
                        setItems((prev) => prev?.map((x) => ({ ...x, isRead: true })) ?? null);
                        centerNotify({
                          kind: "ok",
                          title: "已全部标记",
                          message: "全部通知已标记为已读",
                        });
                        onChanged?.();
                      } else {
                        centerNotify({ kind: "err", title: "操作失败", message: "请稍后再试" });
                      }
                    } finally {
                      setBusy(false);
                    }
                  })();
                }}
                disabled={busy}
                className="rounded-full border border-line px-2.5 py-1 text-[11px] text-ink-2 transition hover:bg-ink/5 disabled:opacity-40"
              >
                全部已读
              </button>
              <button
                type="button"
                onClick={() => {
                  setBatchMode(true);
                  setSelectedIds(new Set());
                }}
                className="rounded-full border border-line px-2.5 py-1 text-[11px] text-ink-2 transition hover:bg-ink/5"
              >
                批量管理
              </button>
            </>
          )}
        </div>
      </div>

      {/* 浏览器通知开关 */}
      <div className="mt-3 flex items-center gap-2.5 rounded-lg border border-line-soft bg-surface-1 px-3.5 py-2.5">
        <BellRing className={`size-4 shrink-0 ${bnState === "on" ? "text-success" : "text-ink-3"}`} />
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-medium leading-snug text-ink">浏览器通知</p>
          <p className="mt-0.5 text-[11px] leading-relaxed text-ink-3">
            {bnState === "on"
              ? "已开启：页面在后台时，收到新通知会弹出系统通知，点击可直接跳转"
              : bnState === "denied"
                ? "通知权限已被浏览器拒绝，需在浏览器站点设置中允许后重试"
                : bnState === "unsupported"
                  ? "当前浏览器不支持网页通知（iOS 需将网站添加到主屏幕后使用）"
                  : "开启后，页面在后台时收到的新通知会以系统通知弹出提醒"}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void toggleBrowserNotify()}
          disabled={bnState === "unsupported"}
          className={`shrink-0 rounded-full px-3 py-1 text-[11px] font-medium transition disabled:opacity-40 ${
            bnState === "on"
              ? "border border-line text-ink-3 hover:bg-ink/5"
              : "bg-accent text-white hover:opacity-90"
          }`}
        >
          {bnState === "on" ? "关闭" : bnState === "denied" ? "重新开启" : "开启"}
        </button>
      </div>

      {/* 列表 */}
      {items === null ? (
        <div className="flex items-center justify-center py-10 text-ink-3">
          <Loader2 className="size-5 animate-spin" />
        </div>
      ) : shown.length === 0 ? (
        <p className="py-10 text-center text-[13px] text-ink-3">
          {filter === "unread" ? "没有未读通知" : "暂无通知"}
        </p>
      ) : (
        <div className="mt-3 space-y-2">
          {shown.map((n) => {
            const meta = TYPE_META[n.type] ?? TYPE_META.system;
            const Icon = meta.icon;
            const sevCls = SEVERITY_CLS[n.severity] ?? SEVERITY_CLS.info;
            const selected = selectedIds.has(n.id);
            return (
              <div
                key={n.id}
                role="button"
                tabIndex={0}
                onClick={() => {
                  if (batchMode) {
                    toggleSel(n.id);
                    return;
                  }
                  void markRead(n.id);
                  setDetail({ ...n, link: n.link ?? "" });
                }}
                onKeyDown={(e) => {
                  if (e.key !== "Enter" && e.key !== " ") return;
                  e.preventDefault();
                  if (batchMode) toggleSel(n.id);
                }}
                className={`flex w-full cursor-pointer items-start gap-2.5 rounded-lg border px-3.5 py-3 text-left transition-colors ${
                  selected ? "border-accent/50 bg-accent/8" : sevCls
                } ${n.isRead ? "opacity-75" : ""}`}
              >
                {batchMode && (
                  <input
                    type="checkbox"
                    checked={selected}
                    onChange={() => toggleSel(n.id)}
                    onClick={(e) => e.stopPropagation()}
                    className="mt-1 accent-accent"
                    aria-label={`选择通知：${n.title}`}
                  />
                )}
                <span
                  className={`mt-0.5 grid size-7 shrink-0 place-items-center rounded-lg ${meta.cls}`}
                >
                  <Icon className="size-3.5" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5">
                    <span
                      className={`truncate text-[13.5px] ${
                        n.isRead ? "font-normal text-ink-2" : "font-semibold text-ink"
                      }`}
                    >
                      {n.title}
                    </span>
                    <span className="shrink-0 rounded-full bg-ink/6 px-1.5 text-[10px] text-ink-3">
                      {meta.label}
                    </span>
                    {!n.isRead && <span className="size-1.5 shrink-0 rounded-full bg-accent" />}
                  </span>
                  <span className="mt-0.5 line-clamp-2 block whitespace-pre-wrap text-[12px] leading-relaxed text-ink-3">
                    {n.content}
                  </span>
                  <span className="mt-1 block text-[10.5px] text-ink-3/70">
                    {fmtTime(n.createdAt)}
                    {n.senderName ? ` · 来自 ${n.senderName}` : ""}
                  </span>
                </span>
                {!batchMode && (
                  <button
                    type="button"
                    aria-label="删除该通知"
                    title="删除该通知"
                    onClick={(e) => {
                      e.stopPropagation();
                      void removeOne(n);
                    }}
                    className="mt-0.5 shrink-0 rounded-pill p-1.5 text-ink-3 transition hover:bg-danger/10 hover:text-danger"
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* 详情弹窗（与铃铛一致；跳转统一在弹窗「查看相关内容」完成，外链新标签打开） */}
      <NotificationDetailDialog
        item={detail}
        onClose={() => setDetail(null)}
        onRead={(id) => {
          setItems((prev) => prev?.map((x) => (x.id === id ? { ...x, isRead: true } : x)) ?? null);
          onChanged?.();
        }}
      />
    </div>
  );
}
