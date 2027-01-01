"use client";

import { useCallback, useEffect, useState } from "react";
import { ChevronDown, Loader2, MessageSquarePlus, SendHorizonal } from "lucide-react";
import { centerNotify } from "@/components/notify/center-notify";
import { compressImageFile } from "@/lib/image/client-compress";
import { FileDropInput } from "@/components/ui/file-drop-input";

type TicketRow = {
  id: number;
  category: string;
  title: string;
  status: string;
  unread: number;
  createdAt: string;
  updatedAt: string;
};

type ReplyRow = {
  id: number;
  sender: string;
  senderName: string;
  content: string;
  imageUrl: string | null;
  createdAt: string;
};

type Detail = {
  ticket: TicketRow & { content: string; contact: string; memberName: string; images: string[] };
  replies: ReplyRow[];
};

const STATUS_META: Record<string, { label: string; cls: string }> = {
  pending: { label: "待处理", cls: "bg-amber-500/10 text-amber-600" },
  processing: { label: "处理中", cls: "bg-sky-500/10 text-sky-600" },
  resolved: { label: "已解决", cls: "bg-emerald-500/10 text-emerald-600" },
  closed: { label: "已关闭", cls: "bg-black/[0.06] text-ink-3" },
};

const CATEGORY_LABEL: Record<string, string> = {
  bug: "功能异常",
  suggest: "功能建议",
  other: "其他",
};

const fmtTime = (iso: string) => {
  try {
    return new Date(iso).toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
  } catch {
    return iso;
  }
};

