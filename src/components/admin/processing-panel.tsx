"use client";
import {recognitionFetch} from "@/lib/ui/recognition";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { centerToast } from "@/components/notify/center-toast";
import { Hammer, FlaskConical, Lock, PackagePlus, TriangleAlert, UploadCloud, X } from "lucide-react";
import type { ProcessingPlan } from "@/lib/calc/processing";
import { getTierFormula } from "@/lib/calc/semi-finished";
import { MATERIAL_TIERS, type MaterialName, type MaterialTier } from "@/lib/calc/types";
import { INVENTORY_MATERIALS } from "@/lib/ai/material-normalize";

/** 后台「库存管理-加工筹备」：录入背包原料数量（手填或 AI 识别截图）→ 按加工公式与后台市价计算需备半成品与预计产出 */

const MATERIALS = INVENTORY_MATERIALS;
const NO_FORMULA_TIERS = new Set<string>(["T4.4", "T5.4", "T6.4", "T7.4", "T8.4"]);
const MAX_IMAGES = 3;

/** AI 识别结果行（仅原材料；半成品与不足一批的项在识别后自动去除） */
interface RecRow {
  id: string;
  material: string;
  tier: string;
  quantity: number;
}

const fmtInt = (n: number) => Math.round(n).toLocaleString("zh-CN");
const fmtMoney = (n: number) => fmtInt(n);

const numInputCls =
  "h-7 w-full rounded-md border border-border bg-background px-1 text-right text-[12px] tabular-nums text-ink [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none focus:outline-none focus:ring-2 focus:ring-accent/30";

