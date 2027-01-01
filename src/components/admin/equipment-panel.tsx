"use client";
import { previewImport } from "./preview-import";
import { standardName } from "@/lib/catalog/lookup";

import { useEffect, useMemo, useRef, useState } from "react";
import { Plus, Search, Pencil, Trash2, Download, Upload, X, ImagePlus } from "lucide-react";
import type { Equipment } from "@/lib/calc/types";
import { EquipmentAiImporter } from "./equipment-ai-importer";
import { ensureSensitiveByPolicy } from "@/lib/ui/sensitive";
import { notifyCompress } from "@/lib/image/compress-notice";
import { confirmDialog } from "@/components/ui/confirm-dialog";
import { centerToast } from "@/components/notify/center-toast";

interface Props {
  initial: Equipment[];
  canAi?: boolean;
  /** 联动切换：跳往物品库面板 */
}

interface FormState {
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

const EMPTY_FORM: FormState = {
  category: "",
  part: "",
  name: "",
  displayName: "",
  alias: "",
  material1: "",
  amount1: 0,
  material2: "",
  amount2: 0,
  artifactKey: "",
  artifactAmount: 1,
  sortOrder: 0,
  imageUrl: "",
};

export function EquipmentPanel({ initial, canAi = false }: Props) {
  const [items, setItems] = useState<Equipment[]>(initial);
  const [keyword, setKeyword] = useState("");
  const [category, setCategory] = useState("全部");
  const [editing, setEditing] = useState<Equipment | null>(null);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);
  // 装备图：单击选定（可粘贴），双击打开文件选择
  const [selectedImageId, setSelectedImageId] = useState<number | null>(null);
  const [pendingImage, setPendingImage] = useState<Equipment | null>(null);
  const rowImageRef = useRef<HTMLInputElement | null>(null);

