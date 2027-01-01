"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { centerToast } from "@/components/notify/center-toast";
import { ensureSensitiveByPolicy } from "@/lib/ui/sensitive";
import { GOODS_CATS } from "@/lib/goods-cats";

export interface GoodsAiRow {
  ocrName: string;
  fixed: string;
  raw: string;
  pureName: string;
  level: number | null;
  quality: string;
  variant: string;
  cat1: string;
  cat2: string;
  iconUri: string;
  cropped: boolean;
  confidence: "high" | "low";
  note: string;
  matchedId: number | null;
  matchedRaw: string | null;
  matchNote: string;
}

const MAX_IMAGES = 3;

export function GoodsAiImporter({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [images, setImages] = useState<string[]>([]);
  const [cat1, setCat1] = useState("坐骑");
  const [cat2, setCat2] = useState("速度坐骑");
  const [rows, setRows] = useState<GoodsAiRow[] | null>(null);
  const [recognizing, setRecognizing] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const flash = useCallback((type: "ok" | "err", message: string) => centerToast({ kind: type, message }), []);

  /* 单击/双击/Enter 选文件；拖拽；Ctrl+V 粘贴（与站内上传交互一致） */
  const addFiles = useCallback(
    (files: FileList | File[]) => {
      const list = Array.from(files).filter((f) => /^image\/(png|jpe?g|webp|gif)$/i.test(f.type));
      if (!list.length) {
        flash("err", "仅支持 png/jpg/webp/gif 图片");
        return;
      }
      setImages((prev) => {
        const merged = [...prev];
        for (const f of list) {
          if (merged.length >= MAX_IMAGES) {
            flash("err", `一次最多 ${MAX_IMAGES} 张截图`);
            break;
          }
          const reader = new FileReader();
          reader.onload = () => {
            const uri = String(reader.result ?? "");
            setImages((cur) => (cur.includes(uri) ? cur : [...cur, uri]));
          };
          reader.readAsDataURL(f);
        }
        return merged;
      });
    },
    [flash],
  );

  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const files: File[] = [];
      for (const item of Array.from(e.clipboardData?.items ?? [])) {
        if (item.kind === "file") {
          const f = item.getAsFile();
          if (f && /^image\//i.test(f.type)) files.push(f);
        }
      }
      if (files.length) {
        e.preventDefault();
        addFiles(files);
      }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [addFiles]);

  const recognize = async () => {
    if (!images.length) {
      flash("err", "请先上传截图");
      return;
    }
    if (!cat1.trim() || !cat2.trim()) {
      flash("err", "请选择一级 / 二级分类（识别结果将归入该分类）");
      return;
    }
    setRecognizing(true);
    try {
      const res = await fetch("/api/admin/ai/goods", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ images, cat1, cat2 }),
      });
      const json = (await res.json()) as { data?: GoodsAiRow[]; error?: string };
      if (!res.ok || !json.data) {
        flash("err", json.error ?? "识别失败");
        return;
      }
      setRows(json.data);
      flash("ok", `识别到 ${json.data.length} 条，请确认后入库`);
    } catch {
      flash("err", "网络异常，识别失败");
    } finally {
      setRecognizing(false);
    }
  };

  const patchRow = (idx: number, patch: Partial<GoodsAiRow>) =>
    setRows((prev) => (prev ? prev.map((r, i) => (i === idx ? { ...r, ...patch } : r)) : prev));

  const commit = async () => {
    if (!rows?.length) return;
    setCommitting(true);
    try {
      const token = await ensureSensitiveByPolicy("equipment.write", "物品入库属于敏感操作，请输入敏感操作密码");
      if (token === null) return;
      let okCount = 0;
      const errors: string[] = [];
      for (const r of rows) {
        if (!r.raw.trim()) {
          errors.push(`${r.ocrName || "未命名"}：完整名称为空`);
          continue;
        }
        const res = await fetch("/api/admin/goods", {
          method: r.matchedId ? "PUT" : "POST",
          headers: { "Content-Type": "application/json", ...(token ? { "X-Sensitive-Token": token } : {}) },
          body: JSON.stringify({
            id: r.matchedId,
            cat1: r.cat1 || cat1,
            cat2: r.cat2 || cat2,
            raw: r.raw,
            name: r.pureName,
            level: r.level,
            quality: r.quality,
            iconUrl: r.iconUri,
            source: "截图识别",
            sort: 0,
          }),
        });
        const json = (await res.json()) as { data?: unknown; error?: string };
        if (res.ok && json.data) okCount += 1;
        else errors.push(`${r.raw}：${json.error ?? "写入失败"}`);
      }
      if (errors.length) flash("err", `入库 ${okCount} 条，失败 ${errors.length} 条：${errors[0]}${errors.length > 1 ? " 等" : ""}`);
      else flash("ok", `已入库 ${okCount} 条`);
      if (okCount > 0) onDone();
    } catch {
      flash("err", "网络异常，入库失败");
    } finally {
      setCommitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/50 p-4" onClick={onClose}>
      <div className="max-h-[88vh] w-full max-w-3xl overflow-y-auto rounded-xl border border-border bg-card p-5 shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="mb-4 flex items-center justify-between">
          <div>
            <h3 className="text-base font-semibold">截图识别录入 · 物品库</h3>
            <p className="text-xs text-muted-foreground">上传游戏内物品列表截图，AI 逐行识别名称并自动裁切图标，确认后写入物品库（可匹配更新已有条目）</p>
          </div>
          <button type="button" onClick={onClose} className="rounded px-2 py-1 text-sm hover:bg-accent">
            ✕
          </button>
        </div>

        {/* 上传区 */}
        {!rows && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <label className="space-y-1">
                <span className="text-muted-foreground">一级分类</span>
                <select
                  value={cat1}
                  onChange={(e) => {
                    setCat1(e.target.value);
                    setCat2((GOODS_CATS[e.target.value] ?? [])[0] ?? "");
                  }}
                  className="ml-1 h-8 rounded-md border border-border bg-background px-2"
                >
                  {Object.keys(GOODS_CATS).map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-muted-foreground">二级分类</span>
                <select value={cat2} onChange={(e) => setCat2(e.target.value)} className="ml-1 h-8 rounded-md border border-border bg-background px-2">
                  {(GOODS_CATS[cat1] ?? []).map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </label>
              <span className="text-muted-foreground">识别结果将归入该分类，可在结果中逐条修改</span>
            </div>
            <div
              role="button"
              tabIndex={0}
              onClick={(e) => {
                // 单击=选中区域（聚焦后可直接 Ctrl+V 粘贴），不弹文件框；区域内按钮不处理
                if ((e.target as HTMLElement).closest("button")) return;
                (e.currentTarget as HTMLElement).focus();
              }}
              onDoubleClick={() => inputRef.current?.click()}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  inputRef.current?.click();
                }
              }}
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragOver(false);
                if (e.dataTransfer?.files?.length) addFiles(e.dataTransfer.files);
              }}
              className={`grid min-h-32 cursor-pointer place-items-center rounded-lg border-2 border-dashed p-6 text-center text-xs transition focus:outline-none ${
                dragOver ? "border-primary bg-primary/5" : "border-border hover:border-primary/50 focus:border-primary focus:bg-primary/5"
              }`}
            >
              <div>
                <p className="text-sm font-medium">单击选中，双击选择截图；选中后可直接 Ctrl+V 粘贴，或拖拽图片到这里</p>
                <p className="mt-1 text-muted-foreground">最多 {MAX_IMAGES} 张，支持 png/jpg/webp/gif</p>
              </div>
              <input ref={inputRef} type="file" accept="image/*" multiple className="hidden" onChange={(e) => e.target.files && addFiles(e.target.files)} />
            </div>
            {images.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {images.map((uri, i) => (
                  <div key={i} className="relative">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={uri} alt={`截图 ${i + 1}`} className="size-20 rounded-md border border-border object-cover" />
                    <button
                      type="button"
                      onClick={() => setImages((prev) => prev.filter((_, j) => j !== i))}
                      className="absolute -right-1.5 -top-1.5 grid size-5 place-items-center rounded-full bg-destructive text-[10px] text-white"
                    >
                      ✕
                    </button>
                  </div>
                ))}
              </div>
            )}
            <div className="flex justify-end">
              <button
                type="button"
                disabled={recognizing || !images.length}
                onClick={() => void recognize()}
                className="rounded-md bg-primary px-4 py-2 text-xs font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
              >
                {recognizing ? "识别中（约 10~30 秒）…" : "开始识别"}
              </button>
            </div>
          </div>
        )}

        {/* 识别结果 */}
        {rows && (
          <div className="space-y-3">
            <div className="flex items-center justify-between text-xs">
              <span className="text-muted-foreground">
                共 {rows.length} 条：将更新 {rows.filter((r) => r.matchedId).length} 条、新增 {rows.filter((r) => !r.matchedId).length} 条；每行可改名/改分类/改等级品质
              </span>
              <button
                type="button"
                onClick={() => {
                  setRows(null);
                  setImages([]);
                }}
                className="rounded border border-border px-2 py-1 hover:bg-accent"
              >
                重新识别
              </button>
            </div>
            <div className="max-h-[46vh] space-y-2 overflow-y-auto pr-1">
              {rows.map((r, i) => (
                <div key={i} className="flex items-start gap-3 rounded-lg border border-border p-2.5">
                  {r.iconUri ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={r.iconUri} alt={r.raw} className="size-14 shrink-0 rounded-md border border-border object-cover" />
                  ) : (
                    <div className="grid size-14 shrink-0 place-items-center rounded-md border border-dashed border-border text-[10px] text-muted-foreground">无图</div>
                  )}
                  <div className="min-w-0 flex-1 space-y-1.5 text-xs">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className={`rounded-full px-2 py-0.5 text-[10px] ${r.matchedId ? "bg-amber-500/15 text-amber-600" : "bg-primary/12 text-primary"}`}>
                        {r.matchedId ? `将更新「${r.matchedRaw}」` : "新增"}
                      </span>
                      <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] text-muted-foreground">{r.matchNote}</span>
                      {r.confidence === "low" && <span className="rounded-full bg-destructive/10 px-2 py-0.5 text-[10px] text-destructive">低置信</span>}
                      {!r.cropped && r.iconUri && <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] text-muted-foreground">未裁切（用原图）</span>}
                      {r.variant === "异色" && <span className="rounded-full bg-primary/12 px-2 py-0.5 text-[10px] text-primary">异色</span>}
                    </div>
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                      <input
                        value={r.raw}
                        onChange={(e) => patchRow(i, { raw: e.target.value })}
                        placeholder="完整名称"
                        className="h-7 w-full rounded border border-border bg-background px-1.5"
                      />
                      <input
                        value={r.pureName}
                        onChange={(e) => patchRow(i, { pureName: e.target.value })}
                        placeholder="纯名称"
                        className="h-7 w-full rounded border border-border bg-background px-1.5"
                      />
                      <input
                        value={r.level ?? ""}
                        onChange={(e) => patchRow(i, { level: e.target.value.replace(/[^\d]/g, "") ? Number(e.target.value.replace(/[^\d]/g, "")) : null })}
                        placeholder="等级"
                        className="h-7 w-full rounded border border-border bg-background px-1.5"
                      />
                      <input
                        value={r.quality}
                        onChange={(e) => patchRow(i, { quality: e.target.value })}
                        placeholder="品质"
                        className="h-7 w-full rounded border border-border bg-background px-1.5"
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <select
                        value={r.cat1 || cat1}
                        onChange={(e) => patchRow(i, { cat1: e.target.value, cat2: (GOODS_CATS[e.target.value] ?? [])[0] ?? "" })}
                        className="h-7 w-full rounded border border-border bg-background px-1.5"
                      >
                        {Object.keys(GOODS_CATS).map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                      <select value={r.cat2 || cat2} onChange={(e) => patchRow(i, { cat2: e.target.value })} className="h-7 w-full rounded border border-border bg-background px-1.5">
                        <option value="">（自定义）</option>
                        {(GOODS_CATS[r.cat1 || cat1] ?? []).map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                    </div>
                    {r.ocrName && r.ocrName !== r.raw && <p className="text-[10px] text-muted-foreground">OCR 原文：{r.ocrName}{r.note ? ` · ${r.note}` : ""}</p>}
                  </div>
                </div>
              ))}
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                disabled={committing}
                onClick={() => void commit()}
                className="rounded-md bg-primary px-4 py-2 text-xs font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
              >
                {committing ? "入库中…" : `全部入库（${rows.length} 条）`}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
