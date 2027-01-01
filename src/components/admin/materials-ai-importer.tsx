"use client";

import { useRef, useState } from "react";
import { ScanLine, Upload, X, Sparkles, Loader2, Crop } from "lucide-react";
import { MATERIAL_TIERS } from "@/lib/calc/types";
import { ensureSensitiveByPolicy } from "@/lib/ui/sensitive";

const MAT_KEYS = ["木", "铁", "石", "棉", "皮"];
const MAT_LABEL: Record<string, string> = { 木: "木料", 铁: "铁矿", 石: "石料", 棉: "棉料", 皮: "皮革" };
const SEMI_MAT_LABEL: Record<string, string> = { 木: "木半成品", 铁: "铁半成品", 石: "石半成品", 棉: "棉半成品", 皮: "皮半成品" };

interface AiRow {
  index: number;
  sourceIndex: number;
  imageUrl: string;
  name: string;
  material: string;
  tier: string | null;
  kind: "raw" | "semi";
  confidence: "high" | "low";
  note: string;
}

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as string);
    r.onerror = () => reject(new Error("图片读取失败"));
    r.readAsDataURL(file);
  });
}

export function MaterialsAiImporter({ onSaved }: { onSaved?: () => void }) {
  const [open, setOpen] = useState(false);
  const [pics, setPics] = useState<string[]>([]);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [rows, setRows] = useState<AiRow[]>([]);
  const [saveMsg, setSaveMsg] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const dragRef = useRef<HTMLDivElement | null>(null);

  function reset() {
    setPics([]);
    setNote("");
    setRows([]);
    setError(null);
    setSaveMsg(null);
  }

  async function addFiles(files: FileList | File[]) {
    const imgs = Array.from(files).filter((f) => /^image\//.test(f.type));
    if (!imgs.length) return;
    // 不限制数量/大小，顺序追加
    const urls = await Promise.all(imgs.map(fileToDataUrl));
    setPics((p) => [...p, ...urls]);
    setRows([]);
    setSaveMsg(null);
  }

  async function recognize() {
    if (!pics.length && !note.trim()) {
      setError("请添加材料截图，或在下方填写需要填充的材料档位文字");
      return;
    }
    setBusy(true);
    setError(null);
    setSaveMsg(null);
    try {
      const token = await ensureSensitiveByPolicy("aiLib.recognize", "AI 识别属于敏感操作，请输入敏感操作密码");
      if (token === null) return;
      const res = await fetch("/api/admin/ai/materials", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(token ? { "X-Sensitive-Token": token } : {}) },
        body: JSON.stringify({ images: pics, text: note || undefined }),
      });
      const json = (await res.json()) as { data?: { rows: AiRow[] }; error?: string };
      if (!res.ok || !json.data) {
        setError(json.error ?? "识别失败，请重试或手动填充");
        return;
      }
      setRows(json.data.rows);
    } catch {
      setError("网络异常，识别失败");
    } finally {
      setBusy(false);
    }
  }

  function patchRow(index: number, patch: Partial<AiRow>) {
    setRows((rs) => rs.map((r) => (r.index === index ? { ...r, ...patch, confidence: "high" } : r)));
  }
  function removePic(index: number) {
    setPics((p) => p.filter((_, i) => i !== index));
    setRows([]);
    setSaveMsg(null);
  }
  function removeRow(index: number) {
    setRows((rs) => rs.filter((r) => r.index !== index));
  }

  async function confirmSave() {
    // 仅保存带图片的有效行；纯文字建议行无图不写入
    const valid = rows.filter((r) => r.imageUrl && r.material && r.tier);
    if (!valid.length) {
      setError("没有可保存的条目：请为每个图块选好库别、材料与档位");
      return;
    }
    // 同库别+材料+档位去重（后图覆盖先图）
    const dedup = new Map<string, AiRow>();
    for (const r of valid) dedup.set(`${r.kind}:${r.material}:${r.tier}`, r);
    setSaving(true);
    setError(null);
    const imgToken = await ensureSensitiveByPolicy("material.image", "填充材料参考图属于敏感操作，请输入敏感操作密码");
    if (imgToken === null) {
      setSaving(false);
      return;
    }
    let ok = 0;
    let okSemi = 0;
    const failed: string[] = [];
    for (const r of dedup.values()) {
      try {
        const res = await fetch("/api/admin/material-images", {
          method: "POST",
          headers: { "Content-Type": "application/json", ...(imgToken ? { "X-Sensitive-Token": imgToken } : {}) },
          body: JSON.stringify({ material: r.material, tier: r.tier, kind: r.kind, imageUrl: r.imageUrl }),
        });
        if (res.ok) {
          ok += 1;
          if (r.kind === "semi") okSemi += 1;
        } else failed.push(`${(r.kind === "semi" ? SEMI_MAT_LABEL : MAT_LABEL)[r.material]}·${r.tier}`);
      } catch {
        failed.push(`${(r.kind === "semi" ? SEMI_MAT_LABEL : MAT_LABEL)[r.material]}·${r.tier}`);
      }
    }
    setSaving(false);
    if (failed.length) {
      setError(`已保存 ${ok} 个，失败：${failed.join("、")}`);
    } else {
      setSaveMsg(`已成功填充 ${ok} 个参考图${okSemi ? `（含半成品 ${okSemi} 个）` : ""}`);
      onSaved?.();
      setTimeout(() => {
        setOpen(false);
        reset();
      }, 900);
    }
  }

  const kindLabel = (k: "raw" | "semi") => (k === "semi" ? "半成品" : "原材料");
  const matOptions = (k: "raw" | "semi") => (k === "semi" ? SEMI_MAT_LABEL : MAT_LABEL);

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
        <Sparkles className="h-4 w-4 text-accent" /> AI 智能填充
      </button>

      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/30 p-4 sm:p-5" onClick={() => !busy && !saving && setOpen(false)}>
          <div
            className="my-auto flex max-h-[92vh] w-full max-w-3xl flex-col overflow-y-auto rounded-2xl bg-white shadow-pop"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-line-soft p-5">
              <div>
                <h3 className="flex items-center gap-2 text-[16px] font-semibold">
                  <ScanLine className="h-4.5 w-4.5 text-accent" /> 材料库 AI 智能填充
                </h3>
                <p className="mt-0.5 text-[12.5px] text-ink-3">
                  支持上传游戏内「物品列表」截图（每行=左侧图标+右侧名称，如背包/材料栏，可点选 / 粘贴 / 拖拽，不限数量大小）。AI 自动读出物品名、裁取左侧图标，并给出原材料/半成品库别、材料与档位的归位建议；也可纯文字描述（如：木T5、铁半成品T4.2）。请核对后确认填充。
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
                onPaste={(e) => {
                  const f = e.clipboardData.files;
                  if (f.length) void addFiles(f);
                }}
                tabIndex={0}
                className="rounded-card border border-dashed border-line bg-black/[0.02] p-5 text-center outline-none"
              >
                <Upload className="mx-auto h-6 w-6 text-ink-3" />
                <p className="mt-2 text-[13px] text-ink-2">拖拽截图到此处，或点击选择；聚焦后可直接 Ctrl/⌘+V 粘贴</p>
                <button type="button" onClick={() => fileRef.current?.click()} className="btn-secondary mt-3 inline-flex h-8 items-center px-3.5 text-[12.5px]">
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
                    <div key={i} className="group relative h-16 w-16 overflow-hidden rounded-md border border-line-soft">
                      <img src={url} alt={`截图 ${i + 1}`} className="h-full w-full object-cover" />
                      <button
                        type="button"
                        onClick={() => removePic(i)}
                        className="absolute right-0 top-0 rounded-bl-md bg-danger/85 p-0.5 text-white"
                        aria-label="移除"
                      >
                        <X className="h-3 w-3" />
                      </button>
                      <span className="absolute bottom-0 left-0 rounded-tr-md bg-black/55 px-1 text-[9px] text-white">{i + 1}</span>
                    </div>
                  ))}
                </div>
              )}

              <textarea
                value={note}
                onChange={(e) => setNote(e.target.value)}
                rows={2}
                placeholder="可补充说明，或仅用文字描述需填充的材料档位，例如：木T5、铁半成品T4.2、皮T6.0（纯文字仅作建议，填充图库仍需对应截图）"
                className="input w-full resize-none text-[13px]"
              />

              {error && <div className="rounded-card bg-danger/10 px-3 py-2 text-[12.5px] text-danger">{error}</div>}
              {saveMsg && <div className="rounded-card bg-success/10 px-3 py-2 text-[12.5px] text-success">{saveMsg}</div>}

              {rows.length > 0 && (
                <div className="max-h-[36vh] overflow-y-auto rounded-card border border-line-soft">
                  <table className="w-full text-[12.5px]">
                    <thead className="sticky top-0 bg-white/95 text-ink-3">
                      <tr>
                        <th className="px-2 py-2 text-left font-medium">图块</th>
                        <th className="px-2 py-2 text-left font-medium">库别</th>
                        <th className="px-2 py-2 text-left font-medium">材料</th>
                        <th className="px-2 py-2 text-left font-medium">档位</th>
                        <th className="px-2 py-2 text-left font-medium">AI 说明</th>
                        <th className="px-2 py-2" />
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((r) => (
                        <tr key={r.index} className={`border-t border-line-soft ${r.imageUrl ? "" : "bg-black/[0.02] text-ink-3"}`}>
                          <td className="px-2 py-1.5">
                            {r.imageUrl ? (
                              <div className="flex flex-col items-center gap-0.5">
                                <img src={r.imageUrl} alt="" className="h-10 w-10 rounded border border-line-soft object-cover" />
                                {r.name && (
                                  <span className="max-w-[64px] truncate text-[10px] text-ink-3" title={`识别名：${r.name}`}>
                                    {r.name}
                                  </span>
                                )}
                              </div>
                            ) : (
                              <span className="inline-flex h-10 w-10 items-center justify-center rounded border border-dashed border-line text-[9px] text-ink-3">
                                文字
                              </span>
                            )}
                          </td>
                          <td className="px-2 py-1.5">
                            {!r.imageUrl ? (
                              <span className="text-ink-3">—</span>
                            ) : (
                              <select
                                value={r.kind}
                                onChange={(e) => patchRow(r.index, { kind: e.target.value === "semi" ? "semi" : "raw" })}
                                className="input h-8 w-[84px] text-[12px]"
                              >
                                <option value="raw">原材料</option>
                                <option value="semi">半成品</option>
                              </select>
                            )}
                          </td>
                          <td className="px-2 py-1.5">
                            <select
                              value={r.material}
                              disabled={!r.imageUrl}
                              onChange={(e) => patchRow(r.index, { material: e.target.value })}
                              className={`input h-8 w-24 text-[12.5px] disabled:opacity-60 ${!r.material ? "border-danger/60" : ""}`}
                            >
                              <option value="">未识别</option>
                              {MAT_KEYS.map((m) => (
                                <option key={m} value={m}>
                                  {matOptions(r.kind)[m]}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="px-2 py-1.5">
                            <select
                              value={r.tier ?? ""}
                              disabled={!r.imageUrl}
                              onChange={(e) => patchRow(r.index, { tier: e.target.value || null })}
                              className={`input h-8 w-24 text-[12.5px] disabled:opacity-60 ${!r.tier ? "border-danger/60" : ""}`}
                            >
                              <option value="">未识别</option>
                              {MATERIAL_TIERS.map((t) => (
                                <option key={t} value={t}>
                                  {t}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="max-w-[170px] truncate px-2 py-1.5 text-ink-3" title={r.note}>
                            {r.confidence === "low" && <span className="mr-1 rounded-pill bg-amber-100 px-1.5 py-0.5 text-[10px] text-amber-700">待确认</span>}
                            {r.imageUrl && r.note.includes("裁切") && <Crop className="mr-0.5 inline h-3 w-3 text-accent" />}
                            {r.note || "—"}
                          </td>
                          <td className="px-1 py-1.5">
                            {r.imageUrl && (
                              <button type="button" aria-label="丢弃该行" onClick={() => removeRow(r.index)} className="rounded-md p-1 text-ink-3 hover:bg-black/5 hover:text-danger">
                                <X className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="flex items-center justify-between gap-2 border-t border-line-soft p-4">
              <span className="text-[12px] text-ink-3">
                {rows.length
                  ? `识别出 ${rows.filter((r) => r.imageUrl).length} 个图块，可填充 ${rows.filter((r) => r.imageUrl && r.material && r.tier).length} 个（原材料 ${rows.filter((r) => r.imageUrl && r.material && r.tier && r.kind === "raw").length} / 半成品 ${rows.filter((r) => r.imageUrl && r.material && r.tier && r.kind === "semi").length}）`
                  : "识别后可逐条核对再保存"}
              </span>
              <div className="flex gap-2">
                <button type="button" onClick={() => setOpen(false)} disabled={busy || saving} className="btn-secondary px-4 text-[13px] disabled:opacity-50">
                  取消
                </button>
                {rows.length === 0 ? (
                  <button type="button" onClick={() => void recognize()} disabled={busy || (!pics.length && !note.trim())} className="btn-primary inline-flex items-center gap-1.5 px-5 text-[13px] disabled:opacity-50">
                    {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                    {busy ? "AI 识别中…" : "开始 AI 识别"}
                  </button>
                ) : (
                  <button type="button" onClick={() => void confirmSave()} disabled={saving} className="btn-primary inline-flex items-center gap-1.5 px-5 text-[13px] disabled:opacity-50">
                    {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                    {saving ? "填充中…" : "确认填充"}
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
