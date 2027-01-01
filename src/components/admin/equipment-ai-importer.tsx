"use client";

import { useRef, useState } from "react";
import { Upload, X, Sparkles, Loader2, ScanLine, PlusCircle, PencilLine } from "lucide-react";
import type { Equipment } from "@/lib/calc/types";
import { ensureSensitiveByPolicy } from "@/lib/ui/sensitive";

interface AiForm {
  category: string;
  part: string;
  name: string;
  displayName: string;
  alias: string;
  material1: string;
  amount1: number;
  material2: string;
  amount2: number;
  artifactKey: string;
  artifactAmount: number;
  sortOrder: number;
  imageUrl: string;
}

interface AiRow {
  index: number;
  action: "create" | "update";
  matchedId: number | null;
  matchedName: string | null;
  confidence: "high" | "low";
  sourceName?: string | null;
  cropped?: boolean;
  form: AiForm;
}

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as string);
    r.onerror = () => reject(new Error("图片读取失败"));
    r.readAsDataURL(file);
  });
}

export function EquipmentAiImporter({ items, onChanged }: { items: Equipment[]; onChanged?: () => void }) {
  const [open, setOpen] = useState(false);
  const [pics, setPics] = useState<string[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [doneMsg, setDoneMsg] = useState<string | null>(null);
  const [rows, setRows] = useState<AiRow[]>([]);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const dragRef = useRef<HTMLDivElement | null>(null);

  function reset() {
    setPics([]);
    setText("");
    setRows([]);
    setError(null);
    setDoneMsg(null);
  }

  async function addFiles(files: FileList | File[]) {
    const imgs = Array.from(files).filter((f) => /^image\//.test(f.type));
    if (!imgs.length) return;
    const urls = await Promise.all(imgs.map(fileToDataUrl));
    setPics((p) => [...p, ...urls]);
    setRows([]);
    setDoneMsg(null);
  }

  async function recognize() {
    if (!pics.length && !text.trim()) {
      setError("请上传装备截图或填写文字描述");
      return;
    }
    setBusy(true);
    setError(null);
    setDoneMsg(null);
    try {
      const token = await ensureSensitiveByPolicy("aiLib.recognize", "AI 识别属于敏感操作，请输入敏感操作密码");
      if (token === null) return;
      const res = await fetch("/api/admin/ai/equipment", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(token ? { "X-Sensitive-Token": token } : {}) },
        body: JSON.stringify({ images: pics.length ? pics : undefined, text: text.trim() || undefined }),
      });
      const json = (await res.json()) as { data?: { rows: AiRow[] }; error?: string };
      if (!res.ok || !json.data) {
        setError(json.error ?? "识别失败，请重试或手动新增");
        return;
      }
      if (!json.data.rows.length) {
        setError("未能从内容中识别出有效装备，请补充更清晰的截图或文字描述");
        return;
      }
      // 服务端已回填图标（列表截图裁块）时不覆盖；仅创建且无图时按顺序绑定原图
      const mapped = json.data.rows.map((r, i) =>
        r.action === "create" && !r.form.imageUrl && pics[i] ? { ...r, form: { ...r.form, imageUrl: pics[i] } } : r,
      );
      setRows(mapped);
    } catch {
      setError("网络异常，识别失败");
    } finally {
      setBusy(false);
    }
  }

  function patch<K extends keyof AiForm>(index: number, key: K, value: AiForm[K]) {
    setRows((rs) => rs.map((r) => (r.index === index ? { ...r, form: { ...r.form, [key]: value } } : r)));
  }

  function setAction(index: number, action: "create" | "update") {
    setRows((rs) =>
      rs.map((r) => {
        if (r.index !== index) return r;
        if (action === "update" && r.matchedId == null) return r;
        return { ...r, action };
      }),
    );
  }

  // 手动改判补全目标装备
  function retarget(index: number, idStr: string) {
    setRows((rs) =>
      rs.map((r) => {
        if (r.index !== index) return r;
        if (!idStr) return { ...r, action: "create", matchedId: null, matchedName: null };
        const id = Number(idStr);
        const target = items.find((it) => it.id === id);
        if (!target) return r;
        return { ...r, action: "update", matchedId: id, matchedName: target.display_name || target.name };
      }),
    );
  }

  function removeRow(index: number) {
    setRows((rs) => rs.filter((r) => r.index !== index));
  }

  async function saveOne(r: AiRow, writeToken: string): Promise<{ ok: boolean; msg: string }> {
    const f = r.form;
    if (!f.category.trim() || !f.name.trim()) return { ok: false, msg: "分类与装备名必填" };
    const url = r.action === "update" && r.matchedId ? `/api/admin/equipment/${r.matchedId}` : "/api/admin/equipment";
    const res = await fetch(url, {
      method: r.action === "update" && r.matchedId ? "PUT" : "POST",
      headers: { "Content-Type": "application/json", ...(writeToken ? { "X-Sensitive-Token": writeToken } : {}) },
      body: JSON.stringify(f),
    });
    const json = (await res.json().catch(() => ({}))) as { error?: string };
    return res.ok ? { ok: true, msg: "成功" } : { ok: false, msg: json.error ?? "保存失败" };
  }

  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  async function confirmAll() {
    const valid = rows.filter((r) => r.form.category.trim() && r.form.name.trim());
    if (!valid.length) {
      setError("没有可保存的条目：请补全分类与装备名");
      return;
    }
    const writeToken = await ensureSensitiveByPolicy("equipment.write", "确认写库（新增/更新装备）属于敏感操作，请输入敏感操作密码");
    if (writeToken === null) return;
    setSaving(true);
    setError(null);
    const failed: string[] = [];
    let created = 0;
    let updated = 0;
    setProgress({ done: 0, total: valid.length });
    for (let i = 0; i < valid.length; i++) {
      const r = valid[i];
      const res = await saveOne(r, writeToken);
      setProgress({ done: i + 1, total: valid.length });
      if (res.ok) {
        if (r.action === "update") updated += 1;
        else created += 1;
      } else {
        failed.push(`${r.form.displayName || r.form.name}（${res.msg}）`);
      }
    }
    setSaving(false);
    setProgress(null);
    if (failed.length) {
      setError(`新增 ${created}、更新 ${updated}；失败：${failed.join("、")}`);
    } else {
      setDoneMsg(`已新增 ${created} 件、更新/补全 ${updated} 件装备`);
      onChanged?.();
      setTimeout(() => {
        setOpen(false);
        reset();
      }, 1000);
    }
  }

  const inputCls = "input h-8 text-[12.5px] px-2 py-1";

  return (
    <>
      <button
        type="button"
        onClick={() => {
          reset();
          setOpen(true);
        }}
        className="btn-secondary inline-flex h-9 items-center gap-1.5 px-3.5 text-[13px]"
      >
        <Sparkles className="h-4 w-4 text-accent" /> AI 识别补全
      </button>

      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/30 p-4 sm:p-5" onClick={() => !busy && !saving && setOpen(false)}>
          <div
            className="my-auto flex max-h-[92vh] w-full max-w-4xl flex-col overflow-y-auto rounded-2xl bg-white shadow-pop"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-line-soft p-5">
              <div>
                <h3 className="flex items-center gap-2 text-[16px] font-semibold">
                  <ScanLine className="h-4.5 w-4.5 text-accent" /> 装备库 AI 识别补全
                </h3>
                <p className="mt-0.5 text-[12.5px] text-ink-3">
                  支持两类内容：①游戏内「物品列表」截图（每行=左侧图标+右侧名称），AI 自动读名、裁取图标并按名字归位——命中现有装备=补全图标，未命中=按名称新建；②装备详情截图或文字描述，抽取字段自动匹配。清单核对后才入库。
                </p>
              </div>
              <button type="button" aria-label="关闭" onClick={() => !busy && !saving && setOpen(false)} className="rounded-lg p-1 text-ink-3 hover:bg-black/5">
                <X size={18} />
              </button>
            </div>

            <div className="space-y-4 p-5">
              <div
                ref={dragRef}
                onDragOver={(e) => {
                  e.preventDefault();
                  dragRef.current?.classList.add("ring-2", "ring-accent/50");
                }}
                onDragLeave={() => dragRef.current?.classList.remove("ring-2", "ring-accent/50")}
                onDrop={(e) => {
                  e.preventDefault();
                  dragRef.current?.classList.remove("ring-2", "ring-accent/50");
                  void addFiles(e.dataTransfer.files);
                }}
                className="rounded-card border border-dashed border-line bg-black/[0.02] p-4 text-center"
              >
                <Upload className="mx-auto h-6 w-6 text-ink-3" />
                <p className="mt-1.5 text-[13px] text-ink-2">拖拽装备截图到此处，或点击选择（可多选）</p>
                <button type="button" onClick={() => fileRef.current?.click()} className="btn-secondary mt-2 inline-flex h-8 items-center px-3.5 text-[12.5px]">
                  选择图片
                </button>
                <input
                  ref={fileRef}
                  type="file"
                  accept="image/*"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files) void addFiles(e.target.files);
                    e.target.value = "";
                  }}
                />
              </div>

              {pics.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {pics.map((url, i) => (
                    <div key={i} className="relative h-16 w-16 overflow-hidden rounded-md border border-line-soft">
                      <img src={url} alt={`装备图 ${i + 1}`} className="h-full w-16 object-cover" />
                      <button type="button" onClick={() => setPics((p) => p.filter((_, j) => j !== i))} className="absolute right-0 top-0 rounded-bl-md bg-danger/85 p-0.5 text-white" aria-label="移除">
                        <X className="h-3 w-3" />
                      </button>
                      <span className="absolute bottom-0 left-0 rounded-tr-md bg-black/55 px-1 text-[9px] text-white">{i + 1}</span>
                    </div>
                  ))}
                </div>
              )}

              <textarea
                value={text}
                onChange={(e) => setText(e.target.value)}
                rows={4}
                placeholder={
                  "也可直接填写文字（无图也能识别），例如：\n远征板甲防具，材料铁60棉20，需要1个远征(铁)神器\n断罪斧，铁80，神器断罪斧×1"
                }
                className="input w-full resize-none text-[13px]"
              />

              {error && <div className="rounded-card bg-danger/10 px-3 py-2 text-[12.5px] text-danger">{error}</div>}
              {doneMsg && <div className="rounded-card bg-success/10 px-3 py-2 text-[12.5px] text-success">{doneMsg}</div>}

              {rows.length > 0 && (
                <div className="space-y-3">
                  <p className="text-[12.5px] text-ink-2">
                    识别出 {rows.length} 件：
                    <span className="ml-1 text-emerald-600">新增 {rows.filter((r) => r.action === "create").length}</span>
                    <span className="ml-2 text-amber-600">更新/补全 {rows.filter((r) => r.action === "update").length}</span>
                    <span className="ml-2 text-ink-3">（可逐条修改，补全仅填充空缺字段不覆盖已有值）</span>
                  </p>
                  <div className="max-h-[40vh] space-y-3 overflow-y-auto pr-1">
                    {rows.map((r) => {
                      const f = r.form;
                      return (
                        <div key={r.index} className="rounded-card border border-line-soft p-3">
                          <div className="mb-2 flex flex-wrap items-center gap-2">
                            {f.imageUrl ? (
                              <img src={f.imageUrl} alt="" className="h-10 w-10 rounded-md object-cover" />
                            ) : (
                              <span className="flex h-10 w-10 items-center justify-center rounded-md bg-black/[0.04] text-ink-3">
                                <Upload className="h-4 w-4" />
                              </span>
                            )}
                            {r.action === "update" ? (
                              <span className="inline-flex items-center gap-1 rounded-pill bg-amber-100 px-2 py-0.5 text-[11.5px] font-medium text-amber-700">
                                <PencilLine className="h-3 w-3" /> 补全
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 rounded-pill bg-emerald-100 px-2 py-0.5 text-[11.5px] font-medium text-emerald-700">
                                <PlusCircle className="h-3 w-3" /> 新增装备
                              </span>
                            )}
                            {r.action === "update" && (
                              <select
                                value={r.matchedId ?? ""}
                                onChange={(e) => retarget(r.index, e.target.value)}
                                className="input h-7 max-w-[200px] truncate text-[11.5px]"
                                title="可改判到其他现有装备"
                              >
                                {r.matchedId != null && <option value={r.matchedId}>#{r.matchedId} {r.matchedName}</option>}
                                {items
                                  .filter((it) => it.id !== r.matchedId)
                                  .map((it) => (
                                    <option key={it.id} value={it.id}>
                                      #{it.id} {it.display_name || it.name}
                                    </option>
                                  ))}
                              </select>
                            )}
                            {r.confidence === "low" && <span className="rounded-pill bg-black/[0.06] px-2 py-0.5 text-[11px] text-ink-2">请核对</span>}
                            {r.sourceName && r.sourceName !== f.displayName && r.sourceName !== f.name && (
                              <span className="rounded-pill bg-black/[0.04] px-2 py-0.5 text-[11px] text-ink-3" title="截图 OCR 识别名">
                                识别名「{r.sourceName}」
                              </span>
                            )}
                            {r.action === "create" && (
                              <select
                                value=""
                                onChange={(e) => e.target.value && retarget(r.index, e.target.value)}
                                className="input h-7 max-w-[180px] truncate text-[11.5px]"
                                title="若其实是已有装备，可在此改判为补全"
                              >
                                <option value="">新增（非已有）…</option>
                                {items.map((it) => (
                                  <option key={it.id} value={it.id}>
                                    #{it.id} {it.display_name || it.name}
                                  </option>
                                ))}
                              </select>
                            )}
                            <div className="ml-auto flex items-center gap-1">
                              {r.action === "update" && r.matchedId != null && (
                                <button
                                  type="button"
                                  onClick={() => setAction(r.index, "create")}
                                  className="rounded-pill border border-line-soft px-2 py-0.5 text-[11px] text-ink-2 hover:bg-black/5"
                                >
                                  改为新增
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => removeRow(r.index)}
                                className="rounded-md p-1 text-ink-3 hover:bg-danger/10 hover:text-danger"
                                aria-label="移除该条"
                              >
                                <X className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>
                          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                            <label className="text-[11px] text-ink-3">
                              分类
                              <input className={inputCls + " mt-0.5 w-full"} value={f.category} onChange={(e) => patch(r.index, "category", e.target.value)} />
                            </label>
                            <label className="text-[11px] text-ink-3">
                              部位
                              <input className={inputCls + " mt-0.5 w-full"} value={f.part} onChange={(e) => patch(r.index, "part", e.target.value)} />
                            </label>
                            <label className="text-[11px] text-ink-3">
                              装备名
                              <input className={inputCls + " mt-0.5 w-full"} value={f.name} onChange={(e) => patch(r.index, "name", e.target.value)} />
                            </label>
                            <label className="text-[11px] text-ink-3">
                              全称
                              <input className={inputCls + " mt-0.5 w-full"} value={f.displayName} onChange={(e) => patch(r.index, "displayName", e.target.value)} />
                            </label>
                            <label className="col-span-2 text-[11px] text-ink-3 sm:col-span-4">
                              别称
                              <input className={inputCls + " mt-0.5 w-full"} value={f.alias} onChange={(e) => patch(r.index, "alias", e.target.value)} />
                            </label>
                            <label className="text-[11px] text-ink-3">
                              材料1
                              <input className={inputCls + " mt-0.5 w-full"} value={f.material1} onChange={(e) => patch(r.index, "material1", e.target.value)} placeholder="木/铁/石/棉/皮" />
                            </label>
                            <label className="text-[11px] text-ink-3">
                              用量1
                              <input type="number" className={inputCls + " mt-0.5 w-full"} value={f.amount1} onChange={(e) => patch(r.index, "amount1", Number(e.target.value))} />
                            </label>
                            <label className="text-[11px] text-ink-3">
                              材料2
                              <input className={inputCls + " mt-0.5 w-full"} value={f.material2} onChange={(e) => patch(r.index, "material2", e.target.value)} placeholder="木/铁/石/棉/皮" />
                            </label>
                            <label className="text-[11px] text-ink-3">
                              用量2
                              <input type="number" className={inputCls + " mt-0.5 w-full"} value={f.amount2} onChange={(e) => patch(r.index, "amount2", Number(e.target.value))} />
                            </label>
                            <label className="col-span-2 text-[11px] text-ink-3 sm:col-span-2">
                              神器KEY（无需神器可清空）
                              <input className={inputCls + " mt-0.5 w-full"} value={f.artifactKey} onChange={(e) => patch(r.index, "artifactKey", e.target.value)} />
                            </label>
                            <label className="text-[11px] text-ink-3">
                              神器数量（0=无需）
                              <input type="number" min={0} max={99} className={inputCls + " mt-0.5 w-full"} value={f.artifactAmount} onChange={(e) => {
                                const n = Math.floor(Number(e.target.value));
                                patch(r.index, "artifactAmount", Number.isFinite(n) ? Math.max(0, Math.min(99, n)) : 0);
                              }} />
                            </label>
                            <label className="text-[11px] text-ink-3">
                              排序
                              <input type="number" className={inputCls + " mt-0.5 w-full"} value={f.sortOrder} onChange={(e) => patch(r.index, "sortOrder", Number(e.target.value))} />
                            </label>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            <div className="flex items-center justify-between gap-2 border-t border-line-soft p-4">
              <span className="text-[12px] text-ink-3">
                {saving && progress ? `正在入库 ${progress.done}/${progress.total}…` : rows.length ? "请核对清单，确认后才会写入装备库" : "识别结果仅生成清单，确认前不改动任何数据"}
              </span>
              <div className="flex gap-2">
                <button type="button" onClick={() => setOpen(false)} disabled={busy || saving} className="btn-secondary px-4 text-[13px] disabled:opacity-50">
                  取消
                </button>
                {rows.length === 0 ? (
                  <button type="button" onClick={() => void recognize()} disabled={busy || (!pics.length && !text.trim())} className="btn-primary inline-flex items-center gap-1.5 px-5 text-[13px] disabled:opacity-50">
                    {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                    {busy ? "AI 识别中…" : "开始 AI 识别"}
                  </button>
                ) : (
                  <button type="button" onClick={() => void confirmAll()} disabled={saving} className="btn-primary inline-flex items-center gap-1.5 px-5 text-[13px] disabled:opacity-50">
                    {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                    {saving ? "入库中…" : `确认入库（${rows.length}）`}
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
