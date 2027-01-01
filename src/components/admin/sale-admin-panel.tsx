"use client";
import {recognitionFetch} from "@/lib/ui/recognition";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Boxes, MapPinned, Package, RefreshCw, Sparkles, Trash2, UploadCloud, Warehouse, X } from "lucide-react";
import { centerToast } from "@/components/notify/center-toast";
import { confirmDialog } from "@/components/ui/confirm-dialog";
import { EQUIPMENT_LEVELS } from "@/lib/calc/types";
import { INVENTORY_MATERIALS } from "@/lib/ai/material-normalize";

import { GridReview } from "@/components/admin/grid-review";

type InventoryKind = "raw" | "semi";

interface InvRow {
  kind: InventoryKind;
  material: string;
  tier: string;
  quantity: number;
}

/** 待入库行：带稳定 id（编辑品类/材料/档位/数量时定位，不依赖 rowKey） */
interface PendingRow extends InvRow {
  id: string;
}

interface InvPrices {
  raw: Record<string, number>;
  semi: Record<string, number>;
}

const CITIES: { key: "yellow" | "red" | "green" | "white"; label: string }[] = [
  { key: "yellow", label: "阿图姆仓库" },
  { key: "red", label: "丹峰城寨仓库" },
  { key: "green", label: "望帝仓库" },
  { key: "white", label: "格里仓库" },
];

const KIND_LABEL: Record<InventoryKind, string> = { semi: "半成品", raw: "原材料" };
const MAX_IMAGES = 3;

function readFileAsDataURL(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = reject;
    r.readAsDataURL(file);
  });
}

function fmtSilver(n: number): string {
  return Math.round(n).toLocaleString("en-US");
}

function rowKey(kind: InventoryKind, material: string, tier: string) {
  return `${kind}|${material}|${tier}`;
}

