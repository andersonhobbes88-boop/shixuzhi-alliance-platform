"use client";
import {itemName} from "@/lib/catalog/goods";
import { previewImport } from "./preview-import";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FileDropInput } from "@/components/ui/file-drop-input";
import { confirmDialog } from "@/components/ui/confirm-dialog";
import { centerToast } from "@/components/notify/center-toast";
import { ensureSensitiveByPolicy } from "@/lib/ui/sensitive";
import { GOODS_CATS } from "@/lib/goods-cats";
import { GoodsAiImporter } from "@/components/admin/goods-ai-importer";

export interface GoodsItem {
  id: number;
  cat1: string;
  cat2: string;
  raw: string;
  name: string;
  level: number | null;
  quality: string;
  icon_url: string;
  source: string;
  sort: number;
}

const CAT1_LIST = Object.keys(GOODS_CATS);

interface EditForm {
  id: number | null;
  cat1: string;
  cat2: string;
  raw: string;
  name: string;
  level: string;
  quality: string;
  iconUrl: string;
  source: string;
  sort: string;
}

const EMPTY_FORM: EditForm = { id: null, cat1: "坐骑", cat2: "速度坐骑", raw: "", name: "", level: "", quality: "", iconUrl: "", source: "", sort: "0" };

export function GoodsPanel() {
  const [items, setItems] = useState<GoodsItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [cat1, setCat1] = useState("");
  const [cat2, setCat2] = useState("");
  const [q, setQ] = useState("");
  const [editing, setEditing] = useState<EditForm | null>(null);
  const [busy, setBusy] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  const [importing, setImporting] = useState(false);
  const flash = useCallback((type: "ok" | "err", message: string) => {
    centerToast({ kind: type, message });
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/admin/goods", { cache: "no-store" });
      const json = (await res.json()) as { data?: GoodsItem[]; error?: string };
      if (!res.ok || !json.data) {
        flash("err", json.error ?? "读取物品库失败");
        return;
      }
      setItems(json.data);
    } catch {
      flash("err", "网络异常，读取物品库失败");
    } finally {
      setLoading(false);
    }
  }, [flash]);

  useEffect(() => {
    void load();
  }, [load]);

  const cat2Options = useMemo(() => {
    if (editing) return GOODS_CATS[editing.cat1] ?? [];
    if (cat1) return GOODS_CATS[cat1] ?? [];
    return [...new Set(items.map((i) => i.cat2))];
  }, [editing, cat1, items]);

  const filtered = useMemo(() => {
    const kw = q.trim().toLowerCase();
    return items.filter((it) => {
      if (cat1 && it.cat1 !== cat1) return false;
      if (cat2 && it.cat2 !== cat2) return false;
      if (!kw) return true;
      return `${it.raw} ${itemName(it.raw).name} ${it.name} ${it.source} ${itemName(it.raw).pending ? "待核":""}`.toLowerCase().includes(kw);
    });
  }, [items, cat1, cat2, q]);

  /* ---------- 编辑 / 删除 ---------- */
  const openCreate = () => setEditing({ ...EMPTY_FORM, sort: String(items.length + 1) });
  const openEdit = (it: GoodsItem) =>
    setEditing({
      id: it.id,
      cat1: it.cat1,
      cat2: it.cat2,
      raw: it.raw,
      name: it.name,
      level: it.level == null ? "" : String(it.level),
      quality: it.quality,
      iconUrl: it.icon_url,
      source: it.source,
      sort: String(it.sort),
    });

  const saveEdit = async () => {
    if (!editing) return;
    if (!editing.cat1.trim() || !editing.cat2.trim() || !editing.raw.trim()) {
      flash("err", "一级分类 / 二级分类 / 完整名称 均必填");
      return;
    }
    setBusy(true);
    try {
      const token = await ensureSensitiveByPolicy("equipment.write", "保存物品属于敏感操作，请输入敏感操作密码");
      if (token === null) return;
      const res = await fetch("/api/admin/goods", {
        method: editing.id ? "PUT" : "POST",
        headers: { "Content-Type": "application/json", ...(token ? { "X-Sensitive-Token": token } : {}) },
        body: JSON.stringify({
          id: editing.id,
          cat1: editing.cat1,
          cat2: editing.cat2,
          raw: editing.raw,
          name: editing.name,
          level: editing.level === "" ? null : Number(editing.level),
          quality: editing.quality,
          iconUrl: editing.iconUrl,
          source: editing.source,
          sort: Number(editing.sort) || 0,
        }),
      });
      const json = (await res.json()) as { data?: GoodsItem; error?: string };
      if (!res.ok || !json.data) {
        flash("err", json.error ?? "保存失败");
        return;
      }
      flash("ok", editing.id ? "已更新物品" : "已新增物品");
      await load();
      setEditing(null);
    } catch {
      flash("err", "网络异常，保存失败");
    } finally {
      setBusy(false);
    }
  };

  const remove = async (it: GoodsItem) => {
    const ok = await confirmDialog({ title: "删除物品", description: `确定删除「${it.raw}」？该操作不可恢复。`, actionText: "删除", danger: true });
    if (!ok) return;
    try {
      const token = await ensureSensitiveByPolicy("equipment.write", "删除物品属于敏感操作，请输入敏感操作密码");
      if (token === null) return;
      const res = await fetch(`/api/admin/goods?id=${it.id}`, {
        method: "DELETE",
        headers: token ? { "X-Sensitive-Token": token } : {},
      });
      const json = (await res.json()) as { data?: { ok: boolean }; error?: string };
      if (!res.ok || !json.data) {
        flash("err", json.error ?? "删除失败");
        return;
      }
      flash("ok", "已删除");
      setItems((list) => list.filter((x) => x.id !== it.id));
    } catch {
      flash("err", "网络异常，删除失败");
    }
  };

  /* ---------- Excel 导出 / 导入 ---------- */
  const exportExcel = async () => {
    try {
      const res = await fetch("/api/admin/goods/excel", { cache: "no-store" });
      if (!res.ok) {
        const j = (await res.json().catch(() => ({}))) as { error?: string };
        flash("err", j.error ?? "导出失败");
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "品货库-物品库.xlsx";
      a.click();
      URL.revokeObjectURL(url);
      flash("ok", "已导出");
    } catch {
      flash("err", "网络异常，导出失败");
    }
  };

  const importExcel = async (file: File) => {
    setImporting(true);
    try {
      const token = await ensureSensitiveByPolicy("equipment.excel", "导入物品库属于敏感操作，请输入敏感操作密码");
      if (token === null) return;
      const fd = new FormData();
      fd.append("file", file);
      fd.append("mode","merge");
      const res = await previewImport("/api/admin/goods/excel", {
        method: "POST",
        headers: token ? { "X-Sensitive-Token": token } : {},
        body: fd,
      });
      if (!res) return;
      const json = (await res.json()) as { data?: { total: number; mode: string }; error?: string };
      if (!res.ok || !json.data) {
        flash("err", json.error ?? "导入失败");
        return;
      }
      flash("ok", `导入完成（${json.data.mode === "replace" ? "整库替换" : "合并"}，共 ${json.data.total} 条）`);
      await load();
    } catch {
      flash("err", "网络异常，导入失败");
    } finally {
      setImporting(false);
    }
  };

  /* ---------- 管线初始化（列表为空时） ---------- */
  const seeding = useRef(false);
  const seedFromPipeline = async () => {
    if (seeding.current) return;
    seeding.current = true;
    try {
      const pre = await fetch("/api/admin/goods/seed", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dryRun: true }),
      });
      const preJson = (await pre.json()) as {
        data?: { total: number; withIcons: number; missingIcons: string[]; source?: string; canCommit?: boolean };
        error?: string;
      };
      if (!pre.ok || !preJson.data) {
        flash("err", preJson.error ?? "预检失败");
        return;
      }
      const d = preJson.data;
      // 防呆：缺图 > 0 时禁止覆盖写入（防止无图数据覆盖库内已有图标）
      if (d.canCommit === false) {
        confirmDialog({
          title: "初始化数据不完整",
          description: `初始化数据共 ${d.total} 条，但只有 ${d.withIcons} 条带图标（缺图 ${d.missingIcons.length} 条）。为防止无图数据覆盖库内已有图标，已拒绝写入。请先更新 seed 数据文件后重试。`,
          actionText: "知道了",
        }).catch(() => {});
        return;
      }
      const ok = await confirmDialog({
        title: "从品货管线初始化",
        description: `将写入 ${d.total} 条物品（含图标 ${d.withIcons} 条${d.missingIcons.length ? `，缺图 ${d.missingIcons.length} 条` : ""}，数据源：${d.source === "builtin" ? "内置 seed" : "品货管线"}）。已存在的条目会被覆盖更新，继续？`,
        actionText: "开始初始化",
      });
      if (!ok) return;
      const token = await ensureSensitiveByPolicy("equipment.write", "初始化物品库属于敏感操作，请输入敏感操作密码");
      if (token === null) return;
      const res = await fetch("/api/admin/goods/seed", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(token ? { "X-Sensitive-Token": token } : {}) },
        body: JSON.stringify({ dryRun: false }),
      });
      const json = (await res.json()) as { data?: { written: number; total: number }; error?: string };
      if (!res.ok || !json.data) {
        flash("err", json.error ?? "初始化失败");
        return;
      }
      flash("ok", `初始化完成：写入 ${json.data.written}/${json.data.total} 条`);
      await load();
    } catch {
      flash("err", "网络异常，初始化失败");
    } finally {
      seeding.current = false;
    }
  };

  return (
    <div className="space-y-4">
      {/* 顶栏 */}
      <div className="flex flex-wrap items-center gap-2">
        <div>
          <h2 className="text-lg font-semibold">物品库</h2>
          <p className="text-xs text-ink-3">品货服务货品台账：坐骑 / 地图 / 宝箱 / 家园 / 补给品等，共 {items.length} 条</p>
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setAiOpen(true)}
            className="btn-primary px-3.5 py-1.5 text-xs"
          >
            截图识别录入
          </button>
          <button
            type="button"
            onClick={exportExcel}
            className="btn-secondary px-3.5 py-1.5 text-xs"
          >
            导出 Excel
          </button>
          <div className="w-32">
            <FileDropInput onChange={(file) => void importExcel(file)} triggerLabel="导入 Excel" accept=".xlsx,.xls" disabled={importing} loading={importing} />
          </div>
        </div>
      </div>

      {/* 筛选 + 导入 */}
      <div className="card flex flex-wrap items-center gap-2 p-3">
        <select
          value={cat1}
          onChange={(e) => {
            setCat1(e.target.value);
            setCat2("");
          }}
          className="input h-8 !w-auto px-2 !text-xs"
        >
          <option value="">全部一级分类</option>
          {CAT1_LIST.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
        <select
          value={cat2}
          onChange={(e) => setCat2(e.target.value)}
          className="input h-8 !w-auto px-2 !text-xs"
        >
          <option value="">全部二级分类</option>
          {cat2Options.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="搜索名称 / 来源"
          className="input h-8 !w-44 !text-xs"
        />
        <span className="text-xs text-ink-3">{filtered.length} 条</span>
        <span className="ml-auto text-xs text-ink-3">增量导入 · 缺图保留</span>
        <button
          type="button"
          onClick={openCreate}
          className="btn-secondary px-3.5 py-1.5 text-xs"
        >
          新增物品
        </button>
      </div>

      {/* 空态 */}
      {!loading && items.length === 0 && (
        <div className="card border-dashed p-8 text-center">
          <p className="text-sm text-ink-3">物品库为空。可从品货管线产物一键初始化 372 条（含图标），或通过 Excel 导入 / 截图识别录入。</p>
          <button
            type="button"
            onClick={() => void seedFromPipeline()}
            className="mt-3 btn-primary px-4 py-2 text-xs"
          >
            从品货管线初始化
          </button>
        </div>
      )}

      {/* 列表 */}
      <div className="card overflow-x-auto p-0">
        <table className="w-full min-w-[960px] text-xs">
          <thead>
            <tr className="border-b border-line-soft text-left text-ink-3">
              <th className="px-3 py-2 font-medium">图标</th>
              <th className="px-3 py-2 font-medium">序</th>
              <th className="px-3 py-2 font-medium">一级分类</th>
              <th className="px-3 py-2 font-medium">二级分类</th>
              <th className="px-3 py-2 font-medium">完整名称</th>
              <th className="px-3 py-2 font-medium">纯名称</th>
              <th className="px-3 py-2 font-medium">等级</th>
              <th className="px-3 py-2 font-medium">品质</th>
              <th className="px-3 py-2 font-medium">来源</th>
              <th className="px-3 py-2 text-right font-medium">操作</th>
            </tr>
          </thead>
          <tbody>
            {loading && (
              <tr>
                <td colSpan={10} className="px-3 py-10 text-center text-ink-3">
                  加载中…
                </td>
              </tr>
            )}
            {!loading && filtered.length === 0 && items.length > 0 && (
              <tr>
                <td colSpan={10} className="px-3 py-10 text-center text-ink-3">
                  当前筛选条件下暂无物品
                </td>
              </tr>
            )}
            {filtered.map((it) => (
              <tr key={it.id} className="border-b border-line-soft/60 last:border-0 hover:bg-accent/[0.04]">
                <td className="px-3 py-2">
                  {it.icon_url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={it.icon_url} alt={it.raw} className="size-10 rounded-md border border-line-soft object-cover" />
                  ) : (
                    <div className="grid size-10 place-items-center rounded-md border border-dashed border-line-soft text-[10px] text-ink-3">无图</div>
                  )}
                </td>
                <td className="px-3 py-2 tabular-nums text-ink-3">{it.sort}</td>
                <td className="px-3 py-2">{it.cat1}</td>
                <td className="px-3 py-2">{it.cat2}</td>
                <td className="px-3 py-2 font-medium">{itemName(it.raw).name}
                  {itemName(it.raw).name!==it.raw && <small className="block text-ink-3">旧称 {it.raw}</small>}
                  {itemName(it.raw).pending && <small className="ml-2 text-warning">待核</small>}
                </td>
                <td className="px-3 py-2 text-ink-3">{it.name}</td>
                <td className="px-3 py-2 tabular-nums">{it.level ?? "-"}</td>
                <td className="px-3 py-2">
                  {it.quality ? (
                    <span className={`rounded-full px-2 py-0.5 text-[10px] ${it.quality === "异色" ? "bg-accent/12 text-accent" : "bg-black/[0.04] text-ink-3"}`}>
                      {it.quality}
                    </span>
                  ) : (
                    "-"
                  )}
                </td>
                <td className="max-w-[180px] truncate px-3 py-2 text-ink-3" title={it.source}>
                  {it.source || "-"}
                </td>
                <td className="px-3 py-2 text-right">
                  <button type="button" onClick={() => openEdit(it)} className="rounded px-2 py-1 text-xs text-ink-2 hover:bg-accent/10 hover:text-accent">
                    编辑
                  </button>
                  <button type="button" onClick={() => void remove(it)} className="rounded px-2 py-1 text-xs text-danger hover:bg-danger/10">
                    删除
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* 编辑弹窗 */}
      {editing && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/50 p-4" onClick={() => setEditing(null)}>
          <div className="card max-h-[88vh] w-full max-w-lg overflow-y-auto p-5" onClick={(e) => e.stopPropagation()}>
            <h3 className="mb-4 text-base font-semibold">{editing.id ? "编辑物品" : "新增物品"}</h3>
            <div className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <label className="space-y-1">
                  <span className="text-ink-3">一级分类 *</span>
                  <select
                    value={editing.cat1}
                    onChange={(e) => setEditing({ ...editing, cat1: e.target.value, cat2: "" })}
                    className="input h-8 w-full"
                  >
                    {CAT1_LIST.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="text-ink-3">二级分类 *</span>
                  <select
                    value={editing.cat2}
                    onChange={(e) => setEditing({ ...editing, cat2: e.target.value })}
                    className="input h-8 w-full"
                  >
                    <option value="">（自定义）</option>
                    {(GOODS_CATS[editing.cat1] ?? []).map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                  {!editing.cat2 && (
                    <input
                      value={editing.cat2}
                      onChange={(e) => setEditing({ ...editing, cat2: e.target.value })}
                      placeholder="自定义二级分类"
                      className="input h-8 w-full"
                    />
                  )}
                </label>
              </div>
              <label className="block space-y-1">
                <span className="text-ink-3">完整名称 *（如 异色-8级巨齿野猪 / 6级远征宝箱）</span>
                <input
                  value={editing.raw}
                  onChange={(e) => setEditing({ ...editing, raw: e.target.value })}
                  className="input h-8 w-full"
                />
              </label>
              <div className="grid grid-cols-3 gap-3">
                <label className="space-y-1">
                  <span className="text-ink-3">纯名称</span>
                  <input
                    value={editing.name}
                    onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                    placeholder="留空自动从名称解析"
                    className="input h-8 w-full"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-ink-3">等级</span>
                  <input
                    value={editing.level}
                    onChange={(e) => setEditing({ ...editing, level: e.target.value.replace(/[^\d]/g, "") })}
                    placeholder="如 8"
                    className="input h-8 w-full"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-ink-3">品质</span>
                  <input
                    value={editing.quality}
                    onChange={(e) => setEditing({ ...editing, quality: e.target.value })}
                    placeholder="异色 / 稀有 / 罕见 / 史诗"
                    className="input h-8 w-full"
                  />
                </label>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <label className="space-y-1">
                  <span className="text-ink-3">排序</span>
                  <input
                    value={editing.sort}
                    onChange={(e) => setEditing({ ...editing, sort: e.target.value.replace(/[^\d]/g, "") })}
                    className="input h-8 w-full"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-ink-3">来源</span>
                  <input
                    value={editing.source}
                    onChange={(e) => setEditing({ ...editing, source: e.target.value })}
                    className="input h-8 w-full"
                  />
                </label>
              </div>
              <div className="space-y-1">
                <span className="text-ink-3">图标（单击区域后可直接 Ctrl+V 粘贴截图，双击打开文件选择）</span>
                <FileDropInput
                  previewUrl={editing.iconUrl || null}
                  hasFile={Boolean(editing.iconUrl)}
                  onChange={(file) => {
                    const reader = new FileReader();
                    reader.onload = () => setEditing((prev) => (prev ? { ...prev, iconUrl: String(reader.result ?? "") } : prev));
                    reader.readAsDataURL(file);
                  }}
                />
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="rounded-md border border-line-soft px-4 py-1.5 text-xs hover:bg-accent hover:text-accent-foreground"
              >
                取消
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void saveEdit()}
                className="btn-primary px-4 py-1.5 text-xs disabled:opacity-50"
              >
                {busy ? "保存中…" : "保存"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* AI 识别录入 */}
      {aiOpen && (
        <GoodsAiImporter
          onClose={() => setAiOpen(false)}
          onDone={() => {
            setAiOpen(false);
            void load();
          }}
        />
      )}
    </div>
  );
}
