"use client";

import { useEffect, useRef, useState, type PointerEvent } from "react";
import { boxesFor, inspectTile, readBank, type Layout, type Tile, type Label } from "@/lib/ai/icon-grid";
import { resolveGameMaterial, type GameMaterialRef } from "@/lib/ai/game-materials";
import { recognizeKind } from "@/lib/house/vision";
import { normalizeTier } from "@/lib/ai/material-normalize";

type Row = Tile & { slot: number; preview: string; pick: string; name: string; base: string; enchant: string; count: string; checked: boolean };
type Material = GameMaterialRef & { quantity: number };
const fields = { rows: "行数", cols: "列数", gap: "间隔 %", left: "左边", top: "上边", width: "宽度", height: "高度" };
const input = "h-8 w-full min-w-0 rounded-md border border-border bg-card px-2 text-[12px] text-ink";
const empty: Layout = { left: 0, top: 0, width: 0, height: 0, rows: 1, cols: 5, gap: 13 };

function preset(w: number, h: number): Layout {
  // 仅对实测布局给初始框。滚动偏移随手动框选调整。
  const near = (a: number, b: number) => Math.abs((w / h) * b / a - 1) < 0.006;
  const crop = (ref: number, left: number, top: number, width: number, height: number, rows: number) => {
    const px = (n: number) => Math.round(n * w / ref);
    return { ...empty, left: px(left), top: px(top), width: px(width), height: px(height), rows };
  };
  if (near(2560, 1440)) return crop(2560, 110, 284, 566, 789, 7);
  if (near(637, 1024)) return crop(637, 35, 102, 566, 789, 7);
  if (near(646, 574)) return crop(646, 40, 73, 561, 338, 3);
  if (near(727, 1258)) return crop(727, 87, 737, 558, 218, 2);
  return { ...empty, width: w, height: h, rows: Math.min(16, Math.max(1, Math.round(h / w * 5))) };
}

function values(l?: Label) {
  return { name: l?.[0] ?? "", base: String(l?.[1] ?? ""), enchant: String(l?.[2] ?? "") };
}
function valid(r: Row) {
  return r.name.trim().length > 0 && /^[1-9]\d{0,2}$/.test(r.count) &&
    (!r.base || /^[1-8]$/.test(r.base)) && (!r.enchant || (!!r.base && /^[0-4]$/.test(r.enchant)));
}
function material(r: Row): Material | null {
  if (!valid(r) || !r.checked) return null;
  const ref = resolveGameMaterial(r.name.trim());
  if (!ref || !r.enchant || normalizeTier("T" + r.base + "." + r.enchant) !== ref.tier) return null;
  return { ...ref, quantity: Number(r.count) };
}