  // 选定某装备图后，全局粘贴即替换该装备图片
  useEffect(() => {
    async function onGlobalPaste(ev: ClipboardEvent) {
      if (selectedImageId == null) return;
      const target = ev.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) return;
      const f = ev.clipboardData?.files?.[0];
      if (!f || !f.type.startsWith("image/")) return;
      const item = items.find((x) => x.id === selectedImageId);
      if (!item) return;
      ev.preventDefault();
      onReplaceImageItem(item, f);
    }
    window.addEventListener("paste", onGlobalPaste);
    return () => window.removeEventListener("paste", onGlobalPaste);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedImageId, items]);

  const categories = useMemo(() => {
    const set = new Set<string>();
    for (const e of items) if (e.category) set.add(e.category);
    return ["全部", ...Array.from(set)];
  }, [items]);

  const filtered = useMemo(() => {
    const kw = keyword.trim().toLowerCase();
    return items.filter((e) => {
      if (category !== "全部" && e.category !== category) return false;
      if (!kw) return true;
      return [e.name, e.display_name, standardName(e.display_name), e.alias, e.artifact_key, e.part]
        .filter(Boolean)
        .some((v) => v.toLowerCase().includes(kw));
    });
  }, [items, keyword, category]);

  function flash(type: "ok" | "err", msg: string) {
    centerToast({ kind: type === "ok" ? "ok" : "err", message: msg });
  }

  function openCreate() {
    setEditing(null);
    setForm(EMPTY_FORM);
    setCreating(true);
  }

  function openEdit(e: Equipment) {
    setCreating(false);
    setEditing(e);
    setForm({
      category: e.category,
      part: e.part,
      name: e.name,
      displayName: e.display_name,
      alias: e.alias,
      material1: e.material1 ?? "",
      amount1: e.amount1,
      material2: e.material2 ?? "",
      amount2: e.amount2,
      artifactKey: e.artifact_key,
      artifactAmount: e.artifact_amount ?? 1,
      sortOrder: e.sort_order,
      imageUrl: e.image_url ?? "",
    });
  }

  function closeModal() {
    setCreating(false);
    setEditing(null);
  }

  function readImageIntoForm(file: File | null) {
    if (!file) return;
    if (file.size > 512 * 1024) {
      flash("err", "装备图片需小于 512KB");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => setForm((f) => ({ ...f, imageUrl: String(reader.result || "") }));
    reader.readAsDataURL(file);
  }

  function set<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm((f) => ({ ...f, [key]: value }));
  }

  async function submit() {
    if (!form.name.trim() || !form.category.trim()) {
      flash("err", "请填写分类与装备名");
      return;
    }
    setBusy(true);
    try {
      const token = await ensureSensitiveByPolicy("equipment.write", "保存装备属于敏感操作，请输入敏感操作密码");
      if (token === null) return;
      const url = editing ? `/api/admin/equipment/${editing.id}` : "/api/admin/equipment";
      const res = await fetch(url, {
        method: editing ? "PUT" : "POST",
        headers: { "Content-Type": "application/json", ...(token ? { "X-Sensitive-Token": token } : {}) },
        body: JSON.stringify(form),
      });
      const json = (await res.json()) as { data?: Equipment; error?: string };
      if (!res.ok || !json.data) {
        flash("err", json.error ?? "保存失败");
        return;
      }
      flash("ok", editing ? "已更新装备" : "已新增装备");
      notifyCompress(json);
      if (editing) setItems((list) => list.map((x) => (x.id === editing.id ? json.data! : x)));
      else setItems((list) => [...list, json.data!].sort((a, b) => a.sort_order - b.sort_order));
      closeModal();
    } catch {
      flash("err", "网络异常，保存失败");
    } finally {
      setBusy(false);
    }
  }

  async function remove(e: Equipment) {
    const ok = await confirmDialog({ title: "删除装备", description: `确定删除装备「${e.display_name || e.name}」？该操作不可恢复。`, actionText: "删除", danger: true });
    if (!ok) return;
    const token = await ensureSensitiveByPolicy("equipment.write", "删除装备属于敏感操作，请输入敏感操作密码");
    if (token === null) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/admin/equipment/${e.id}`, {
        method: "DELETE",
        headers: { ...(token ? { "X-Sensitive-Token": token } : {}) },
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) {
        flash("err", json.error ?? "删除失败");
        return;
      }
      setItems((list) => list.filter((x) => x.id !== e.id));
      flash("ok", "已删除");
    } catch {
      flash("err", "网络异常，删除失败");
    } finally {
      setBusy(false);
    }
  }

  function itemToPayload(item: Equipment) {
    return {
      category: item.category,
      part: item.part,
      name: item.name,
      displayName: item.display_name,
      alias: item.alias,
      material1: item.material1 ?? "",
      amount1: item.amount1,
      material2: item.material2 ?? "",
      amount2: item.amount2,
      artifactKey: item.artifact_key,
      artifactAmount: item.artifact_amount ?? 1,
      sortOrder: item.sort_order,
      imageUrl: item.image_url ?? "",
    };
  }

  function fileToDataUrl(file: File) {
    return new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(new Error("读取图片失败"));
      reader.readAsDataURL(file);
    });
  }

  async function replaceImage(item: Equipment, dataUrl: string) {
    setBusy(true);
    try {
      const token = await ensureSensitiveByPolicy("equipment.write", "更新装备图片属于敏感操作，请输入敏感操作密码");
      if (token === null) return;
      const res = await fetch(`/api/admin/equipment/${item.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", ...(token ? { "X-Sensitive-Token": token } : {}) },
        body: JSON.stringify({ ...itemToPayload(item), imageUrl: dataUrl }),
      });
      const json = (await res.json()) as { data?: Equipment; error?: string };
      if (!res.ok || !json.data) {
        flash("err", json.error ?? "更新图片失败");
        return;
      }
      setItems((list) => list.map((x) => (x.id === item.id ? json.data! : x)));
      flash("ok", "装备图片已更新");
      notifyCompress(json);
    } catch {
      flash("err", "网络异常，图片更新失败");
    } finally {
      setBusy(false);
    }
  }

  function onReplaceImageItem(item: Equipment, file: File | null) {
    if (!file) return;
    if (!/^image\//.test(file.type)) {
      flash("err", "仅支持图片文件");
      return;
    }
    void fileToDataUrl(file).then((d) => replaceImage(item, d));
  }

  async function onImportFile(file: File) {
    const token = await ensureSensitiveByPolicy("equipment.excel", "装备库 Excel 导入属于敏感操作，请输入敏感操作密码");
    if (token === null) return;
    // 增量导入，先预览后提交。
    const fd = new FormData();
    fd.append("file", file);
    setBusy(true);
    try {
      const res = await previewImport("/api/admin/equipment/excel", {
        method: "POST",
        body: fd,
        headers: token ? { "X-Sensitive-Token": token } : undefined,
      });
      if (!res) return;
      const json = (await res.json()) as {
        data?: {
          mode?: string;
          inserted: number;
          updated: number;
          deleted?: number;
          deleteBlocked?: Array<{ id: number; name: string; reason: string }>;
          skipped: string[];
        };
        error?: string;
      };
      if (!res.ok || !json.data) {
        flash("err", json.error ?? "导入失败");
        return;
      }
      const d = json.data;
      const parts =
        d.mode === "replace"
          ? [`更新 ${d.updated}`, `新增 ${d.inserted}`, `删除 ${d.deleted ?? 0}`]
          : [`新增 ${d.inserted}`, `更新 ${d.updated}`];
      if (d.skipped.length) parts.push(`跳过 ${d.skipped.length}`);
      if (d.deleteBlocked?.length) parts.push(`删不掉 ${d.deleteBlocked.length}（被订单引用）`);
      flash("ok", `${d.mode === "replace" ? "替换" : "导入"}完成：${parts.join("，")}`);
      setTimeout(() => window.location.reload(), 900);
    } catch {
      flash("err", "网络异常，导入失败");
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  return (
    <div className="space-y-4">
      {/* 顶栏：标题 + 描述 + 右上按钮组（与物品库同构） */}
      <div className="flex flex-wrap items-center gap-2">
        <div>
          <h2 className="text-lg font-semibold">装备库</h2>
          <p className="text-xs text-ink-3">装备制造与售卖台账：武器 / 防具 / 配件 / 采集工具等，共 {items.length} 件</p>
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {canAi && <EquipmentAiImporter items={items} onChanged={() => window.location.reload()} />}
          {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- 下载文件而非跳转页面 */}
          <a href="/api/admin/equipment/excel" className="btn-secondary inline-flex h-8 items-center gap-1.5 px-3 text-xs">
            <Download size={14} /> 导出 Excel
          </a>
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            disabled={busy}
            className="btn-secondary inline-flex h-8 items-center gap-1.5 px-3 text-xs disabled:opacity-50"
          >
            <Upload size={14} /> 导入 Excel
          </button>
          <input
            ref={fileRef}
            type="file"
            accept=".xlsx,.xls"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void onImportFile(f);
            }}
          />
          <button
            type="button"
            onClick={openCreate}
            className="btn-primary inline-flex h-8 items-center gap-1.5 px-3.5 text-xs"
          >
            <Plus size={14} /> 新装备
          </button>
        </div>
      </div>

      {/* 筛选行（与物品库同构） */}
      <div className="card flex flex-wrap items-center gap-2 p-3">
        <div className="relative">
          <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-3" />
          <input
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            placeholder="搜索装备名 / 全称 / 别称 / 神器"
            className="input h-8 w-64 !pl-9 !text-xs"
          />
        </div>
        <select value={category} onChange={(e) => setCategory(e.target.value)} className="input h-8 !w-32 !text-xs">
          {categories.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
        <span className="text-xs text-ink-3">共 {filtered.length} 件</span>
        {selectedImageId != null && (
          <span className="text-[11.5px] text-accent">
            已选定图（ID {selectedImageId}），Ctrl/⌘+V 粘贴替换；双击格子选文件
          </span>
        )}
      </div>

      <div className="card overflow-hidden p-0">
        <input
          ref={rowImageRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(ev) => {
            const f = ev.target.files?.[0] ?? null;
            ev.target.value = "";
            if (pendingImage) onReplaceImageItem(pendingImage, f);
            setPendingImage(null);
          }}
        />
        <div className="max-h-[68vh] overflow-auto">
          <table className="w-full text-[13px]">
            <thead className="sticky top-0 z-10 bg-white/95 backdrop-blur">
              <tr className="text-left text-[12px] text-ink-3">
                <th className="px-4 py-2.5 font-medium">ID</th>
                <th className="px-4 py-2.5 font-medium">图</th>
                <th className="px-4 py-2.5 font-medium">分类/部位</th>
                <th className="px-4 py-2.5 font-medium">装备名</th>
                <th className="px-4 py-2.5 font-medium">全称</th>
                <th className="px-4 py-2.5 font-medium">别称</th>
                <th className="px-4 py-2.5 font-medium">所需材料</th>
                <th className="px-4 py-2.5 font-medium">神器</th>
                <th className="px-4 py-2.5 text-center font-medium">神器数量</th>
                <th className="w-20 px-4 py-2.5 text-right font-medium">操作</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((e) => (
                <tr key={e.id} className="border-t border-line-soft transition-colors hover:bg-black/[0.02]">
                  <td className="px-4 py-2.5 tabular-nums text-ink-3">{e.id}</td>
                  <td className="px-4 py-2.5">
                    <div
                      className={`group aspect-square h-10 w-10 cursor-pointer overflow-hidden rounded-md bg-black/[0.04] ring-accent/40 transition-transform hover:ring-2 ${
                        selectedImageId === e.id ? "ring-2 ring-accent" : ""
                      }`}
                      title="单击选定（可粘贴），双击打开文件选择，也可拖拽"
                      tabIndex={0}
                      onClick={() => setSelectedImageId(e.id)}
                      onDoubleClick={() => {
                        setPendingImage(e);
                        setSelectedImageId(e.id);
                        rowImageRef.current?.click();
                      }}
                      onPaste={(ev) => onReplaceImageItem(e, ev.clipboardData?.files?.[0] ?? null)}
                      onDrop={(ev) => {
                        ev.preventDefault();
                        setSelectedImageId(e.id);
                        onReplaceImageItem(e, ev.dataTransfer?.files?.[0] ?? null);
                      }}
                    >
                      {e.image_url ? (
                        <img src={e.image_url} alt={e.name} className="block h-full w-full object-cover object-center" />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center text-[10px] text-ink-3">
                          <Upload size={12} />
                        </div>
                      )}
                    </div>
                  </td>
                  <td className="px-4 py-2.5">
                    <div className="text-[12.5px] text-ink-2">
                      {e.category}
                      {e.part ? ` / ${e.part}` : ""}
                    </div>
                  </td>
                  <td className="px-4 py-2.5 font-medium">{e.name}</td>
                  <td className="px-4 py-2.5">{e.display_name || <span className="text-ink-3">—</span>}</td>
                  <td className="px-4 py-2.5 text-ink-2">{standardName(e.display_name) !== e.display_name && <div>{standardName(e.display_name)}</div>}{e.alias || <span className="text-ink-3">—</span>}</td>
                  <td className="px-4 py-2.5 text-[12.5px] text-ink-2 tabular-nums">
                    {[e.material1 ? `${e.material1}×${e.amount1}` : "", e.material2 ? `${e.material2}×${e.amount2}` : ""]
                      .filter(Boolean)
                      .join(" + ") || "—"}
                  </td>
                  <td className="px-4 py-2.5 text-[12.5px] text-ink-2">
                    {e.artifact_key || "—"}
                  </td>
                  <td className="px-4 py-2.5 text-center text-[12.5px] text-ink-2 tabular-nums">
                    {!e.artifact_key
                      ? "—"
                      : e.artifact_amount && e.artifact_amount > 0
                        ? e.artifact_amount
                        : "0（无需神器）"}
                  </td>
                  <td className="px-4 py-2.5">
                    <div className="flex justify-end gap-1">
                      <button
                        type="button"
                        aria-label="编辑"
                        onClick={() => openEdit(e)}
                        className="rounded-lg p-1.5 text-ink-2 transition-colors hover:bg-black/5 hover:text-accent"
                      >
                        <Pencil size={15} />
                      </button>
                      <button
                        type="button"
                        aria-label="删除"
                        onClick={() => void remove(e)}
                        className="rounded-lg p-1.5 text-ink-2 transition-colors hover:bg-danger/10 hover:text-danger"
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={9} className="px-4 py-10 text-center text-[13px] text-ink-3">
                    没有匹配的装备
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {(creating || editing) && (
        <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/30 p-4 sm:p-5" onClick={closeModal}>
          <div
            className="animate-rise my-auto max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-2xl bg-white p-6 shadow-pop"
            onClick={(ev) => ev.stopPropagation()}
          >
            <div className="mb-5 flex items-center justify-between">
              <h3 className="text-[17px] font-semibold">{editing ? "编辑装备" : "新增装备"}</h3>
              <button
                type="button"
                aria-label="关闭"
                onClick={closeModal}
                className="rounded-lg p-1 text-ink-3 hover:bg-black/5"
              >
                <X size={18} />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <Field label="分类 *">
                <input className="input" value={form.category} onChange={(e) => set("category", e.target.value)} placeholder="如 板甲 / 武器" />
              </Field>
              <Field label="部位">
                <input className="input" value={form.part} onChange={(e) => set("part", e.target.value)} placeholder="如 板甲防具 / 斧头" />
              </Field>
              <Field label="装备名（套装/原名）*">
                <input className="input" value={form.name} onChange={(e) => set("name", e.target.value)} placeholder="如 远征" />
              </Field>
              <Field label="装备全称（AI 匹配优先）">
                <input className="input" value={form.displayName} onChange={(e) => set("displayName", e.target.value)} placeholder="如 远征甲" />
              </Field>
              <Field label="别称（多个用、或 / 分隔，便于 AI 搜索）">
                <input
                  className="input col-span-2"
                  value={form.alias}
                  onChange={(e) => set("alias", e.target.value)}
                  placeholder="如 远甲、远征盔甲"
                />
              </Field>
              <Field label="材料 1">
                <input className="input" value={form.material1} onChange={(e) => set("material1", e.target.value)} placeholder="木/铁/石/棉/皮" />
              </Field>
              <Field label="用量 1">
                <input
                  type="number"
                  min={0}
                  className="input"
                  value={form.amount1}
                  onChange={(e) => set("amount1", Number(e.target.value))}
                />
              </Field>
              <Field label="材料 2">
                <input className="input" value={form.material2} onChange={(e) => set("material2", e.target.value)} placeholder="木/铁/石/棉/皮" />
              </Field>
              <Field label="用量 2">
                <input
                  type="number"
                  min={0}
                  className="input"
                  value={form.amount2}
                  onChange={(e) => set("amount2", Number(e.target.value))}
                />
              </Field>
              <Field label="神器 KEY">
                <input className="input" value={form.artifactKey} onChange={(e) => set("artifactKey", e.target.value)} placeholder="如 远征(铁)" />
              </Field>
              <Field label="神器数量（0=无需神器）">
                <input
                  type="number"
                  min={0}
                  max={99}
                  step={1}
                  className="input"
                  value={form.artifactAmount}
                  onChange={(e) => {
                    const n = Math.floor(Number(e.target.value));
                    set("artifactAmount", Number.isFinite(n) ? Math.max(0, Math.min(99, n)) : 0);
                  }}
                />
              </Field>
              <Field label="排序">
                <input
                  type="number"
                  className="input"
                  value={form.sortOrder}
                  onChange={(e) => set("sortOrder", Number(e.target.value))}
                />
              </Field>
              <Field label="装备图片（1:1，非 1:1 会自动裁剪显示）">
                <div className="flex items-center gap-3">
                  <label className="cursor-pointer overflow-hidden rounded-lg border border-dashed border-border bg-muted p-0.5">
                    {form.imageUrl ? (
                      <img src={form.imageUrl} alt="装备" className="block h-16 w-16 rounded-md object-cover" />
                    ) : (
                      <span className="flex h-16 w-16 items-center justify-center text-[13px] text-ink-3">
                        <ImagePlus className="mr-1 inline h-4 w-4" />
                        上传
                      </span>
                    )}
                    <input type="file" accept="image/*" className="hidden" onChange={(e) => readImageIntoForm(e.target.files?.[0] ?? null)} />
                  </label>
                  {form.imageUrl && (
                    <button type="button" className="text-[13px] text-danger" onClick={() => set("imageUrl", "")}>
                      移除
                    </button>
                  )}
                </div>
              </Field>
            </div>

            <div className="mt-6 flex justify-end gap-2">
              <button type="button" onClick={closeModal} className="btn-secondary px-5">
                取消
              </button>
              <button type="button" onClick={() => void submit()} disabled={busy} className="btn-primary px-6 disabled:opacity-50">
                {busy ? "保存中…" : "保存"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-[12.5px] font-medium text-ink-2">{label}</span>
      {children}
    </label>
  );
}
