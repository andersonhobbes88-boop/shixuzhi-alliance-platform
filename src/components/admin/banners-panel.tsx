"use client";

import { useCallback, useEffect, useState } from "react";
import { Check, Download, Link2, Monitor, Plus, Smartphone, Trash2 } from "lucide-react";
import { AD_SLOT_SPECS, recommendedText, ratioText, fixedRatioText, validateAdSize } from "@/lib/ads/slot-specs";
import { ensureSensitiveByPolicy } from "@/lib/ui/sensitive";
import { notifyCompress } from "@/lib/image/compress-notice";
import { PAGE_OPTIONS } from "@/lib/data/banners-defs";
import { confirmDialog } from "@/components/ui/confirm-dialog";
import { FileDropInput } from "@/components/ui/file-drop-input";
import { centerToast } from "@/components/notify/center-toast";

/** 校验图片是否符合任一已选广告位的等比例规格；命中任一位即放行，否则返回错误文案 */
function checkImageForPositions(positions: string[], dims: {w: number; h: number} | null): string | null {
  if (!dims) return "请先选择图片并等待加载完成";
  const selected = positions.filter((p) => AD_SLOT_SPECS.some((s) => s.key === p));
  if (!selected.length) return "请选择至少一个广告位";
  // 任一已选广告位规格命中即放行（不同位会等比缩放展示）
  const errs: string[] = [];
  const matched = positions.some((p) => {
    if (!AD_SLOT_SPECS.some((s) => s.key === p)) return true;
    const r = validateAdSize(p, dims.w, dims.h);
    if (r.ok) return true;
    if (r.msg) errs.push(r.msg);
    return false;
  });
  if (matched) return null;
  return errs[0] ?? `图片尺寸 ${dims.w}×${dims.h} 不符合所选广告位要求`;
}

export interface Banner {
  id: number;
  title: string;
  image_url: string;
  link_url: string;
  positions: string[];
  pages: string;
  interval_ms: number;
  sort_order: number;
  active: boolean;
  end_at: string | null;
}

const MAX_IMG = 800 * 1024; // 约 800KB，避免数据库过大
const POS_OPTIONS: { key: string; label: string }[] = [
  { key: "calculator", label: "内容区 · 右下中矩形" },
  { key: "cart", label: "内容区 · 顶部通栏" },
  { key: "float", label: "全局 · 右下浮窗" },
];
const posLabel = (p: string) => POS_OPTIONS.find((o) => o.key === p)?.label ?? p;
const pageLabel = (p: string) => PAGE_OPTIONS.find((o) => o.key === p)?.label ?? p;

const pad = (n: number) => String(n).padStart(2, "0");

