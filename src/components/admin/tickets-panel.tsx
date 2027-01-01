"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { centerNotify } from "@/components/notify/center-notify";
import { BroadcastPanel } from "@/components/admin/broadcast-panel";
import { TICKET_CATEGORIES, TICKET_CATEGORY_LABELS, TICKET_STATUSES, TICKET_STATUS_LABELS, ticketNo } from "@/lib/ticket-shared";
import type { TicketCategory, TicketStatus } from "@/lib/ticket-shared";
import { FileDropInput } from "@/components/ui/file-drop-input";

function fmt(ts: string): string {
  const d = new Date(ts);
  return Number.isNaN(d.getTime()) ? ts : d.toLocaleString("zh-CN", { hour12: false });
}

interface TicketRow {
  id: number;
  member_id: number | null;
  member_name: string;
  contact: string;
  category: string;
  title: string;
  content: string;
  images: string[];
  status: string;
  handled_by_name: string;
  created_at: string;
  updated_at: string;
}

interface ReplyRow {
  id: number;
  sender: string;
  sender_name: string;
  content: string;
  image_url: string | null;
  created_at: string;
}

export function TicketsPanel({ adminId }: { adminId: number }) {
  const [mode, setMode] = useState<"tickets" | "broadcast">("tickets");
  const [status, setStatus] = useState("all");
  const [items, setItems] = useState<TicketRow[]>([]);
  const [unread, setUnread] = useState<Record<number, number>>({});
  const [loading, setLoading] = useState(false);
  const [openId, setOpenId] = useState<number | null>(null);
  const [replies, setReplies] = useState<ReplyRow[]>([]);
  const [detail, setDetail] = useState<TicketRow | null>(null);
  const [replyText, setReplyText] = useState("");
  const [replyImage, setReplyImage] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = status === "all" ? "" : `&status=${status}`;
      const res = await fetch(`/api/tickets?scope=all${qs}`, { cache: "no-store" });
      const payload = await res.json();
      if (res.ok) {
        const d = (payload.data ?? {}) as { tickets?: TicketRow[]; unread?: Record<number, number> };
        setItems(d.tickets ?? []);
        setUnread(d.unread ?? {});
      } else {
        centerNotify({ kind: "err", title: "加载失败", message: payload.error ?? "请稍后重试" });
      }
    } finally {
      setLoading(false);
    }
  }, [status]);

  useEffect(() => {
    void load();
  }, [load]);

  const openDetail = useCallback(async (id: number) => {
    const res = await fetch(`/api/tickets/${id}`, { cache: "no-store" });
    const payload = await res.json();
    if (!res.ok) {
      centerNotify({ kind: "err", title: "加载失败", message: payload.error ?? "请稍后重试" });
      return;
    }
    setDetail((payload.data.ticket ?? null) as TicketRow | null);
    setReplies((payload.data.replies ?? []) as ReplyRow[]);
    setOpenId(id);
    setUnread((prev) => ({ ...prev, [id]: 0 }));
  }, []);

  const sendReply = useCallback(
    async (nextStatus?: string) => {
      if (!openId) return;
      if (!replyText.trim() && !replyImage) {
        centerNotify({ kind: "warn", title: "内容为空", message: "请填写回复内容或附带截图" });
        return;
      }
      setSending(true);
      try {
        const res = await fetch(`/api/tickets/${openId}/replies`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            content: replyText.trim(),
            imageUrl: replyImage,
            ...(nextStatus ? { status: nextStatus } : {}),
          }),
        });
        const payload = await res.json();
        if (!res.ok) {
          centerNotify({ kind: "err", title: "回复失败", message: payload.error ?? "请稍后重试" });
          return;
        }
        centerNotify({ kind: "ok", title: "已回复", message: "已通知会员处理进展" });
        setReplyText("");
        setReplyImage(null);
        await openDetail(openId);
        void load();
      } finally {
        setSending(false);
      }
    },
    [openId, replyText, replyImage, openDetail, load],
  );

  const changeStatus = useCallback(
    async (next: string) => {
      if (!openId) return;
      const res = await fetch(`/api/tickets/${openId}/status`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: next }),
      });
      const payload = await res.json();
      if (!res.ok) {
        centerNotify({ kind: "err", title: "更新失败", message: payload.error ?? "请稍后重试" });
        return;
      }
      centerNotify({ kind: "ok", title: "状态已更新", message: TICKET_STATUS_LABELS[next as TicketStatus] ?? next });
      await openDetail(openId);
      void load();
    },
    [openId, openDetail, load],
  );

  const statusCount = useMemo(() => {
    const map: Record<string, number> = { all: items.length };
    for (const t of items) map[t.status] = (map[t.status] ?? 0) + 1;
    return map;
  }, [items]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <button
          onClick={() => setMode("tickets")}
          className={`h-8 rounded-full border px-3.5 text-sm transition-colors ${
            mode === "tickets"
              ? "border-accent bg-accent text-accent-fg"
              : "border-line text-ink-2 hover:text-ink"
          }`}
        >
          工单处理
        </button>
        <button
          onClick={() => setMode("broadcast")}
          className={`h-8 rounded-full border px-3.5 text-sm transition-colors ${
            mode === "broadcast"
              ? "border-accent bg-accent text-accent-fg"
              : "border-line text-ink-2 hover:text-ink"
          }`}
        >
          发送通知
        </button>
        {mode === "tickets" && (
          <>
            {([{ value: "all" as const, label: "全部" }, ...TICKET_STATUSES.map((v) => ({ value: v, label: TICKET_STATUS_LABELS[v] }))]).map((s) => (
              <button
                key={s.value}
                onClick={() => setStatus(s.value)}
                className={`h-8 rounded-full border px-3 text-sm transition-colors ${
                  status === s.value
                    ? "border-accent bg-accent text-accent-fg"
                    : "border-line text-ink-2 hover:text-ink"
                }`}
              >
                {s.label}
              </button>
            ))}
            <span className="ml-auto text-xs text-ink-3">
              {loading ? "加载中..." : `共 ${statusCount[status] ?? items.length} 条`}
            </span>
          </>
        )}
      </div>

      {mode === "broadcast" ? (
        <BroadcastPanel />
      ) : (
      <>
      <div className="overflow-x-auto overflow-hidden rounded-xl border border-line">
        <table className="w-full min-w-[640px] text-sm">
          <thead className="bg-line-soft/50 text-left text-xs text-ink-3">
            <tr>
              <th className="px-3 py-2 font-normal">工单号</th>
              <th className="px-3 py-2 font-normal">标题</th>
              <th className="px-3 py-2 font-normal">提交人</th>
              <th className="px-3 py-2 font-normal">类别</th>
              <th className="px-3 py-2 font-normal">状态</th>
              <th className="px-3 py-2 font-normal">提交时间</th>
              <th className="px-3 py-2 font-normal" />
            </tr>
          </thead>
          <tbody>
            {items.length === 0 && !loading ? (
              <tr>
                <td colSpan={7} className="px-3 py-10 text-center text-ink-3">
                  暂无工单
                </td>
              </tr>
            ) : null}
            {items.map((t) => (
              <tr
                key={t.id}
                className={`cursor-pointer border-t border-line transition-colors hover:bg-line-soft/50 ${
                  openId === t.id ? "bg-line-soft/50" : ""
                }`}
                onClick={() => void openDetail(t.id)}
              >
                <td className="px-3 py-2 font-mono text-xs text-ink-2">{ticketNo(t.id)}</td>
                <td className="max-w-[280px] truncate px-3 py-2">
                  {t.title}
                  {unread[t.id] ? (
                    <span className="ml-2 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-danger px-1 text-[10px] text-white">
                      {unread[t.id]}
                    </span>
                  ) : null}
                </td>
                <td className="px-3 py-2 text-ink-2">
                  {t.member_name || "游客"}
                  {t.contact ? <span className="ml-1 text-xs text-ink-3">（{t.contact}）</span> : null}
                </td>
                <td className="px-3 py-2 text-ink-2">
                  {TICKET_CATEGORY_LABELS[t.category as keyof typeof TICKET_CATEGORY_LABELS] ?? t.category}
                </td>
                <td className="px-3 py-2">
                  <span className="text-xs">{TICKET_STATUS_LABELS[t.status as keyof typeof TICKET_STATUS_LABELS] ?? t.status}</span>
                </td>
                <td className="px-3 py-2 text-xs text-ink-3">{fmt(t.created_at)}</td>
                <td className="px-3 py-2 text-right text-xs text-ink-3">
                  {t.handled_by_name || "-"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {openId && detail ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4" onClick={() => setOpenId(null)}>
          <div
            className="max-h-[86vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-line bg-card p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs text-ink-3">{ticketNo(detail.id)}</span>
                  <span className="text-xs text-ink-3">{TICKET_STATUS_LABELS[detail.status as TicketStatus] ?? detail.status}</span>
                </div>
                <h3 className="mt-1 text-lg font-semibold text-ink">{detail.title}</h3>
                <p className="mt-0.5 text-xs text-ink-3">
                  {detail.member_name || "游客"}（{detail.contact || "未留联系方式"}） ·{" "}
                  {TICKET_CATEGORY_LABELS[detail.category as keyof typeof TICKET_CATEGORY_LABELS] ?? detail.category} ·{" "}
                  {fmt(detail.created_at)}
                </p>
              </div>
              <button className="text-ink-3 hover:text-ink" onClick={() => setOpenId(null)}>
                ✕
              </button>
            </div>

            <div className="mt-4 rounded-xl bg-line-soft/50 p-3 text-sm whitespace-pre-wrap text-ink">
              {detail.content}
            </div>
            {detail.images?.length ? (
              <div className="mt-2 flex flex-wrap gap-2">
                {detail.images.map((img, i) => (
                  <a key={i} href={img} target="_blank" rel="noreferrer">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={img} alt={`截图${i + 1}`} className="h-20 w-20 rounded-lg border border-line object-cover" />
                  </a>
                ))}
              </div>
            ) : null}

            <div className="mt-5 space-y-3">
              {replies.map((r) => (
                <div
                  key={r.id}
                  className={`rounded-xl border p-3 text-sm ${
                    r.sender === "admin" ? "border-line bg-accent-soft" : "border-line bg-line-soft/50"
                  }`}
                >
                  <div className="flex items-center justify-between text-xs text-ink-3">
                    <span>
                      {r.sender === "admin" ? `${r.sender_name}（回复）` : `${detail.member_name || "游客"}（补充）`}
                    </span>
                    <span>{fmt(r.created_at)}</span>
                  </div>
                  <div className="mt-1 whitespace-pre-wrap text-ink">{r.content}</div>
                  {r.image_url ? (
                    <a href={r.image_url} target="_blank" rel="noreferrer">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={r.image_url} alt="附图" className="mt-2 h-20 w-20 rounded-lg border border-line object-cover" />
                    </a>
                  ) : null}
                </div>
              ))}
            </div>

            <div className="mt-5 space-y-2">
              <textarea
                value={replyText}
                onChange={(e) => setReplyText(e.target.value)}
                placeholder="向会员反馈处理进展..."
                rows={3}
                className="w-full resize-none rounded-xl border border-line bg-card p-3 text-sm text-ink outline-none focus:border-accent"
              />
              {replyImage ? (
                <div className="flex items-center gap-2 text-xs text-ink-3">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={replyImage} alt="附图" className="h-12 w-12 rounded-lg border border-line object-cover" />
                  <button className="text-danger" onClick={() => setReplyImage(null)}>
                    移除
                  </button>
                </div>
              ) : (
                <FileDropInput
                  triggerLabel="+ 附带处理截图（单击粘贴 / 拖拽 / 双击）"
                  onChange={(f) => {
                    void import("@/lib/image/client-compress").then(({ compressImageFile }) =>
                      compressImageFile(f).then(setReplyImage),
                    );
                  }}
                />
              )}
              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" disabled={sending} onClick={() => void sendReply()}>
                  {sending ? "发送中..." : "发送回复"}
                </Button>
                {(["processing", "resolved", "closed", "pending"] as const).map((s) => (
                  <Button key={s} size="sm" variant="outline" onClick={() => void changeStatus(s)}>
                    标记为{TICKET_STATUS_LABELS[s]}
                  </Button>
                ))}
              </div>
              <p className="text-xs text-ink-3">
                提示：发送回复时可在输入框上方的状态按钮先更新状态；回复与状态变更都会通知会员。
              </p>
            </div>
          </div>
        </div>
      ) : null}
      </>
      )}
    </div>
  );
}