/** 库存管理-材料仓库：阿图姆/丹峰城寨/望帝/格里仓库 × 半成品/原材料，AI 识别入库 + 手动修正 + 价值估算 */
export function SaleAdminPanel() {
  const [city, setCity] = useState<(typeof CITIES)[number]["key"]>("yellow");
  const [rows, setRows] = useState<InvRow[]>([]);
  const [prices, setPrices] = useState<InvPrices>({ raw: {}, semi: {} });
  const [loading, setLoading] = useState(true);

  // AI 识别
  const [thumbs, setThumbs] = useState<string[]>([]);
  const [recognizing, setRecognizing] = useState(false);
  const [pending, setPending] = useState<PendingRow[]>([]);
  const [committing, setCommitting] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  /** 编辑待入库行的品类/材料/档位/数量；改键后与同键行自动合并数量（识别错误可当场纠正） */
  function updatePendingRow(id: string, patch: Partial<Omit<PendingRow, "id">>) {
    const cur = pending.find((it) => it.id === id);
    if (!cur) return;
    const next = { ...cur, ...patch };
    const nk = rowKey(next.kind, next.material, next.tier);
    const conflict = pending.find((it) => it.id !== id && rowKey(it.kind, it.material, it.tier) === nk);
    if (conflict) {
      setPending((arr) =>
        arr
          .map((it) => (it.id === conflict.id ? { ...it, quantity: it.quantity + next.quantity } : it))
          .filter((it) => it.id !== id),
      );
      centerToast({ kind: "info", message: `已并入同项：${KIND_LABEL[next.kind]} ${next.material}${next.tier}` });
      return;
    }
    setPending((arr) => arr.map((it) => (it.id === id ? next : it)));
  }

  // 手动数量编辑（key → 输入值）
  const [edits, setEdits] = useState<Record<string, string>>({});

  const load = useCallback(async (c: string) => {
    setLoading(true);
    try {
      const res = await fetch(`/api/admin/inventory?city=${c}`);
      const json = (await res.json()) as { data?: { rows: InvRow[]; prices: InvPrices }; error?: string };
      if (!res.ok || !json.data) {
        centerToast({ kind: "err", message: json.error ?? "读取库存失败" });
        setRows([]);
        return;
      }
      setRows(json.data.rows);
      setPrices(json.data.prices);
    } catch {
      centerToast({ kind: "err", message: "读取库存失败" });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load(city);
    setEdits({});
  }, [city, load]);

  const cityLabel = CITIES.find((c) => c.key === city)?.label ?? city;

  // —— 价值估算 ——
  const priceOf = useCallback(
    (kind: InventoryKind, material: string, tier: string) => {
      const table = kind === "raw" ? prices.raw : prices.semi;
      return Number(table[`${material}:${tier}`]) || 0;
    },
    [prices],
  );

  const kindValue = useCallback(
    (kind: InventoryKind) =>
      rows.filter((r) => r.kind === kind).reduce((sum, r) => sum + r.quantity * priceOf(r.kind, r.material, r.tier), 0),
    [rows, priceOf],
  );

  const semiRows = useMemo(() => rows.filter((r) => r.kind === "semi"), [rows]);
  const rawRows = useMemo(() => rows.filter((r) => r.kind === "raw"), [rows]);

  // —— 上传与识别 ——
  async function addFiles(files: FileList | File[] | null) {
    if (!files || !("length" in files) || files.length === 0) return;
    const room = MAX_IMAGES - thumbs.length;
    if (room <= 0) {
      centerToast({ kind: "warn", message: `一次最多 ${MAX_IMAGES} 张截图，请先识别入库后再添加` });
      return;
    }
    const picked = Array.from(files).slice(0, room);
    const dataUris: string[] = [];
    for (const f of picked) {
      if (!f.type.startsWith("image/")) continue;
      if (f.size > 10 * 1024 * 1024) {
        centerToast({ kind: "warn", message: `「${f.name}」超过 10MB，请压缩后上传` });
        continue;
      }
      dataUris.push(await readFileAsDataURL(f));
    }
    if (dataUris.length) setThumbs((t) => [...t, ...dataUris].slice(-MAX_IMAGES));
  }

  function addPending(items: InvRow[]) {
    // 与现有待入库清单合并累加（行带稳定 id 供编辑定位）
    setPending((prev) => {
      const map = new Map(prev.map((p) => [rowKey(p.kind, p.material, p.tier), { ...p }]));
      for (const it of items) {
        const k = rowKey(it.kind, it.material, it.tier);
        const exist = map.get(k);
        if (exist) exist.quantity += it.quantity;
        else map.set(k, { ...it, id: crypto.randomUUID() });
      }
      return Array.from(map.values());
    });
  }

  async function recognize() {
    if (!thumbs.length || recognizing) return;
    setRecognizing(true);
    try {
      const res = await recognitionFetch("/api/admin/inventory/recognize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ images: thumbs }),
      });
      const json = (await res.json()) as {
        data?: { items: InvRow[]; noTierCount: number; anomalies: number; review?: string[] };
        error?: string;
      };
      if (!res.ok || !json.data) {
        centerToast({ kind: "err", message: json.error ?? "识别失败" });
        return;
      }
      const { items, noTierCount, anomalies } = json.data;
      if (!items.length) {
        centerToast({ kind: "warn", message: json.data.review?.[0] ?? "未识别到有效材料，请换一张更清晰的截图" });
        return;
      }
      addPending(items);
      setThumbs([]);
      const tips: string[] = [`识别到 ${items.length} 项材料`];
      if (json.data.review?.length) tips.push(json.data.review.slice(0, 3).join("，"));
      if (noTierCount) tips.push(`${noTierCount} 项缺档位已忽略`);
      if (anomalies) tips.push(`${anomalies} 项异常数量已忽略`);
      centerToast({ kind: tips.length > 1 ? "warn" : "ok", message: tips.join("，"), duration: 3200 });
    } catch {
      centerToast({ kind: "err", message: "识别失败，请重试" });
    } finally {
      setRecognizing(false);
    }
  }

  async function commitPending() {
    if (!pending.length || committing || recognizing) return;
    // 快照语义：本次识别结果 = 该城对应仓库的最新状态，确认后整仓覆盖（非累加）
    const kinds = Array.from(new Set(pending.map((p) => p.kind)));
    const kindText = kinds
      .map((k) => KIND_LABEL[k])
      .sort((a, b) => (a === "半成品" ? -1 : b === "半成品" ? 1 : 0))
      .join("、");
    const ok = await confirmDialog({
      title: `覆盖${cityLabel}仓库？`,
      description: `将以本次识别结果作为${cityLabel}最新仓库状态，替换${cityLabel}的${kindText}仓库全部库存（未识别到的材料将清零）。请确认截图为完整仓库清单。`,
      actionText: `确认覆盖${cityLabel}`,
      danger: true,
    });
    if (!ok) return;
    setCommitting(true);
    try {
      const res = await fetch("/api/admin/inventory", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ city, items: pending.map(({ kind, material, tier, quantity }) => ({ kind, material, tier, quantity })) }),
      });
      const json = (await res.json()) as { data?: { replaced: number }; error?: string };
      if (!res.ok || !json.data) {
        centerToast({ kind: "err", message: json.error ?? "入库失败" });
        return;
      }
      centerToast({ kind: "ok", message: `${cityLabel}已按最新仓库状态覆盖，共 ${json.data.replaced} 项` });
      setPending([]);
      load(city);
    } catch {
      centerToast({ kind: "err", message: "入库失败，请重试" });
    } finally {
      setCommitting(false);
    }
  }

  // —— 手动修正数量 ——
  async function saveEdit(row: InvRow) {
    const key = rowKey(row.kind, row.material, row.tier);
    const raw = edits[key];
    if (raw === undefined) return;
    const n = Math.floor(Number(raw));
    if (!Number.isFinite(n) || n < 0 || n > 9_999_999) {
      centerToast({ kind: "warn", message: "数量需为 0 ~ 9999999 的整数" });
      return;
    }
    if (n === row.quantity) {
      setEdits((e) => {
        const { [key]: _drop, ...rest } = e;
        return rest;
      });
      return;
    }
    try {
      const res = await fetch("/api/admin/inventory", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ city, kind: row.kind, material: row.material, tier: row.tier, quantity: n }),
      });
      const json = (await res.json()) as { data?: { ok: boolean }; error?: string };
      if (!res.ok || !json.data?.ok) {
        centerToast({ kind: "err", message: json.error ?? "修正失败" });
        return;
      }
      centerToast({ kind: "ok", message: n === 0 ? "该行已删除" : "数量已更新" });
      setEdits((e) => {
        const { [key]: _drop, ...rest } = e;
        return rest;
      });
      load(city);
    } catch {
      centerToast({ kind: "err", message: "修正失败，请重试" });
    }
  }

  async function deleteRow(row: InvRow) {
    const key = rowKey(row.kind, row.material, row.tier);
    try {
      const res = await fetch("/api/admin/inventory", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ city, kind: row.kind, material: row.material, tier: row.tier, quantity: 0 }),
      });
      const json = (await res.json()) as { data?: { ok: boolean }; error?: string };
      if (!res.ok || !json.data?.ok) {
        centerToast({ kind: "err", message: json.error ?? "删除失败" });
        return;
      }
      centerToast({ kind: "ok", message: "该行已删除" });
      setEdits((e) => {
        const { [key]: _drop, ...rest } = e;
        return rest;
      });
      load(city);
    } catch {
      centerToast({ kind: "err", message: "删除失败，请重试" });
    }
  }

  async function clearCity() {
    const ok = await confirmDialog({
      title: `清空${cityLabel}？`,
      description: "将删除该城市全部半成品与原材料库存记录，此操作不可恢复。出售开关与材料市价不受影响。",
      actionText: "确认清空",
      danger: true,
    });
    if (!ok) return;
    try {
      const res = await fetch(`/api/admin/inventory?city=${city}`, { method: "DELETE" });
      const json = (await res.json()) as { data?: { ok: boolean }; error?: string };
      if (!res.ok || !json.data?.ok) {
        centerToast({ kind: "err", message: json.error ?? "清空失败" });
        return;
      }
      centerToast({ kind: "ok", message: `${cityLabel}已清空` });
      load(city);
    } catch {
      centerToast({ kind: "err", message: "清空失败，请重试" });
    }
  }

  return (
    <div>
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-semibold text-ink">
            <Warehouse className="h-5 w-5 text-accent" />
            材料仓库
          </h2>
          <p className="mt-1 text-[12px] text-ink-3">
            四城仓库独立记账；上传截图请使用完整仓库清单，确认后按「最新仓库状态」整体覆盖（非累加）；前台采买装备会自动扣减对应半成品库存；材料价值按当前市价实时估算，仅供备货参考。
          </p>
        </div>
        <button
          type="button"
          className="btn-secondary h-9 px-3 text-[12px] text-danger"
          onClick={clearCity}
          disabled={loading}
        >
          <Trash2 className="mr-1 inline h-3.5 w-3.5" />
          清空{cityLabel}
        </button>
      </div>

      {/* 三城切换 */}
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <MapPinned className="h-4 w-4 text-ink-3" />
        {CITIES.map((c) => (
          <button
            key={c.key}
            type="button"
            disabled={recognizing || committing || pending.length > 0 || thumbs.length > 0}
            title={pending.length || thumbs.length ? "请先处理或清空本城截图和待入库记录" : undefined}
            onClick={() => setCity(c.key)}
            className={`h-9 rounded-pill px-4 text-[13px] font-medium transition-colors ${
              city === c.key ? "bg-accent text-white shadow-sm" : "bg-black/4 text-ink-2 hover:bg-black/8"
            }`}
          >
            {c.label}
          </button>
        ))}
      </div>

      <GridReview key={city} city={cityLabel} disabled={recognizing || committing || loading} onAdd={addPending} />

      {/* AI 识别入库 */}
      <div className="mb-4 rounded-card border border-border bg-card p-4 shadow-sm">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h3 className="flex items-center gap-1.5 text-[13px] font-semibold text-ink-2">
            <Sparkles className="h-4 w-4 text-accent" />
            AI 识别入库（{cityLabel}）
            <span className="ml-1 font-normal text-ink-3">识别规则与材料回收一致，半成品 / 原材料自动归类</span>
          </h3>
          <button
            type="button"
            className="btn-primary h-9 px-4 text-[12px]"
            disabled={recognizing || committing || !thumbs.length}
            onClick={recognize}
          >
            {recognizing ? "识别中…" : "开始识别"}
          </button>
        </div>

        {/* 上传区：单击 / 双击选文件，支持粘贴与拖拽 */}
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          multiple
          className="hidden"
          onChange={(e) => {
            addFiles(e.target.files);
            e.target.value = "";
          }}
        />
        <div
          role="button"
          tabIndex={0}
          aria-label="上传仓库截图"
          className={`cursor-pointer rounded-xl border-2 border-dashed p-4 text-center transition-colors focus:outline-none ${
            dragOver ? "border-accent bg-accent/5" : "border-border hover:border-accent/50 hover:bg-accent/[0.03] focus:border-accent focus:bg-accent/5"
          }`}
          onClick={(e) => {
            // 单击=选中区域（聚焦后可直接 Ctrl+V 粘贴），不弹文件框；区域内按钮（移除截图等）不处理
            if ((e.target as HTMLElement).closest("button")) return;
            (e.currentTarget as HTMLElement).focus();
          }}
          onDoubleClick={() => fileRef.current?.click()}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              fileRef.current?.click();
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
            if (e.dataTransfer.files?.length) void addFiles(e.dataTransfer.files);
          }}
        >
          <div className="flex flex-col items-center gap-1.5 py-1">
            <span className="flex h-9 w-9 items-center justify-center rounded-full bg-accent/10 text-accent">
              <UploadCloud className="h-4.5 w-4.5" />
            </span>
            <p className="text-[13px] font-medium text-ink">
              单击选中，双击选择截图；选中后可直接 Ctrl+V 粘贴，或拖拽图片到这里
            </p>
            <p className="text-[11.5px] text-ink-3">
              一次最多 {MAX_IMAGES} 张仓库截图，单张 ≤ 10MB（已选 {thumbs.length}/{MAX_IMAGES}）
            </p>
          </div>
          {thumbs.length > 0 && (
            <div className="mt-3 flex flex-wrap justify-center gap-2" onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
              {thumbs.map((t, i) => (
                <div key={i} className="relative">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={t} alt={`截图${i + 1}`} className="h-20 w-20 rounded-lg border border-border object-cover" />
                  <button
                    type="button"
                    className="absolute -right-1.5 -top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-danger text-[10px] text-white shadow"
                    onClick={() => setThumbs((arr) => arr.filter((_, idx) => idx !== i))}
                    aria-label="移除截图"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
        <PasteListener onFiles={(f) => void addFiles(f)} />

        {/* 最新仓库快照清单 */}
        {pending.length > 0 && (
          <div className="mt-3 rounded-lg border border-accent/30 bg-accent/5 p-3">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <span className="text-[12px] font-semibold text-ink-2">
                最新仓库快照（{pending.length} 项）
                <span className="ml-1.5 font-normal text-ink-3">识别有误可直接改品类/材料/档位；确认入库后将以本清单整体覆盖{cityLabel}对应仓库，而非累加</span>
              </span>
              <div className="flex items-center gap-2">
                <button type="button" className="text-[12px] text-ink-3 hover:text-danger" onClick={() => setPending([])}>
                  清空清单
                </button>
                <button
                  type="button"
                  className="btn-primary h-8 px-3 text-[12px]"
                  disabled={committing || recognizing}
                  onClick={commitPending}
                >
                  {committing ? "覆盖入库中…" : `覆盖入库到${cityLabel}`}
                </button>
              </div>
            </div>
            <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
              {pending.map((p) => (
                <div key={p.id} className="flex items-center gap-1.5 rounded-lg border border-border bg-card px-2 py-1.5">
                  <select
                    value={p.kind}
                    onChange={(e) => updatePendingRow(p.id, { kind: e.target.value as InventoryKind })}
                    aria-label="品类"
                    className="h-7 shrink-0 rounded-md border border-border bg-background px-1 text-[11px] text-ink focus:outline-none focus:ring-2 focus:ring-accent/30"
                  >
                    <option value="raw">原材料</option>
                    <option value="semi">半成品</option>
                  </select>
                  <select
                    value={p.material}
                    onChange={(e) => updatePendingRow(p.id, { material: e.target.value })}
                    aria-label="材料"
                    className="h-7 w-12 shrink-0 rounded-md border border-border bg-background px-1 text-[12px] font-medium text-ink focus:outline-none focus:ring-2 focus:ring-accent/30"
                  >
                    {INVENTORY_MATERIALS.map((m) => (
                      <option key={m} value={m}>{m}</option>
                    ))}
                  </select>
                  <select
                    value={p.tier}
                    onChange={(e) => updatePendingRow(p.id, { tier: e.target.value })}
                    aria-label="档位"
                    className="h-7 w-[74px] shrink-0 rounded-md border border-border bg-background px-1 text-[12px] font-medium text-ink focus:outline-none focus:ring-2 focus:ring-accent/30"
                  >
                    {EQUIPMENT_LEVELS.map((t) => (
                      <option key={t} value={t}>{t}</option>
                    ))}
                  </select>
                  <span className="shrink-0 text-[11px] text-ink-3">×</span>
                  <input
                    type="number"
                    min={1}
                    value={p.quantity}
                    onChange={(e) =>
                      updatePendingRow(p.id, { quantity: Math.max(0, Math.floor(Number(e.target.value) || 0)) })
                    }
                    className="h-7 w-16 min-w-0 rounded-md border border-border bg-background px-1.5 text-center text-[13px] text-ink focus:outline-none focus:ring-2 focus:ring-accent/30"
                  />
                  <button
                    type="button"
                    className="ml-auto shrink-0 text-ink-3 hover:text-danger"
                    onClick={() => setPending((arr) => arr.filter((it) => it.id !== p.id))}
                    aria-label="删除该行"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* 库存表 */}
      {loading ? (
        <div className="rounded-card border border-border bg-card p-10 text-center text-[13px] text-ink-3">加载中…</div>
      ) : (
        <div className="space-y-4">
          {(
            [
              { kind: "semi" as InventoryKind, title: "半成品仓库", icon: Boxes, list: semiRows },
              { kind: "raw" as InventoryKind, title: "原材料仓库", icon: Package, list: rawRows },
            ]
          ).map(({ kind, title, icon: Icon, list }) => {
            const total = kindValue(kind);
            return (
              <div key={kind} className="rounded-card border border-border bg-card p-4 shadow-sm">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <h3 className="flex items-center gap-1.5 text-[13px] font-semibold text-ink-2">
                    <Icon className="h-4 w-4 text-ink-3" />
                    {cityLabel} · {title}
                    <span className="ml-1 font-normal text-ink-3">{list.length} 项</span>
                  </h3>
                  <span className="text-[13px] text-ink-2">
                    估算总价值：
                    <span className="ml-1 font-semibold text-ink">{fmtSilver(total)}</span>
                    <span className="ml-0.5 text-[11px] text-ink-3">银币</span>
                  </span>
                </div>
                {list.length === 0 ? (
                  <p className="rounded-lg border border-dashed border-border bg-black/2 px-4 py-6 text-center text-[12px] text-ink-3">
                    暂无库存记录，可通过上方 AI 识别截图入库
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[560px] text-left text-[13px]">
                      <thead>
                        <tr className="border-b border-border text-[11px] uppercase tracking-wide text-ink-3">
                          <th className="py-2 pr-3 font-medium">材料</th>
                          <th className="py-2 pr-3 font-medium">数量</th>
                          <th className="py-2 pr-3 text-right font-medium">单价</th>
                          <th className="py-2 pr-3 text-right font-medium">价值</th>
                          <th className="py-2 text-right font-medium">操作</th>
                        </tr>
                      </thead>
                      <tbody>
                        {list.map((r) => {
                          const k = rowKey(r.kind, r.material, r.tier);
                          const unit = priceOf(r.kind, r.material, r.tier);
                          const editVal = edits[k];
                          const shownQty = editVal !== undefined ? editVal : String(r.quantity);
                          const dirty = editVal !== undefined && Math.floor(Number(editVal)) !== r.quantity;
                          return (
                            <tr key={k} className="border-b border-border/60 last:border-0">
                              <td className="py-2 pr-3">
                                <span className={`mr-1.5 rounded px-1.5 py-0.5 text-[10px] font-medium ${kind === "semi" ? "bg-info/15 text-info" : "bg-warning/15 text-warning"}`}>
                                  {KIND_LABEL[kind]}
                                </span>
                                <span className="font-medium text-ink">
                                  {r.material}
                                  {r.tier}
                                </span>
                              </td>
                              <td className="py-2 pr-3">
                                <input
                                  type="number"
                                  min={0}
                                  value={shownQty}
                                  onChange={(e) => setEdits((s) => ({ ...s, [k]: e.target.value }))}
                                  onBlur={() => saveEdit(r)}
                                  onKeyDown={(e) => {
                                    if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                                  }}
                                  className={`h-8 w-24 rounded-md border bg-background px-2 text-center text-[13px] text-ink focus:outline-none focus:ring-2 focus:ring-accent/30 ${
                                    dirty ? "border-warning/60" : "border-border"
                                  }`}
                                />
                              </td>
                              <td className="py-2 pr-3 text-right text-ink-2">{unit > 0 ? fmtSilver(unit) : "—"}</td>
                              <td className="py-2 pr-3 text-right font-medium text-ink">{unit > 0 ? fmtSilver(unit * r.quantity) : "—"}</td>
                              <td className="py-2 text-right">
                                <button
                                  type="button"
                                  className="text-ink-3 hover:text-danger"
                                  onClick={async () => {
                                    const ok = await confirmDialog({
                                      title: `删除 ${r.material}${r.tier} 库存？`,
                                      description: "将从该城市仓库删除这一行记录。",
                                      actionText: "删除",
                                      danger: true,
                                    });
                                    if (!ok) return;
                                    deleteRow(r);
                                  }}
                                  aria-label="删除该行"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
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

// 全局粘贴图片监听（仅材料仓库 Tab 挂载时生效）
function PasteListener({ onFiles }: { onFiles: (files: File[]) => void }) {
  useEffect(() => {
    const handler = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      const files: File[] = [];
      for (const it of Array.from(items)) {
        if (it.kind === "file" && it.type.startsWith("image/")) {
          const f = it.getAsFile();
          if (f) files.push(f);
        }
      }
      if (files.length > 0) {
        e.preventDefault();
        onFiles(files);
      }
    };
    window.addEventListener("paste", handler);
    return () => window.removeEventListener("paste", handler);
  }, [onFiles]);
  return null;
}