/** 广告位在页面中的位置示意：桌面端（16:9）+ 手机端（iPhone 竖版比例）两套皮肤预览 */
function SlotLayoutPreview({ positions }: { positions: string[] }) {
  const on = (k: string) => positions.includes(k);
  const W = { w: "bg-white", d: "dark:bg-[#0e1626]" }; // 页面浅/深底色

  /* 单个广告工位：未选=虚线整块（标出实际大小），选中=鎏金发光块+✓ */
  const ad = (k: string, text: string, cls: string) => (
    <div
      className={`relative flex items-center justify-center rounded-md border text-center transition-all ${
        on(k)
          ? "border-accent/90 bg-accent text-accent-fg shadow-[0_4px_14px_rgba(163,122,44,0.45)]"
          : "border-dashed border-ink-3/50 bg-ink-3/[0.06] text-ink-3"
      } ${cls}`}
    >
      <span className="text-[10px] font-medium leading-none">{text}</span>
      {on(k) && (
        <span className="absolute -right-1 -top-1 flex h-3.5 w-3.5 items-center justify-center rounded-full bg-accent-fg text-accent shadow-sm">
          <Check size={9} strokeWidth={3} />
        </span>
      )}
    </div>
  );

  /* 内容区标注（非广告位，不参与勾选变色）：填充正文条纹模拟真实页面内容，让画布饱满不空置 */
  const content = (cls: string) => (
    <div className={`relative flex overflow-hidden rounded-md border border-ink-3/15 bg-ink-3/[0.04] ${cls}`}>
      <span className="absolute left-1 top-1 z-[1] rounded-sm bg-ink-3/10 px-1 text-[8px] leading-none text-ink-3/70">内容区</span>
      <div className="flex w-full flex-col gap-1.5 px-1.5 pb-1.5 pt-4">
        {[92, 84, 76, 88, 68].map((wd, i) => (
          <div key={i} className="h-[5px] rounded-sm bg-ink-3/12" style={{ width: `${wd}%` }} />
        ))}
        <div className="h-[5px] w-[55%] rounded-sm bg-accent/20" />
      </div>
    </div>
  );

  return (
    <div className="mt-2">
      <p className="mb-2 flex items-center gap-1.5 text-[11px] font-medium text-ink-2">
        <Monitor size={13} /> 布局预览（网页端 16:9 · 1920×1080 / 手机端竖屏 · iPhone 17 Pro 比例）
      </p>
      <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,auto)] items-start gap-3">
        {/* ── 网页端（1920×1080 同比例） ── */}
        <div className={`rounded-xl border border-line bg-muted/40 ${W.d}`}>
          {/* 浏览器地址条 */}
          <div className="flex items-center gap-1 border-b border-line/60 px-2 py-1">
            <span className="h-2 w-2 rounded-full bg-danger/60" />
            <span className="h-2 w-2 rounded-full bg-warning/60" />
            <span className="h-2 w-2 rounded-full bg-success/60" />
            <span className="ml-1.5 flex-1 rounded bg-ink-3/10 px-2 py-0.5 text-[8px] text-ink-3/70">万事屋</span>
          </div>
          {/* 浏览器画布：16:9 比例，铺满 */}
          <div className="relative aspect-[16/9] w-full overflow-hidden bg-white p-2 dark:bg-[#101b2e]">
            {/* 顶部通栏 = cart,横跨内容区上方 */}
            <div className="mb-1.5 space-y-1.5">
              {ad("cart", "顶部通栏", "h-7")}
            </div>
            {/* 主体：内容区 + 广告位（右侧嵌入），内容区铺满左侧剩余 */}
            <div className="flex gap-2">
              {/* 内容区（占主体，非广告位，铺满中间） */}
              {content("flex-1 min-w-0")}
              {/* 右侧广告位列：中矩形 + 浮窗 */}
              <div className="flex w-24 flex-col items-stretch justify-between">
                {ad("calculator", "中矩形", "h-14")}
                {ad("float", "浮窗", "h-12")}
              </div>
            </div>
            {/* 浮窗标注悬浮于右下 */}
            {!on("float") && (
              <span className="absolute bottom-1 right-28 text-[7px] leading-none text-ink-3/40">
                浮窗悬浮于右下角
              </span>
            )}
            <span className="absolute bottom-1 left-1.5 text-[7px] text-ink-3/40">网页端 1920×1080</span>
          </div>
        </div>

        {/* ── 手机端（iPhone 17 Pro 竖版比例 ~9:19.5） ── */}
        <div className={`mx-auto flex aspect-[9/19.5] w-[148px] flex-col rounded-[22px] border border-line bg-muted/40 p-1.5 shadow-inner ${W.d}`}>
          {/* 听筒 */}
          <div className="mx-auto mb-1 h-1.5 w-10 rounded-full bg-ink-3/20" />
          {/* 屏幕 */}
          <div className="relative flex flex-1 flex-col overflow-hidden rounded-xl bg-white p-1.5 dark:bg-[#101b2e]">
            {/* 顶部通栏（移动端窄条） */}
            {ad("cart", "通栏", "h-5 shrink-0")}
            {/* 内容区 */}
            {content("mt-1.5 flex-1 min-h-0")}
            {/* 底部浮窗（移动端窄化） */}
            <div className="absolute right-1.5 bottom-1.5">
              {ad("float", "浮窗", "h-10 w-11")}
            </div>
            {/* 中矩形仅桌面：弱提示 */}
            {!on("calculator") && (
              <div className="absolute left-1.5 bottom-1.5 text-[6px] leading-none text-ink-3/40">
                中矩形仅桌面
              </div>
            )}
          </div>
          {/* 尺寸标注 */}
          <span className="mt-1 text-center text-[7px] leading-none text-ink-3/40">iPhone 17 Pro · 竖版</span>
        </div>
      </div>

      {/* 图例：横排紧凑，不溢出 */}
      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[10px] leading-snug text-ink-3">
        <span className="inline-flex items-center gap-1">
          <span className="inline-block h-2 w-2 rounded-sm bg-accent" /> 实底 = 已勾选展示位
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="inline-block h-2 w-2 rounded-sm border border-dashed border-ink-3/50 bg-ink-3/[0.06]" /> 虚线 = 未勾选
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="inline-block h-2 w-2 rounded-sm border border-ink-3/15 bg-ink-3/[0.04]" /> 内容区
        </span>
        <span className="inline-flex items-center gap-1">
          <Smartphone size={10} /> 手机端浮窗窄化、通栏变窄条
        </span>
        <span>均等比缩小不裁剪</span>
      </div>
    </div>
  );
}