export default function ProcessingPanel({front=false}:{front?:boolean}={}) {
  const [pickedMaterial,pick]=useState<string>(MATERIALS[0])
  const [qty, setQty] = useState<Record<string, string>>({});
  const [plan, setPlan] = useState<ProcessingPlan | null>(null);
  const [loading, setLoading] = useState(false);

  // —— AI 识别（与材料仓库同源执行层，仅收原材料）——
  const [thumbs, setThumbs] = useState<string[]>([]);
  const [recognizing, setRecognizing] = useState(false);
  const [pending, setPending] = useState<RecRow[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const filledCount = useMemo(
    () => Object.values(qty).filter((v) => Number(v) > 0).length,
    [qty]
  );

  // 结果网格数据（材料:档位 → 数量），只读自动计算，不可手动修改
  const needMap = useMemo(() => {
    const m: Record<string, number> = {};
    if (plan) for (const r of plan.refSummary) if (r.toPrepare > 0) m[`${r.material}:${r.tier}`] = r.toPrepare;
    return m;
  }, [plan]);
  const outMap = useMemo(() => {
    const m: Record<string, number> = {};
    if (plan) for (const l of plan.lines) if (l.outputQty > 0) m[`${l.material}:${l.tier}`] = l.outputQty;
    return m;
  }, [plan]);

  const setCell = (material: string, tier: string, value: string) => {
    setQty((prev) => ({ ...prev, [`${material}:${tier}`]: value }));
  };

  const reset = () => {
    setQty({});
    setPlan(null);
    setPending([]);
    setThumbs([]);
  };

  const addFiles = useCallback(async (files: FileList | File[] | null) => {
    if (!files || !("length" in files) || files.length === 0) return;
    const room = MAX_IMAGES - thumbs.length;
    if (room <= 0) {
      centerToast({ kind: "warn", message: `一次最多 ${MAX_IMAGES} 张截图，请先识别后再添加` });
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
  }, [thumbs.length]);

  const recognize = useCallback(async () => {
    if (!thumbs.length || recognizing) return;
    setRecognizing(true);
    try {
      const res = await recognitionFetch(front?"/api/processing/recognize":"/api/admin/inventory/recognize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // 与材料仓库一致双品类识别：模型需在 原材料/半成品 之间区分（仅给原材料一类时半成品会被误归原材料）
        body: JSON.stringify({ images: thumbs, scope: { raw: true, semi: true } }),
      });
      const json = (await res.json()) as {
        data?: { items: { kind: string; material: string; tier: string | null; quantity: number }[]; noTierCount: number; anomalies: number; review?: string[] };
        error?: string;
      };
      if (!res.ok || !json.data) {
        centerToast({ kind: "err", message: json.error ?? "识别失败" });
        return;
      }
      const { items, noTierCount, anomalies } = json.data;
      if (!items.length) {
        centerToast({ kind: "warn", message: json.data.review?.[0] ?? "未识别到材料，请换一张更清晰的截图" });
        return;
      }

      // 归一为仅原材料清单：半成品 / 无公式档 / 不足一批的项自动去除（数量全部 Number 归一，防 NaN/undefined）
      const droppedSemi: string[] = [];
      const droppedShort: string[] = [];
      let accepted = 0;
      const next = new Map<string, RecRow>(pending.map((p) => [`${p.material}|${p.tier}`, { ...p }]));
      for (const it of items) {
        if (!it.tier) continue;
        const tier = it.tier;
        const material = it.material;
        const qty = Math.max(0, Math.floor(Number(it.quantity) || 0));
        if (qty <= 0) continue;
        if (it.kind === "semi") {
          droppedSemi.push(`${material}${tier}`);
          continue;
        }
        const formula = getTierFormula(material as MaterialName, tier as MaterialTier);
        if (!formula || qty < formula.rawMul) {
          droppedShort.push(`${material}${tier}（一批需 ${formula?.rawMul ?? "—"} 个）`);
          continue;
        }
        const k = `${material}|${tier}`;
        const exist = next.get(k);
        if (exist) exist.quantity += qty;
        else next.set(k, { id: crypto.randomUUID(), material, tier, quantity: qty });
        accepted++;
      }
      setPending(Array.from(next.values()));
      setThumbs([]);

      const tips: string[] = [];
      tips.push(accepted > 0 ? "识别完成，结果已列入下方清单" : "未识别到可录入的原材料（半成品/不足一批的项已去除）");
      if (droppedSemi.length) tips.push(`半成品 ${droppedSemi.join("、")} 已自动去除`);
      if (droppedShort.length) tips.push(`不足一批：${droppedShort.join("、")}，已自动去除`);
      if (json.data.review?.length) tips.push(json.data.review.slice(0, 3).join("，"));
      if (noTierCount) tips.push("缺档位的项已忽略");
      if (anomalies) tips.push("异常数量的项已忽略");
      centerToast({ kind: tips.length > 1 ? "warn" : "ok", message: tips.join("；"), duration: 4200 });
    } catch {
      centerToast({ kind: "err", message: "识别失败，请重试" });
    } finally {
      setRecognizing(false);
    }
  }, [thumbs, recognizing, pending]);

  /** 编辑待录入行：改键后与同键行自动合并数量 */
  const updateRecRow = (id: string, patch: Partial<Omit<RecRow, "id">>) => {
    setPending((prev) => {
      const cur = prev.find((it) => it.id === id);
      if (!cur) return prev;
      const merged = { ...cur, ...patch };
      const nk = `${merged.material}|${merged.tier}`;
      const conflict = prev.find((it) => it.id !== id && `${it.material}|${it.tier}` === nk);
      if (!conflict) return prev.map((it) => (it.id === id ? merged : it));
      const next = prev
        .filter((it) => it.id !== id)
        .map((it) => (it.id === conflict.id ? { ...it, quantity: it.quantity + merged.quantity } : it));
      centerToast({ kind: "info", message: `已并入同项：${merged.material}${merged.tier}` });
      return next;
    });
  };

  /** 填入表格：覆盖同材料同档位格子数量 */
  const applyRow = (id: string) => {
    const row = pending.find((p) => p.id === id);
    if (!row || row.quantity <= 0) return;
    setQty((prev) => ({ ...prev, [`${row.material}:${row.tier}`]: String(row.quantity) }));
    setPending((arr) => arr.filter((it) => it.id !== id));
  };

  const applyAll = () => {
    if (!pending.length) return;
    setQty((prev) => {
      const next = { ...prev };
      for (const p of pending) {
        if (p.quantity > 0) next[`${p.material}:${p.tier}`] = String(p.quantity);
      }
      return next;
    });
    centerToast({ kind: "ok", message: "已全部填入表格（覆盖相同材料与档位的格子）" });
    setPending([]);
  };

  const run = async () => {
    const items = Object.entries(qty)
      .map(([key, v]) => {
        const [material, tier] = key.split(":");
        return { material, tier, quantity: Math.floor(Number(v) || 0) };
      })
      .filter((it) => it.quantity > 0);
    if (items.length === 0) {
      centerToast({ kind: "warn", message: "请先填写原材料数量" });
      return;
    }
    setLoading(true);
    try {
      const res = await recognitionFetch(front?"/api/processing/plan":"/api/admin/processing-plan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || "计算失败");
      setPlan(json.data as ProcessingPlan);
      centerToast({ kind: "ok", message: "加工筹备计算完成" });
    } catch (err) {
      centerToast({ kind: "err", message: err instanceof Error ? err.message : "计算失败" });
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* 说明 */}
      <div className="rounded-lg border border-border bg-card px-4 py-3 text-[12px] leading-5 text-ink-3">
        <p className="mb-1 flex items-center gap-1.5 text-[13px] font-semibold text-ink">
          <Hammer className="h-4 w-4 text-accent" />
          加工筹备
        </p>
        <p>
          录入背包中准备的原材料数量（手填或上传截图 AI 识别），按各档加工公式（原料系数 ×N + 引用低档半成品 ×1，产出 = 生效除数个）与后台原材料市价，自动计算需准备的半成品与最终可收获的各档半成品数量及价值。
        </p>
        <p className="mt-1">
          口径：价值按后台市价 / 加工成本计算；批次与产出向下取整；引用的低档半成品优先由本单现场加工产出抵扣（不做跨档自动递推），缺口即需外备数量。
        </p>
      </div>

      {/* AI 识别上传 */}
      <div className="rounded-lg border border-border bg-card p-4">
        <div
          role="button"
          tabIndex={0}
          className={`cursor-pointer rounded-lg border border-dashed px-4 py-5 text-center transition-colors focus:outline-none ${
            dragOver ? "border-accent bg-accent/5" : "border-border hover:bg-muted/40 focus:border-accent focus:bg-accent/5"
          }`}
          onClick={(e) => {
            // 单击=选中区域（聚焦后可直接 Ctrl+V 粘贴），不弹文件框；区域内按钮（移除截图）不处理
            if ((e.target as HTMLElement).closest("button")) return;
            (e.currentTarget as HTMLElement).focus();
          }}
          onDoubleClick={() => fileInputRef.current?.click()}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              fileInputRef.current?.click();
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
              单击选中，双击选择背包截图；选中后可直接 Ctrl+V 粘贴，或拖拽图片到这里（AI 识别原材料；半成品与不足一批的项自动去除）
            </p>
            <p className="text-[11.5px] text-ink-3">
              一次最多 {MAX_IMAGES} 张截图，单张 ≤ 10MB（已选 {thumbs.length}/{MAX_IMAGES}）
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
        <input
          ref={fileInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif"
          multiple
          className="hidden"
          onChange={(e) => {
            void addFiles(e.target.files);
            e.target.value = "";
          }}
        />
        {thumbs.length > 0 && (
          <div className="mt-3 flex justify-center">
            <button
              type="button"
              onClick={recognize}
              disabled={recognizing}
              className="h-8 rounded-md bg-accent px-4 text-[12px] font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-50"
            >
              {recognizing ? "AI 识别中…" : `开始识别（${thumbs.length} 张）`}
            </button>
          </div>
        )}
        <PasteListener onFiles={(f) => void addFiles(f)} />

        {/* 待录入清单 */}
        {pending.length > 0 && (
          <div className="mt-3 rounded-lg border border-accent/30 bg-accent/5 p-3">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <span className="text-[12px] font-semibold text-ink-2">
                识别结果
                <span className="ml-1.5 font-normal text-ink-3">识别有误可直接改材料/档位/数量；填入将覆盖表格中同材料同档位的数量</span>
              </span>
              <div className="flex items-center gap-2">
                <button type="button" className="text-[12px] text-ink-3 hover:text-danger" onClick={() => setPending([])}>
                  清空清单
                </button>
                <button type="button" className="btn-primary h-8 px-3 text-[12px]" onClick={applyAll}>
                  全部填入表格
                </button>
              </div>
            </div>
            <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
              {pending.map((p) => (
                <div key={p.id} className="flex items-center gap-1.5 rounded-lg border border-border bg-card px-2 py-1.5">
                  <select
                    value={p.material}
                    onChange={(e) => updateRecRow(p.id, { material: e.target.value })}
                    aria-label="材料"
                    className="h-7 w-12 shrink-0 rounded-md border border-border bg-background px-1 text-[12px] font-medium text-ink focus:outline-none focus:ring-2 focus:ring-accent/30"
                  >
                    {MATERIALS.map((m) => (
                      <option key={m} value={m}>{m}</option>
                    ))}
                  </select>
                  <select
                    value={p.tier}
                    onChange={(e) => updateRecRow(p.id, { tier: e.target.value })}
                    aria-label="档位"
                    className="h-7 w-[74px] shrink-0 rounded-md border border-border bg-background px-1 text-[12px] font-medium text-ink focus:outline-none focus:ring-2 focus:ring-accent/30"
                  >
                    {MATERIAL_TIERS.map((t) => (
                      <option key={t} value={t}>{t}</option>
                    ))}
                  </select>
                  <span className="shrink-0 text-[11px] text-ink-3">×</span>
                  <input
                    type="number"
                    min={1}
                    value={p.quantity}
                    onChange={(e) =>
                      updateRecRow(p.id, { quantity: Math.max(0, Math.floor(Number(e.target.value) || 0)) })
                    }
                    className="h-7 w-16 min-w-0 rounded-md border border-border bg-background px-1.5 text-center text-[13px] text-ink focus:outline-none focus:ring-2 focus:ring-accent/30"
                  />
                  <button
                    type="button"
                    className="ml-auto shrink-0 rounded px-1.5 py-0.5 text-[11px] text-accent hover:bg-accent/10"
                    onClick={() => applyRow(p.id)}
                  >
                    填入
                  </button>
                  <button
                    type="button"
                    className="shrink-0 text-ink-3 hover:text-danger"
                    onClick={() => setPending((arr) => arr.filter((it) => it.id !== p.id))}
                    aria-label="删除该行"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* 输入表 */}
      <div className="rounded-lg border border-border bg-card p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="text-[13px] font-semibold text-ink">原材料数量录入</div>
          <div className="flex items-center gap-2">
            <span className="text-[11px] text-ink-3">已填 {filledCount} 格</span>
            <button
              type="button"
              onClick={reset}
              className="h-7 rounded-md border border-border px-2.5 text-[12px] text-ink-3 transition-colors hover:bg-muted"
            >
              清空
            </button>
            <button
              type="button"
              onClick={run}
              disabled={loading}
              className="h-7 rounded-md bg-accent px-3 text-[12px] font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-50"
            >
              {loading ? "计算中…" : "开始计算"}
            </button>
          </div>
        </div>
        <div className="md:hidden">
 <div className="mb-3 grid grid-cols-5 gap-1">{MATERIALS.map(m=><button type="button" key={m} className={'min-h-10 rounded-control '+(m===pickedMaterial?'bg-accent text-white':'bg-black/5')} aria-pressed={m===pickedMaterial} onClick={()=>pick(m)}>{m}</button>)}</div>
 <div className="grid grid-cols-3 gap-2">{MATERIAL_TIERS.map(t=><label key={t} className={'text-xs '+(NO_FORMULA_TIERS.has(t)?'text-warning':'text-ink-2')}>{t}
  <input className="input mt-1" type="number" min={0} inputMode="numeric" placeholder="0" aria-label={pickedMaterial+' '+t+' 原料数量'} value={qty[pickedMaterial+':'+t]??''} onChange={e=>setCell(pickedMaterial,t,e.target.value)}/></label>)}</div>
 </div>
 <div className="hidden overflow-x-auto md:block">
          <table className="w-full min-w-[1688px] border-separate border-spacing-0">
            <thead>
              <tr>
                <th className="sticky left-0 z-10 bg-card px-2 py-1.5 text-left text-[11px] font-medium text-ink-3">
                  材料
                </th>
                {MATERIAL_TIERS.map((t) => (
                  <th
                    key={t}
                    className={`px-1 py-1.5 text-center text-[11px] font-medium ${
                      NO_FORMULA_TIERS.has(t) ? "text-warning" : "text-ink-3"
                    }`}
                  >
                    {t}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {MATERIALS.map((m) => (
                <tr key={m}>
                  <td className="sticky left-0 z-10 bg-card px-2 py-1 text-[12px] font-medium text-ink">{m}</td>
                  {MATERIAL_TIERS.map((t) => (
                    <td key={t} className="px-0.5 py-1">
                      <input
                        type="number"
                        min={0}
                        inputMode="numeric"
                        value={qty[`${m}:${t}`] ?? ""}
                        onChange={(e) => setCell(m, t, e.target.value)}
                        placeholder="0"
                        aria-label={`${m} ${t} 原料数量`}
                        className={numInputCls}
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-[11px] text-ink-3">
          琥珀色档位（T4.4/T5.4/T6.4/T7.4/T8.4）表内无加工公式，填了数量也只计入原料价值、不产出半成品。
        </p>
      </div>

      {/* 结果 */}
      {plan && (
        <div className="space-y-4">
          {plan.missingPrice.length > 0 && (
            <div className="flex items-start gap-2 rounded-lg border border-warning/30 bg-warning/10 px-3 py-2 text-[12px] text-warning">
              <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                以下档位原材料市价未维护，相关价值按 0 计：{plan.missingPrice.map((x) => `${x.material}${x.tier}`).join("、")}
                。请先在「材料价格」录入市价后再算价值。
              </span>
            </div>
          )}

          {/* 汇总卡 */}
          <div className="grid gap-3 sm:grid-cols-3">
            <SummaryCard
              icon={<PackagePlus className="h-4 w-4 text-ink-3" />}
              title="原料投入总价值"
              value={fmtMoney(plan.rawTotalValue)}
              sub="按后台原材料市价计"
            />
            <SummaryCard
              icon={<TriangleAlert className="h-4 w-4 text-warning" />}
              title="需外备半成品价值"
              value={fmtMoney(plan.refTotalValue)}
              sub="引用需求扣除本单可自产后缺口，按加工成本计"
              tone="warn"
            />
            <SummaryCard
              icon={<FlaskConical className="h-4 w-4 text-success" />}
              title="预计产出半成品价值"
              value={fmtMoney(plan.outTotalValue)}
              sub="按加工成本口径计价值"
              tone="ok"
            />
          </div>

          {plan.blocked.length > 0 && (
            <div className="rounded-lg border border-border bg-card px-3 py-2 text-[12px] text-ink-3">
              无加工公式档仅计原料价值：{plan.blocked.map((b) => `${b.material}${b.tier}×${fmtInt(b.quantity)}`).join("、")}
            </div>
          )}

          {/* 需备 / 产出：只读文字清单卡，双栏并排（自动计算，不可修改） */}
          <div className="grid gap-4 lg:grid-cols-2">
            <ResultListCard
              title="需准备的半成品"
              desc="引用的低档半成品扣除本单可自产后仍需外备的数量"
              map={needMap}
              tone="warn"
              emptyText="本单无需外备半成品"
              hint="由「开始计算」结果自动生成，不可手动修改；无公式档（T4.4/T5.4/T6.4/T7.4/T8.4）不会产生引用需求。"
            />
            <ResultListCard
              title="各档半成品产出明细"
              desc="各档加工产出数量 = 加工批次 × 生效除数（向下取整）"
              map={outMap}
              tone="ok"
              emptyText="本单暂无半成品产出"
              hint="由「开始计算」结果自动生成，不可手动修改；无公式档（T4.4/T5.4/T6.4/T7.4/T8.4）不产出。"
            />
          </div>
        </div>
      )}
    </div>
  );
}

function SummaryCard({
  icon,
  title,
  value,
  sub,
  tone,
}: {
  icon: React.ReactNode;
  title: string;
  value: string;
  sub: string;
  tone?: "ok" | "warn";
}) {
  const valueCls = tone === "ok" ? "text-success" : tone === "warn" ? "text-warning" : "text-ink";
  return (
    <div className="rounded-lg border border-border bg-card px-4 py-3">
      <div className="flex items-center gap-1.5 text-[11px] text-ink-3">
        {icon}
        {title}
      </div>
      <div className={`mt-1 text-[16px] font-semibold tabular-nums ${valueCls}`}>{value}</div>
      <div className="mt-0.5 text-[11px] text-ink-3">{sub}</div>
    </div>
  );
}

/** 结果网格（只读，自动计算）：5 材料 × 27 档，样式与「半成品价格」表一致，锁形标识不可手动修改；卡内附文字纯净清单 */
function ResultListCard({
  title,
  desc,
  map,
  tone,
  hint,
  emptyText,
}: {
  title: string;
  desc: string;
  map: Record<string, number>;
  tone: "warn" | "ok";
  hint: string;
  emptyText: string;
}) {
  const valueCls = tone === "ok" ? "text-success" : "text-warning";
  const verb = tone === "ok" ? "产出" : "需备货";
  // 文字清单：按档位序列（T2→T8）→ 材料顺序（木铁石棉皮）排序，与计算结果同口径
  const list = useMemo(() => {
    return Object.entries(map)
      .filter(([, q]) => q > 0)
      .map((entry) => {
        const idx = entry[0].indexOf(":");
        return { material: entry[0].slice(0, idx), tier: entry[0].slice(idx + 1), qty: entry[1] };
      })
      .sort(
        (a, b) =>
          MATERIAL_TIERS.indexOf(a.tier as MaterialTier) - MATERIAL_TIERS.indexOf(b.tier as MaterialTier) ||
          MATERIALS.indexOf(a.material as MaterialName) - MATERIALS.indexOf(b.material as MaterialName)
      );
  }, [map]);
  return (
    <div className="flex flex-col overflow-hidden rounded-card border border-line-soft bg-surface shadow-card">
      <div className="border-b border-line-soft p-5">
        <h2 className="flex flex-wrap items-center gap-1.5 text-[16px] font-semibold">
          {title}
          <Lock className="h-3.5 w-3.5 text-ink-3" aria-hidden />
          <span className="rounded-pill bg-black/[0.04] px-2 py-0.5 text-[10.5px] font-medium text-ink-3">
            自动计算 · 不可修改
          </span>
          <span className="ml-auto rounded-pill bg-black/[0.03] px-3 py-1 text-[11.5px] font-normal text-ink-3">
            单位：个
          </span>
        </h2>
        <p className="mt-0.5 text-[12.5px] text-ink-3">{desc}</p>
      </div>

      <div className="flex-1 px-5 py-4">
        {list.length === 0 ? (
          <p className="text-[12.5px] text-ink-3">{emptyText}</p>
        ) : (
          <ul className="grid grid-cols-1 gap-y-1.5">
            {list.map((it) => (
              <li key={`${it.tier}:${it.material}`} className="text-[13px] text-ink-2">
                <span className="num font-semibold">{it.tier}</span> {it.material}半成品{verb}
                <span className={`num font-semibold ${valueCls}`}> {fmtInt(it.qty)} </span>个
              </li>
            ))}
          </ul>
        )}
      </div>

      <p className="border-t border-line-soft px-5 py-3 text-[12px] leading-relaxed text-ink-3">{hint}</p>
    </div>
  );
}

// 全局粘贴图片监听（仅加工筹备 Tab 挂载时生效）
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

function readFileAsDataURL(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("读取文件失败"));
    reader.readAsDataURL(file);
  });
}