export function GridReview({ city, disabled, onAdd }: { city: string; disabled: boolean; onAdd: (items: Material[]) => void }) {
  const [photo, setPhoto] = useState<ImageBitmap | null>(null);
  const [layout, setLayout] = useState(empty);
  const [rows, setRows] = useState<Row[]>([]);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  const start = useRef<{ x: number; y: number } | null>(null);
  const bank = useRef<ReturnType<typeof readBank> | null>(null);
  const generation = useRef(0);
  useEffect(() => () => { generation.current++; photo?.close(); }, [photo]);
  useEffect(() => {
    const c = canvas.current;
    if (!photo || !c) return;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    c.width = photo.width;
    c.height = photo.height;
    ctx.drawImage(photo, 0, 0);
    ctx.strokeStyle = "#4ef6be";
    ctx.lineWidth = Math.max(2, c.width / 400);
    try {
      for (const b of boxesFor(layout, c.width, c.height)) ctx.strokeRect(b.x, b.y, b.side, b.side);
    } catch {
      ctx.strokeStyle = "#ffb159";
      ctx.strokeRect(layout.left, layout.top, layout.width, layout.height);
    }
  }, [layout, photo]);

  function adjust(g: Layout) { setLayout(g); setRows([]); setSent(false); setMessage(""); }
  function point(e: PointerEvent<HTMLCanvasElement>) {
    const b = e.currentTarget.getBoundingClientRect();
    const px = (n: number, w: number) => Math.max(0, Math.min(w, Math.round(n * w)));
    return { x: px((e.clientX - b.left) / b.width, e.currentTarget.width), y: px((e.clientY - b.top) / b.height, e.currentTarget.height) };
  }
  function drag(e: PointerEvent<HTMLCanvasElement>) {
    const a = start.current;
    if (busy || sent || !a) return;
    const b = point(e);
    if (Math.abs(a.x - b.x) < 10 || Math.abs(a.y - b.y) < 10) return;
    adjust({ ...layout, left: Math.min(a.x, b.x), top: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) });
  }
  async function open(file?: File) {
    if (!file || busy) return;
    setBusy(true);
    try {
      if (!/^image\/(png|jpeg|webp)$/.test(file.type) || file.size > 16 * 1024 * 1024)
        throw Error("请选择 16 MB 以内的 PNG、JPG 或 WebP 截图");
      const img = await createImageBitmap(file);
      if (img.width * img.height > 20000000 || Math.max(img.width, img.height) > 12000) { img.close(); throw Error("图片尺寸过大，请先裁出图标区"); }
      setPhoto(img); adjust(preset(img.width, img.height));
    } catch (err) { setMessage(err instanceof Error ? err.message : "读取截图失败"); }
    finally { setBusy(false); }
  }
  async function run() {
    if (!photo || busy || sent) return;
    const epoch = generation.current;
    setRows([]); setBusy(true);
    try {
      const boxes = boxesFor(layout, photo.width, photo.height);
      if (!bank.current) {
        setMessage("正在读取图标库，截图留在本机…");
        const res = await fetch("/api/admin/inventory/icon-bank", { cache: "no-store" });
        if (!res.ok) throw Error(res.status === 403 ? "请用超级管理员账号登录" : "图标库暂不可用，请检查资源文件");
        bank.current = readBank(new Uint8Array(await res.arrayBuffer()));
      }
      const tile = document.createElement("canvas");
      tile.width = tile.height = 102;
      const ctx = tile.getContext("2d", { willReadFrequently: true });
      if (!ctx) throw Error("浏览器无法读取图片");
      const next: Row[] = [];
      for (const [i, b] of boxes.entries()) {
        if (epoch !== generation.current) return;
        if (i % 4 === 0) {
          setMessage("逐格核对中 " + (i + 1) + " / " + boxes.length);
          await new Promise(resolve => setTimeout(resolve, 0));
          if (epoch !== generation.current) return;
        }
        ctx.drawImage(photo, b.x, b.y, b.side, b.side, 0, 0, 102, 102);
        const t = inspectTile(bank.current, ctx.getImageData(0, 0, 102, 102).data);
        const pick = t.status === "较强" && t.choices[0] && recognizeKind(...t.choices[0].label)!=="待核" ? "0" : "";
        next.push({ ...t, slot: i + 1, preview: tile.toDataURL(), pick, ...values(pick ? t.choices[0].label : undefined),
          count: String(t.quantity ?? ""), checked: false });
      }
      setRows(next);
      const blank = next.filter(r => r.status === "空格").length;
      setMessage("共 " + next.length + " 格，疑似空格 " + blank + " 格。逐格核对后勾选，图标相似度不代表正确率。");
    } catch (err) { setMessage(err instanceof Error ? err.message : "逐格识别失败，可用原有识别入口"); }
    finally { setBusy(false); }
  }
  function edit(i: number, patch: Partial<Row>) {
    setRows(prev => prev.map((row, j) => i === j ? { ...row, checked: false, ...patch } : row));
  }
  const approved = rows.filter(r => r.checked && valid(r));
  const materials = approved.map(material).filter((v): v is Material => !!v);
  function download() {
    const data = approved.map(r => ({ 格号: r.slot, 游戏名称: r.name.trim(), 等级: r.base || null, 附魔: r.enchant || null, 数量: Number(r.count) }));
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url; a.download = "逐格核对.json"; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  return <details className="mb-4 rounded-card border border-border bg-card p-4 text-[13px] shadow-sm">
    <summary className="cursor-pointer font-semibold text-ink-2">仓库与背包 · 逐格核对（本机识别）</summary>
    <div className="mt-3 space-y-3">
      <p className="text-ink-3">截图只在本机读取。16∶9 全屏图默认框选左侧仓库。拖框选中完整格子，核对绿框与行列，避开半格、锁位和标题。重新选图或调框会重置本次核对。</p>
      <input aria-label="选择逐格截图" type="file" accept="image/png,image/jpeg,image/webp" disabled={busy}
        className="max-w-full text-xs" onChange={e => { void open(e.target.files?.[0]); e.target.value = ""; }} />
      {photo && <div className="flex flex-wrap items-start gap-4">
        <canvas ref={canvas} aria-label="拖动框选图标区域" className="h-auto w-full max-w-[340px] touch-none cursor-crosshair rounded-md"
          onPointerDown={e => { if (!busy && !sent) { e.currentTarget.setPointerCapture(e.pointerId); start.current = point(e); } }}
          onPointerMove={drag} onPointerUp={e => { drag(e); start.current = null; }} onPointerCancel={() => { start.current = null; }} />
        <div className="min-w-0 max-w-[380px] flex-1 basis-[240px] space-y-3">
          <div className="grid grid-cols-3 gap-2">{(Object.keys(fields) as (keyof Layout)[]).map(k =>
            <label key={k} className="text-xs text-ink-3">{fields[k]}
              <input type="number" className={input} disabled={busy || sent} value={layout[k]}
                onChange={e => adjust({ ...layout, [k]: Number(e.target.value) })} />
            </label>)}</div>
          <button type="button" className="btn-primary h-9 px-4" disabled={busy || sent} onClick={run}>逐格识别</button>
          <button type="button" className="ml-4 text-ink-3" disabled={busy} onClick={() => { setPhoto(null); adjust(empty); }}>清除本图</button>
        </div>
      </div>}
      <div role="status" className="text-ink-2">{message}</div>
      {!!rows.length && <>
        <div className="max-h-[480px] divide-y divide-border overflow-auto rounded-md border border-border">
          {rows.map((r, i) => <div key={i} className="flex flex-wrap items-center gap-2 p-2">
            <div className="w-16 text-center text-xs">
              <div className="mb-1 h-16 rounded-md bg-cover" role="img" aria-label={"第" + r.slot + "格截图"} style={{ backgroundImage: "url(" + r.preview + ")" }} />
              {r.slot} · {r.status}{r.shadow && " 校色"}
            </div>
            <fieldset disabled={sent} className="min-w-0 flex-1 basis-[240px] space-y-1">
              <select aria-label={"第" + r.slot + "格候选"} className={input} value={r.pick}
                onChange={e => { const pick = e.target.value; edit(i, { pick, ...values(pick ? r.choices[Number(pick)].label : undefined) }); }}>
                <option value="">手动核对 / 未确认</option>
                {r.choices.map(({ label: [name, level, enchant], score }, j) => <option key={j} value={j}>
                  {recognizeKind(name,level,enchant)} · {name} · 等级 {level ?? "?"} · 附魔 {enchant ?? "?"} · 相似度 {score.toFixed(3)}
                </option>)}
              </select>
              <div className="flex flex-wrap items-end gap-1 text-xs">
                <label className="min-w-0 flex-1 basis-28">物品原名<input className={input} value={r.name} maxLength={80} onChange={e => edit(i, { name: e.target.value, pick: "" })} /></label>
                {(["base", "enchant", "count"] as const).map(k => <label className="w-14" key={k}>
                  {{ base: "等级", enchant: "附魔", count: "数量" }[k]}
                  <input inputMode="numeric" placeholder="?" className={input} value={r[k]} maxLength={k === "count" ? 3 : 1}
                    onChange={e => edit(i, { [k]: e.target.value, ...(k === "count" ? {} : { pick: "" }) })} /></label>)}
                <label className="flex h-8 items-center gap-1"><input type="checkbox" disabled={!valid(r)} checked={r.checked}
                  onChange={e => edit(i, { checked: e.target.checked })} />已核对</label>
              </div>
            </fieldset>
          </div>)}
        </div>
        <p className="text-xs text-ink-3">仅名称、等级、附魔一致的材料可加入{city}待入库。数量限 1–999。装备等其余项目只供导出。请勿重复加入同一批截图，最终确认会覆盖该城对应类别的整仓库存。</p>
        <div className="flex flex-wrap gap-3">
          <button type="button" className="h-9 rounded-pill border border-border px-4" onClick={download} disabled={!approved.length}>导出已核对 JSON（{approved.length} 格）</button>
          <button type="button" className="btn-primary h-9 px-4" disabled={!materials.length || disabled || sent}
            onClick={() => { if (sent || disabled || !materials.length) return; onAdd(materials); setSent(true); setMessage("已加入" + city + "待入库，尚未写入库存。"); }}>
            {sent ? "已加入待入库" : "加入待入库（" + materials.length + " 格）"}
          </button>
        </div>
      </>}
    </div>
  </details>;
}