function isoToLocal(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function localToIso(v: string): string {
  if (!v) return "";
  return new Date(v).toISOString();
}
function fmtEnd(endAt: string | null): string {
  if (!endAt) return "长期显示";
  const d = new Date(endAt);
  if (Number.isNaN(d.getTime())) return endAt;
  return `显示至 ${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
const addPeriod = (days: number) => new Date(Date.now() + days * 24 * 3600 * 1000).toISOString();

export function BannersPanel() {
  const [rows, setRows] = useState<Banner[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<Banner | null>(null);
  const [saving, setSaving] = useState(false);
  const [imgDims, setImgDims] = useState<{ w: number; h: number } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/admin/ads");
      const json = (await res.json()) as { data?: Banner[]; error?: string };
      if (!res.ok) throw new Error(json?.error ?? "加载失败");
      setRows(json.data ?? []);
    } catch (e) {
      centerToast({ kind: "err", message: (e as Error).message });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const toastMsg = (t: "ok" | "err", m: string) => {
    centerToast({ kind: t === "ok" ? "ok" : "err", message: m });
  };

  function readImage(file: File) {
    if (file.size > MAX_IMG) {
      toastMsg("err", "广告图片不能超过约 800KB，请压缩后再上传");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setEditing((p) => (p ? { ...p, image_url: String(reader.result) } : p));
      const img = new Image();
      img.onload = () => setImgDims({ w: img.naturalWidth, h: img.naturalHeight });
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  }

  const downloadGuide = async () => {
    try {
      const res = await fetch("/api/admin/ads/design-guide");
      if (!res.ok) {
        const j = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(j?.error ?? "下载失败");
      }
      const blob = await res.blob();
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "广告位设计规范与AI生图提示词.md";
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
    } catch (e) {
      toastMsg("err", (e as Error).message);
    }
  };

  function startCreate() {
    setImgDims(null);
    setEditing({
      id: 0,
      title: "",
      image_url: "",
      link_url: "",
      positions: ["calculator"],
      pages: "all",
      interval_ms: 4000,
      sort_order: rows.length + 1,
      active: true,
      end_at: null,
    });
  }

  function togglePosition(pos: string) {
    if (!editing) return;
    const cur = editing.positions.includes(pos) ? editing.positions.filter((p) => p !== pos) : [...editing.positions, pos];
    setEditing({ ...editing, positions: cur.length ? cur : ["calculator"] });
  }

  function togglePage(key: string) {
    if (!editing) return;
    const cur: string[] = (editing.pages || "").split(",").filter(Boolean);
    const hasAll = cur.includes("all");
    // 点「全站」= 只选 all；点其它 = 去掉 all 并切换该项
    if (key === "all") {
      setEditing({ ...editing, pages: "all" });
      return;
    }
    let next: string[];
    if (hasAll) {
      next = [key];
    } else {
      next = cur.includes(key) ? cur.filter((p) => p !== key) : [...cur, key];
      if (!next.length) next = ["all"];
    }
    setEditing({ ...editing, pages: next.join(",") });
  }

  function startEdit(b: Banner) {
    setEditing({ ...b });
    // 编辑已有广告时，加载其现有图片的真实尺寸用于规格校验（未换图也能通过校验）
    setImgDims(null);
    if (b.image_url) {
      const img = new Image();
      img.onload = () => setImgDims({ w: img.naturalWidth, h: img.naturalHeight });
      img.src = b.image_url;
    }
  }

  async function submit() {
    if (!editing) return;
    if (!editing.image_url) {
      toastMsg("err", "请先上传广告图片");
      return;
    }
    setSaving(true);
    try {
      const token = await ensureSensitiveByPolicy("banner.write", "保存广告位属于敏感操作，请输入敏感操作密码");
      if (token === null) return;
      const specErr = checkImageForPositions(editing.positions, imgDims);
      if (specErr) {
        toastMsg("err", specErr);
        setSaving(false);
        return;
      }
      const isNew = editing.id === 0;
      const res = await fetch(isNew ? "/api/admin/ads" : `/api/admin/ads/${editing.id}`, {
        method: isNew ? "POST" : "PUT",
        headers: { "Content-Type": "application/json", ...(token ? { "X-Sensitive-Token": token } : {}) },
        body: JSON.stringify({
          title: editing.title,
          image_url: editing.image_url,
          link_url: editing.link_url,
          positions: editing.positions,
          pages: editing.pages || "all",
          intervalMs: editing.interval_ms,
          sort_order: editing.sort_order,
          active: editing.active,
          endAt: editing.end_at ?? null,
        }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json?.error ?? "保存失败");
      toastMsg("ok", "已保存");
      notifyCompress(json);
      setEditing(null);
      load();
    } catch (e) {
      toastMsg("err", (e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function toggleActive(b: Banner) {
    try {
      const token = await ensureSensitiveByPolicy("banner.write", "启停广告位属于敏感操作，请输入敏感操作密码");
      if (token === null) return;
      const res = await fetch(`/api/admin/ads/${b.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", ...(token ? { "X-Sensitive-Token": token } : {}) },
        body: JSON.stringify({ active: !b.active }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json?.error ?? "操作失败");
      setRows((rs) => rs.map((r) => (r.id === b.id ? { ...r, active: !b.active } : r)));
      toastMsg("ok", b.active ? "已隐藏" : "已显示");
    } catch (e) {
      toastMsg("err", (e as Error).message);
    }
  }

  async function remove(b: Banner) {
    const ok = await confirmDialog({ title: "删除广告", description: `确定删除广告「${b.title || "未命名"}」？`, actionText: "删除", danger: true });
    if (!ok) return;
    const token = await ensureSensitiveByPolicy("banner.write", "删除广告位属于敏感操作，请输入敏感操作密码");
    if (token === null) return;
    try {
      const res = await fetch(`/api/admin/ads/${b.id}`, {
        method: "DELETE",
        headers: { ...(token ? { "X-Sensitive-Token": token } : {}) },
      });
      if (!res.ok) {
        const json = (await res.json()) as { error?: string };
        throw new Error(json?.error ?? "删除失败");
      }
      setRows((rs) => rs.filter((r) => r.id !== b.id));
      toastMsg("ok", "已删除");
    } catch (e) {
      toastMsg("err", (e as Error).message);
    }
  }

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-[13.5px] text-ink-2">
          管理各「广告位形态」（内容区中矩形 / 顶部通栏 / 右下浮窗）下的广告。每条广告可勾选展示页面（装备算价/打造申请/配装方案/材料回收/个人账户/管理后台或全站），同一位置可配置多条并按间隔自动轮播。浮窗可由访客点击关闭。仅管理员可操作。
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="btn-ghost" onClick={downloadGuide}>
            <Download size={15} /> 导出设计规范
          </button>
          <button type="button" className="btn-primary" onClick={startCreate}>
            <Plus size={15} /> 新增广告
          </button>
        </div>
      </div>

      <div className="card overflow-hidden">
        <div className="flex items-center justify-between border-b border-line px-4 py-3">
          <div className="text-[13px] font-semibold text-ink-1">
            📐 广告位规格指引
          </div>
          <div className="text-[11.5px] text-ink-3">
            支持等比例上传：方向与比例符合即可，同比例高清大图会等比缩小展示（不裁剪），超大或比例不符则无法保存
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[680px] text-left text-[12.5px]">
            <thead>
              <tr className="border-b border-line bg-black/[0.02] dark:bg-white/[0.03] text-ink-3">
                <th className="px-4 py-2 font-medium">广告位</th>
                <th className="px-4 py-2 font-medium">方向</th>
                <th className="px-4 py-2 font-medium">固定推荐尺寸</th>
                <th className="px-4 py-2 font-medium">固定宽高比</th>
                <th className="px-4 py-2 font-medium">最大尺寸 / 大小</th>
                <th className="px-4 py-2 font-medium">说明</th>
              </tr>
            </thead>
            <tbody>
              {AD_SLOT_SPECS.map((s) => (
                <tr key={s.key} className="border-b border-line last:border-0">
                  <td className="px-4 py-2 font-medium text-ink-1">
                    {s.label}
                    <span className="ml-1 text-ink-3">({s.key})</span>
                  </td>
                  <td className="px-4 py-2 text-ink-2">
                    {s.orientation === "landscape" ? "横图" : s.orientation === "portrait" ? "竖图" : "任意"}
                  </td>
                  <td className="px-4 py-2 text-ink-2">{recommendedText(s)}</td>
                  <td className="px-4 py-2 text-ink-2">
                    <span className="font-medium text-ink-1">{fixedRatioText(s)}</span>
                    <span className="text-ink-3">（{ratioText(s)}）</span>
                  </td>
                  <td className="px-4 py-2 text-ink-2">≤{s.maxWidth}×{s.maxHeight} / {s.maxKB}KB</td>
                  <td className="px-4 py-2 text-ink-3">{s.previewHint}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {loading ? (
        <div className="card p-6 text-[13.5px] text-ink-2">加载中…</div>
      ) : rows.length === 0 ? (
        <div className="card p-10 text-center text-[13.5px] text-ink-2">
          暂无广告，点击右上角「新增广告」创建第一个。
        </div>
      ) : (
        <div className="space-y-3">
          {rows.map((b) => (
            <div
              key={b.id}
              className="card flex flex-col gap-3 p-4 sm:flex-row sm:items-center"
              style={{ opacity: b.active ? 1 : 0.55 }}
            >
              <div className="h-16 w-28 shrink-0 overflow-hidden rounded-xl bg-black/[0.04]">
                {b.image_url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={b.image_url} alt={b.title || "广告"} className="h-full w-full object-cover" />
                ) : (
                  <div className="flex h-full items-center justify-center text-[11px] text-ink-3">无图</div>
                )}
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium text-ink">{b.title || "未命名"}</span>
                  <span className="rounded-pill bg-black/5 px-2 py-0.5 text-[11px] text-ink-2">
                    {b.positions.map((p) => posLabel(p)).join("＋")}
                  </span>
                  <span className="rounded-pill bg-accent/10 px-2 py-0.5 text-[11px] text-accent">
                    {(() => {
                      const cur = (b.pages || "all").split(",").filter(Boolean);
                      return cur.includes("all") ? "全站" : cur.map((p) => pageLabel(p)).join("＋");
                    })()}
                  </span>
                  {b.interval_ms > 0 && b.positions.some(() => true) && (
                    <span className="rounded-pill bg-black/5 px-2 py-0.5 text-[11px] text-ink-2">
                      间隔 {b.interval_ms}ms
                    </span>
                  )}
                  <button
                    type="button"
                    className={`rounded-pill px-2 py-0.5 text-[11px] font-medium ${
                      b.active ? "bg-success/15 text-success" : "bg-ink/10 text-ink-2"
                    }`}
                    onClick={() => toggleActive(b)}
                  >
                    {b.active ? "已启动" : "已暂停"}
                  </button>
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-[12.5px] text-ink-2">
                  <span>{b.link_url ? <>跳转：{b.link_url}</> : "无跳转链接"}</span>
                  <span>排序 #{b.sort_order}</span>
                  <span>{fmtEnd(b.end_at)}</span>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <button type="button" className="btn-ghost" onClick={() => startEdit(b)}>
                  编辑
                </button>
                <button type="button" className="btn-danger" onClick={() => remove(b)}>
                  <Trash2 size={15} />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {editing && (
        <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/50 p-4 sm:p-5">
          <div className="card relative my-auto max-h-[92vh] w-full max-w-3xl overflow-y-auto p-5">
            <button
              type="button"
              aria-label="关闭"
              onClick={() => setEditing(null)}
              className="absolute right-4 top-3 text-[18px] text-ink-2 hover:text-ink"
            >
              ×
            </button>
            <h3 className="text-[17px] font-semibold">{editing.id === 0 ? "新增广告" : "编辑广告"}</h3>

            <div className="mt-4 space-y-3">
              <label className="block">
                <span className="text-[12.5px] text-ink-2">广告标题</span>
                <input
                  className="input mt-1 w-full"
                  value={editing.title}
                  onChange={(e) => setEditing({ ...editing, title: e.target.value })}
                  placeholder="如：本周神器特惠"
                />
              </label>

              <div>
                <span className="text-[12.5px] text-ink-2">广告图片</span>
                <div className="mt-1 flex items-center gap-3">
                  <FileDropInput
                    hasFile={!!editing.image_url}
                    previewUrl={editing.image_url}
                    onChange={(f) => readImage(f)}
                  />
                  {editing.image_url && (
                    <div className="h-12 w-20 overflow-hidden rounded-lg bg-black/[0.04]">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={editing.image_url} alt="" className="h-full w-full object-cover" />
                    </div>
                  )}
                </div>
              </div>

              <label className="block">
                <span className="flex items-center gap-1 text-[12.5px] text-ink-2">
                  <Link2 size={13} /> 点击跳转链接（可选）
                </span>
                <input
                  className="input mt-1 w-full"
                  value={editing.link_url}
                  onChange={(e) => setEditing({ ...editing, link_url: e.target.value })}
                  placeholder="https://… 留空则不跳转"
                />
              </label>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="block">
                  <span className="text-[12.5px] text-ink-2">展示位置（可多选）</span>
                  <div className="mt-1.5 flex flex-col gap-1.5">
                    {POS_OPTIONS.map((o) => {
                      const on = editing.positions.includes(o.key);
                      return (
                        <label key={o.key} className="flex cursor-pointer items-center gap-2 text-[13px]">
                          <input
                            type="checkbox"
                            checked={on}
                            onChange={() => togglePosition(o.key)}
                            className="h-4 w-4 accent-accent"
                          />
                          {o.label}
                        </label>
                      );
                    })}
                  </div>
                </label>
                <label className="block">
                  <span className="text-[12.5px] text-ink-2">排序（小在前）</span>
                  <input
                    type="number"
                    className="input mt-1 w-full"
                    value={editing.sort_order}
                    onChange={(e) => setEditing({ ...editing, sort_order: Number(e.target.value) || 0 })}
                  />
                </label>
              </div>

              {/* 布局预览：全宽横铺，电脑 16:9 + 手机竖版并排，铺满充分利用空间 */}
              <SlotLayoutPreview positions={editing.positions} />

              <div>
                <span className="text-[12.5px] text-ink-2">显示页面（可多选，默认全站）</span>
                <div className="mt-1.5 grid grid-cols-2 gap-1.5">
                  {PAGE_OPTIONS.map((o) => {
                    if (o.key === "all") return null;
                    const cur = (editing.pages || "").split(",").filter(Boolean);
                    const hasAll = cur.includes("all");
                    const on = hasAll || cur.includes(o.key);
                    return (
                      <label key={o.key} className="flex cursor-pointer items-center gap-1.5 text-[12.5px]">
                        <input
                          type="checkbox"
                          checked={on}
                          onChange={() => togglePage(o.key)}
                          className="h-4 w-4 accent-accent"
                        />
                        {o.label}
                      </label>
                    );
                  })}
                  <label className="col-span-2 flex cursor-pointer items-center gap-1.5 border-t border-line pt-1.5 text-[12.5px]">
                    <input
                      type="checkbox"
                      checked={(editing.pages || "").split(",").includes("all")}
                      onChange={() => togglePage("all")}
                      className="h-4 w-4 accent-accent"
                    />
                    <span className="font-medium text-ink-1">全站（所有页面都展示）</span>
                  </label>
                </div>
                <p className="mt-1.5 text-[11px] text-ink-3">
                  单选「全站」则在 装备算价/打造申请/配装方案/材料回收/个人账户/管理后台 全部展示；也可单独勾选若干页面。
                </p>
              </div>

              <label className="block">
                <span className="flex items-center gap-1 text-[12.5px] text-ink-2">轮播切换间隔（毫秒，仅多广告时生效）</span>
                <input
                  type="number"
                  min={200}
                  max={60000}
                  className="input mt-1 w-full"
                  value={editing.interval_ms}
                  onChange={(e) => setEditing({ ...editing, interval_ms: Number(e.target.value) || 4000 })}
                />
                <p className="mt-1 text-[11px] text-ink-3">
                  同一位置存在多条广告时按此间隔自动轮播；仅一条广告则不轮播，此值无效。范围 200~60000 毫秒（默认 4000）。
                </p>
              </label>

              <div>
                <span className="text-[12.5px] text-ink-2">显示周期</span>
                <div className="mt-1.5 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => setEditing({ ...editing, end_at: null })}
                    className={`rounded-pill px-2.5 py-1 text-[12px] font-medium transition-colors ${
                      !editing.end_at ? "bg-accent text-accent-fg" : "bg-black/5 text-ink-2 hover:bg-black/10"
                    }`}
                  >
                    长期显示
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditing({ ...editing, end_at: addPeriod(7) })}
                    className={`rounded-pill px-2.5 py-1 text-[12px] font-medium transition-colors ${
                      editing.end_at && isoToLocal(editing.end_at).startsWith(isoToLocal(addPeriod(7)).slice(0, 10))
                        ? "bg-accent text-accent-fg"
                        : "bg-black/5 text-ink-2 hover:bg-black/10"
                    }`}
                  >
                    显示 1 周
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditing({ ...editing, end_at: addPeriod(30) })}
                    className={`rounded-pill px-2.5 py-1 text-[12px] font-medium transition-colors ${
                      editing.end_at && isoToLocal(editing.end_at).startsWith(isoToLocal(addPeriod(30)).slice(0, 10))
                        ? "bg-accent text-accent-fg"
                        : "bg-black/5 text-ink-2 hover:bg-black/10"
                    }`}
                  >
                    显示 1 个月
                  </button>
                </div>
                <div className="mt-2 flex items-center gap-2">
                  <input
                    type="datetime-local"
                    className="input flex-1"
                    value={isoToLocal(editing.end_at)}
                    onChange={(e) => setEditing({ ...editing, end_at: localToIso(e.target.value) || null })}
                  />
                </div>
                <p className="mt-1 text-[11.5px] text-ink-3">
                  留空为长期显示；可选择「1 周 / 1 个月」，或在上方精确到某天某时刻。到期后自动停止展示。
                </p>
              </div>

              <label className="flex items-center gap-2 text-[13.5px]">
                <input
                  type="checkbox"
                  checked={editing.active}
                  onChange={(e) => setEditing({ ...editing, active: e.target.checked })}
                />
                立即启动该广告
              </label>
            </div>

            <div className="mt-5 flex justify-end gap-2">
              <button type="button" className="btn-ghost" onClick={() => setEditing(null)}>
                取消
              </button>
              <button type="button" className="btn-primary" disabled={saving} onClick={submit}>
                {saving ? "保存中…" : "保存"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}