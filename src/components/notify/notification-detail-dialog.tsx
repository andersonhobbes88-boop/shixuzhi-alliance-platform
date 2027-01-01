"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Bell, Coins, Megaphone, MessageSquareWarning, Recycle, Send, ShieldCheck, Trophy, X } from "lucide-react";
import { centerNotify } from "@/components/notify/center-notify";
import { LinkifiedText } from "@/components/notify/linkify";
import type { NotificationItem } from "@/lib/data/notifications";

const TYPE_META: Record<string, { icon: typeof Bell; label: string; tone: string }> = {
  ticket: { icon: MessageSquareWarning, label: "工单", tone: "text-accent" },
  recycle: { icon: Recycle, label: "回收", tone: "text-success" },
  balance: { icon: Coins, label: "资金", tone: "text-warning" },
  level: { icon: Trophy, label: "晋升", tone: "text-accent" },
  account: { icon: ShieldCheck, label: "账号", tone: "text-ink-2" },
  system: { icon: Megaphone, label: "系统", tone: "text-ink-3" },
};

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

/** 单条通知详情弹窗：单击通知放大查看全文 */
export function NotificationDetailDialog({
  item,
  onClose,
  onRead,
}: {
  item: NotificationItem | null;
  onClose: () => void;
  onRead?: (id: number) => void;
}) {
  const router = useRouter();
  const [mounted, setMounted] = useState(false);
  const [replyOpen, setReplyOpen] = useState(false);
  const [replyText, setReplyText] = useState("");
  const [replying, setReplying] = useState(false);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    setMounted(true);
    return () => setMounted(false);
  }, []);

  useEffect(() => {
    setReplyOpen(false);
    setReplyText("");
  }, [item?.id]);

  useEffect(() => {
    if (!item) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [item, onClose]);

  if (!mounted || !item) return null;

  const meta = TYPE_META[item.type] ?? TYPE_META.system;
  const Icon = meta.icon;
  const sevBg = SEVERITY_BG[item.severity] ?? SEVERITY_BG.info;
  const time = new Date(item.createdAt).toLocaleString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
  // 欢迎类等无有效落地页的通知不显示「查看相关内容」（回主页没有意义）
  const hasLink = Boolean(item.link && item.link !== "/");

  const handleRead = async () => {
    if (deleting) return;
    setDeleting(true);
    try {
      const res = await fetch("/api/notifications", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "read", id: item.id }),
      });
      const payload = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) {
        centerNotify({ kind: "err", title: "操作失败", message: payload?.error ?? "请稍后再试" });
        return;
      }
      onRead?.(item.id);
      onClose();
    } finally {
      setDeleting(false);
    }
  };

  const handleReply = async () => {
    const text = replyText.trim();
    if (!text || replying) return;
    setReplying(true);
    try {
      const res = await fetch(`/api/notifications/${item.id}/reply`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: text }),
      });
      const payload = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) {
        centerNotify({ kind: "err", title: "回复发送失败", message: payload?.error ?? "请稍后再试" });
        return;
      }
      centerNotify({
        kind: "ok",
        title: "已发送",
        message: "回复已提交，管理员会尽快处理；后续回复会通过消息通知送达",
        duration: 3600,
      });
      setReplyOpen(false);
      setReplyText("");
    } finally {
      setReplying(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/40 p-4 backdrop-blur-[2px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="通知详情"
    >
      <div
        className="w-[min(92vw,440px)] rounded-card border border-line-soft bg-card p-5 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2">
            <span className={`flex h-7 w-7 items-center justify-center rounded-pill bg-black/[0.05] ${meta.tone}`}>
              <Icon className="h-4 w-4" aria-hidden />
            </span>
            <span className="text-[12px] font-medium text-ink-2">{meta.label}通知</span>
            {item.severity && item.severity !== "info" && (
              <span className={`rounded-pill px-2 py-px text-[11px] font-medium text-ink-2 ${sevBg}`}>
                {SEVERITY_LABEL[item.severity] ?? "普通"}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            className="-mr-1 -mt-1 rounded-full p-1.5 text-ink-3 transition-colors hover:bg-black/[0.05] hover:text-ink"
          >
            <X className="h-4 w-4" aria-hidden />
          </button>
        </div>

        <h3 className="mt-3 text-[15.5px] font-semibold leading-snug text-ink">{item.title}</h3>
        <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11.5px] text-ink-3">
          <span>{time}</span>
          {item.senderName ? (
            <span className="rounded-pill bg-black/[0.05] px-1.5 py-px font-medium text-ink-2">
              来自 {item.senderName}（管理员）
            </span>
          ) : null}
        </p>

        {item.content ? (
          <div className="mt-3 max-h-[40vh] overflow-y-auto rounded-control bg-black/[0.03] p-3">
            <p className="whitespace-pre-wrap text-[13px] leading-relaxed text-ink-2">
              <LinkifiedText text={item.content} />
            </p>
          </div>
        ) : null}

        <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
          <button
            type="button"
            disabled={deleting}
            onClick={handleRead}
            className="rounded-pill border border-line-soft px-3.5 py-1.5 text-[12.5px] font-medium text-ink-2 transition-colors hover:border-accent/50 hover:text-accent disabled:opacity-50"
          >
            {deleting ? "处理中…" : "标记已读"}
          </button>
          {item.senderName && (
            <button
              type="button"
              onClick={() => setReplyOpen((v) => !v)}
              className="rounded-pill border border-line-soft px-3.5 py-1.5 text-[12.5px] font-medium text-ink-2 transition-colors hover:border-accent/40 hover:text-accent"
            >
              {replyOpen ? "收起回复" : "回复消息"}
            </button>
          )}
          {hasLink && (
            <button
              type="button"
              onClick={() => {
                onClose();
                const l = item.link as string;
                if (/^https?:\/\//i.test(l)) {
                  window.open(l, "_blank", "noopener,noreferrer");
                } else {
                  router.push(l);
                }
              }}
              className="rounded-pill bg-accent px-3.5 py-1.5 text-[12.5px] font-medium text-white transition-opacity hover:opacity-90"
            >
              查看相关内容
            </button>
          )}
        </div>

        {replyOpen && (
          <div className="mt-3 border-t border-line-soft pt-3">
            <textarea
              value={replyText}
              onChange={(e) => setReplyText(e.target.value)}
              placeholder={`回复 ${item.senderName ? item.senderName + "（管理员）" : "管理员"}…`}
              rows={3}
              maxLength={1000}
              className="w-full resize-none rounded-control border border-line bg-card px-3 py-2 text-[13px] text-ink placeholder:text-ink-3 focus:border-accent focus:outline-none"
            />
            <div className="mt-1.5 flex items-center justify-between gap-3">
              <span className="text-[11px] text-ink-3">回复将转入工单，双方沟通全程留痕 · {replyText.length}/1000</span>
              <button
                type="button"
                disabled={!replyText.trim() || replying}
                onClick={handleReply}
                className="flex shrink-0 items-center gap-1.5 rounded-pill bg-accent px-4 py-1.5 text-[12.5px] font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-50"
              >
                <Send className="h-3.5 w-3.5" aria-hidden />
                {replying ? "发送中…" : "发送回复"}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