export function TicketsSection() {
  const [list, setList] = useState<TicketRow[] | null>(null);
  const [openId, setOpenId] = useState<number | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [replyText, setReplyText] = useState("");
  const [replyImage, setReplyImage] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  const loadList = useCallback(async () => {
    try {
      const res = await fetch("/api/tickets", { cache: "no-store" });
      const payload = (await res.json()) as { data?: { tickets: TicketRow[] } };
      setList(payload.data?.tickets ?? []);
    } catch {
      setList([]);
    }
  }, []);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  const openDetail = async (id: number) => {
    if (openId === id) {
      setOpenId(null);
      setDetail(null);
      return;
    }
    setOpenId(id);
    setDetail(null);
    setDetailLoading(true);
    try {
      const res = await fetch(`/api/tickets/${id}`, { cache: "no-store" });
      const payload = (await res.json()) as { data?: Detail };
      setDetail(payload.data ?? null);
    } catch {
      setDetail(null);
    }
    setDetailLoading(false);
  };

  const send = async () => {
    if (!openId || (!replyText.trim() && !replyImage) || sending) return;
    setSending(true);
    try {
      const res = await fetch(`/api/tickets/${openId}/replies`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: replyText.trim() || "（图片补充）", imageUrl: replyImage }),
      });
      const payload = (await res.json()) as { error?: string };
      if (!res.ok || payload.error) throw new Error(payload.error || "发送失败");
      centerNotify({ kind: "ok", title: "已补充", message: "核心管理员会尽快跟进你的补充内容" });
      setReplyText("");
      setReplyImage(null);
      await openDetail(openId);
      await loadList();
    } catch (err) {
      centerNotify({ kind: "err", title: "发送失败", message: err instanceof Error ? err.message : "请稍后再试" });
    }
    setSending(false);
  };

  const pickImage = async (f: File | null | undefined) => {
    if (!f) return;
    try {
      setReplyImage(await compressImageFile(f, 1600, 0.85, 1_500_000));
    } catch {
      centerNotify({ kind: "err", title: "图片处理失败", message: "请换一张图片试试" });
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <h3 className="text-[14px] font-semibold text-ink">我的工单</h3>
        <span className="text-[11px] text-ink-3">共 {list?.length ?? 0} 条</span>
      </div>

      {list === null ? (
        <div className="flex items-center justify-center py-10 text-ink-3"><Loader2 className="size-4 animate-spin" /></div>
      ) : list.length === 0 ? (
        <div className="rounded-lg border border-dashed border-line py-10 text-center text-[12px] text-ink-3">
          暂无工单。遇到问题可点击顶栏头像菜单中的「问题反馈」提交。
        </div>
      ) : (
        <div className="space-y-2">
          {list.map((t) => {
            const meta = STATUS_META[t.status] ?? STATUS_META.pending;
            const open = openId === t.id;
            return (
              <div key={t.id} className="overflow-hidden rounded-lg border border-line bg-surface">
                <button
                  onClick={() => void openDetail(t.id)}
                  className="flex w-full items-center gap-2.5 px-3.5 py-3 text-left transition-colors hover:bg-black/[0.02]"
                >
                  <span className="shrink-0 text-[11px] tabular-nums text-ink-3">#{String(t.id).padStart(5, "0")}</span>
                  <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-ink">{t.title}</span>
                  {t.unread > 0 && (
                    <span className="shrink-0 rounded-full bg-danger px-1.5 py-0.5 text-[10px] font-semibold text-white">{t.unread} 新回复</span>
                  )}
                  <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] ${meta.cls}`}>{meta.label}</span>
                  <ChevronDown className={`size-3.5 shrink-0 text-ink-3 transition-transform ${open ? "rotate-180" : ""}`} />
                </button>

                {open && (
                  <div className="border-t border-line px-3.5 py-3">
                    {detailLoading || !detail ? (
                      <div className="flex justify-center py-6 text-ink-3"><Loader2 className="size-4 animate-spin" /></div>
                    ) : (
                      <div className="space-y-3">
                        <div className="rounded-md bg-black/[0.03] px-3 py-2 text-[12px] leading-5 text-ink-2">
                          <span className="mr-1.5 text-[11px] text-ink-3">{CATEGORY_LABEL[detail.ticket.category] ?? "反馈"}</span>
                          {detail.ticket.content}
                        </div>
                        {(detail.ticket.images ?? []).map((src, i) => (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img key={i} src={src} alt={`附图 ${i + 1}`} className="max-h-56 rounded-md border border-line" />
                        ))}

                        <div className="space-y-2">
                          {detail.replies.map((r) => (
                            <div
                              key={r.id}
                              className={`rounded-md border px-3 py-2 text-[12px] leading-5 ${
                                r.sender === "admin" ? "border-accent/30 bg-accent-soft" : "border-line bg-bg"
                              }`}
                            >
                              <div className="mb-1 flex items-center justify-between text-[11px] text-ink-3">
                                <span className={r.sender === "admin" ? "font-medium text-accent" : ""}>
                                  {r.sender === "admin" ? `铁铁 · ${r.senderName}` : "我"}
                                </span>
                                <span>{fmtTime(r.createdAt)}</span>
                              </div>
                              <div className="whitespace-pre-wrap text-ink">{r.content}</div>
                              {r.imageUrl && (
                                // eslint-disable-next-line @next/next/no-img-element
                                <img src={r.imageUrl} alt="回复附图" className="mt-1.5 max-h-48 rounded border border-line" />
                              )}
                            </div>
                          ))}
                        </div>

                        {t.status !== "closed" && (
                          <div className="space-y-2 rounded-md border border-line p-2.5">
                            <textarea
                              value={replyText}
                              onChange={(e) => setReplyText(e.target.value)}
                              rows={2}
                              maxLength={800}
                              placeholder="补充说明 / 追问（处理人会收到通知）"
                              className="w-full resize-none rounded border border-line bg-bg px-2.5 py-1.5 text-[12px] text-ink outline-none placeholder:text-ink-3 focus:border-accent"
                            />
                            <div className="flex items-center justify-between">
                              <div className="flex items-center gap-2">
                                <FileDropInput
                                  triggerLabel={replyImage ? "已附截图 ✓（单击粘贴 / 拖拽 / 双击）" : "附截图（单击粘贴 / 拖拽 / 双击）"}
                                  onChange={(f) => void pickImage(f)}
                                />
                                {replyImage && (
                                  <button onClick={() => setReplyImage(null)} className="text-[11px] text-danger">
                                    移除
                                  </button>
                                )}
                              </div>
                              <button
                                onClick={() => void send()}
                                disabled={sending || (!replyText.trim() && !replyImage)}
                                className="flex items-center gap-1 rounded bg-accent px-3 py-1 text-[12px] font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-40"
                              >
                                {sending ? <Loader2 className="size-3 animate-spin" /> : <SendHorizonal className="size-3" />} 发送
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
