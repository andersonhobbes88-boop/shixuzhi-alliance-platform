"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ImagePlus, Loader2, MessageSquarePlus, X } from "lucide-react";
import { compressImageFile } from "@/lib/image/client-compress";
import { centerNotify } from "@/components/notify/center-notify";

const CATEGORIES = [
  { value: "bug", label: "功能异常 / Bug" },
  { value: "suggest", label: "功能建议" },
  { value: "other", label: "其他问题" },
] as const;

const MAX_IMAGES = 3;

export function TicketDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [category, setCategory] = useState("bug");
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [contact, setContact] = useState("");
  const [images, setImages] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setCategory("bug");
    setTitle("");
    setContent("");
    setContact("");
    setImages([]);
    setSubmitting(false);
  }, [open]);

  const addFiles = useCallback(async (files: FileList | File[] | null) => {
    if (!files) return;
    const list = Array.from(files).filter((f) => f.type.startsWith("image/"));
    if (!list.length) return;
    const room = MAX_IMAGES - images.length;
    if (room <= 0) {
      centerNotify({ kind: "warn", title: "截图数量已达上限", message: `一次反馈最多附 ${MAX_IMAGES} 张截图` });
      return;
    }
    const picked = list.slice(0, room);
    const compressed: string[] = [];
    for (const f of picked) {
      try {
        compressed.push(await compressImageFile(f, 1600, 0.85, 1_500_000));
      } catch {
        centerNotify({ kind: "err", title: "截图处理失败", message: "请换一张图片试试" });
      }
    }
    if (compressed.length) setImages((prev) => [...prev, ...compressed].slice(0, MAX_IMAGES));
  }, [images.length]);

  useEffect(() => {
    if (!open) return;
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.files;
      if (items?.length) void addFiles(items);
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [open, addFiles]);

  if (!open) return null;

  const canSubmit = title.trim().length >= 4 && content.trim().length >= 4 && !submitting;

  const submit = async () => {
    if (!title.trim() || !content.trim() || submitting) return;
    setSubmitting(true);
    try {
      const res = await fetch("/api/tickets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ category, title: title.trim(), content: content.trim(), contact: contact.trim(), images }),
      });
      const payload = (await res.json()) as { error?: string; data?: { id: number } };
      if (!res.ok || payload.error) throw new Error(payload.error || "提交失败，请稍后再试");
      centerNotify({
        kind: "ok",
        title: "反馈已提交",
        message: `工单编号 #${payload.data?.id ?? "-"} 已提交给核心管理员，处理进展将通过消息通知推送`,
      });
      onClose();
    } catch (err) {
      centerNotify({ kind: "err", title: "提交失败", message: err instanceof Error ? err.message : "请稍后再试" });
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/45 p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={dialogRef} className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-xl border border-line bg-surface shadow-xl">
        <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
          <h3 className="flex items-center gap-2 text-[15px] font-semibold text-ink">
            <MessageSquarePlus className="size-4 text-accent" /> 问题反馈
          </h3>
          <button onClick={onClose} className="rounded p-1 text-ink-3 transition-colors hover:bg-black/[0.05] hover:text-ink">
            <X className="size-4" />
          </button>
        </div>

        <div className="space-y-3.5 px-5 py-4">
          <div>
            <div className="mb-1.5 text-[12px] font-medium text-ink-2">问题类型</div>
            <div className="flex flex-wrap gap-1.5">
              {CATEGORIES.map((c) => (
                <button
                  key={c.value}
                  onClick={() => setCategory(c.value)}
                  className={`rounded-full border px-3 py-1 text-[12px] transition-colors ${
                    category === c.value
                      ? "border-accent bg-accent-soft font-medium text-accent"
                      : "border-line text-ink-2 hover:border-accent hover:text-accent"
                  }`}
                >
                  {c.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-[12px] font-medium text-ink-2">标题 <span className="text-danger">*</span></label>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              maxLength={60}
              placeholder="一句话描述问题，例如：装备算价里 T5.3 价格显示异常"
              className="w-full rounded-md border border-line bg-bg px-3 py-2 text-[13px] text-ink outline-none transition-colors placeholder:text-ink-3 focus:border-accent"
            />
          </div>

          <div>
            <label className="mb-1.5 block text-[12px] font-medium text-ink-2">详细描述 <span className="text-danger">*</span></label>
            <textarea
              value={content}
              onChange={(e) => setContent(e.target.value)}
              maxLength={1500}
              rows={4}
              placeholder="发生了什么？在哪个页面、做了什么操作？如果涉及金额 / 订单，请附上订单号。"
              className="w-full resize-none rounded-md border border-line bg-bg px-3 py-2 text-[13px] text-ink outline-none transition-colors placeholder:text-ink-3 focus:border-accent"
            />
          </div>

          <div>
            <label className="mb-1.5 block text-[12px] font-medium text-ink-2">联系方式（选填，方便沟通）</label>
            <input
              value={contact}
              onChange={(e) => setContact(e.target.value)}
              maxLength={50}
              placeholder="游戏内昵称 / QQ / 微信"
              className="w-full rounded-md border border-line bg-bg px-3 py-2 text-[13px] text-ink outline-none transition-colors placeholder:text-ink-3 focus:border-accent"
            />
          </div>

          <div
            onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => { e.preventDefault(); setDragOver(false); void addFiles(e.dataTransfer.files); }}
            className={`rounded-lg border border-dashed p-3 transition-colors ${dragOver ? "border-accent bg-accent-soft" : "border-line"}`}
          >
            <div className="flex flex-wrap items-center gap-2">
              {images.map((src, i) => (
                <div key={i} className="relative size-16 overflow-hidden rounded-md border border-line">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={src} alt={`截图 ${i + 1}`} className="size-full object-cover" />
                  <button
                    onClick={() => setImages((prev) => prev.filter((_, j) => j !== i))}
                    className="absolute right-0 top-0 rounded-bl bg-danger/90 p-0.5 text-white"
                    aria-label="移除截图"
                  >
                    <X className="size-3" />
                  </button>
                </div>
              ))}
              {images.length < MAX_IMAGES && (
                <button
                  onClick={() => fileRef.current?.click()}
                  className="flex size-16 flex-col items-center justify-center gap-1 rounded-md border border-dashed border-line text-ink-3 transition-colors hover:border-accent hover:text-accent"
                >
                  <ImagePlus className="size-5" />
                  <span className="text-[11px]">添加截图</span>
                </button>
              )}
              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                multiple
                className="hidden"
                onChange={(e) => { void addFiles(e.target.files); e.target.value = ""; }}
              />
            </div>
            <p className="mt-2 text-[11px] leading-4 text-ink-3">
              支持点击 / 粘贴 (Ctrl+V) / 拖拽上传，最多 {MAX_IMAGES} 张；问题截图能让处理更快更准
            </p>
          </div>

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              onClick={onClose}
              className="rounded-md border border-line px-3.5 py-1.5 text-[13px] text-ink-2 transition-colors hover:bg-black/[0.04]"
            >
              取消
            </button>
            <button
              onClick={() => void submit()}
              disabled={!canSubmit}
              className="flex items-center gap-1.5 rounded-md bg-accent px-4 py-1.5 text-[13px] font-medium text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {submitting && <Loader2 className="size-3.5 animate-spin" />} 提交反馈
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
