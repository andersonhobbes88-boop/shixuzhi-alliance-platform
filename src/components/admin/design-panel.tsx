"use client";

import { useCallback, useEffect, useState } from "react";
import {
  ChevronDown,
  Copy,
  Download,
  FileText,
  Image as ImageIcon,
  Loader2,
  Package,
  Palette,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  Trash2,
} from "lucide-react";
import { centerNotify } from "@/components/notify/center-notify";
import { confirmDialog } from "@/components/ui/confirm-dialog";
import { FileDropInput } from "@/components/ui/file-drop-input";

/* ---------- 类型 ---------- */

interface DesignTokens {
  bg: string;
  bgAlt: string;
  surface: string;
  border: string;
  accent: string;
  success: string;
  warning: string;
  danger: string;
  info: string;
  muted: string;
  radius: number;
  glow: number;
}

interface DesignAssetRow {
  id: number;
  name: string;
  category: "icon" | "element";
  mime: string;
  dataUri: string;
  note: string;
  active: boolean;
  sortOrder: number;
}

const PRESETS: { key: string; name: string; desc: string; dots: string[]; tokens: DesignTokens }[] = [
  {
    key: "gilded",
    name: "鎏金军械库",
    desc: "默认 · 午夜蓝 × 鎏金（金库台账）",
    dots: ["#0a1626", "#26385a", "#e3c27d", "#86c793"],
    tokens: { bg: "#0a1626", bgAlt: "#0e1d33", surface: "#101f36", border: "#26385a", accent: "#e3c27d", success: "#86c793", warning: "#d9b45f", danger: "#c9615a", info: "#6fc3e8", muted: "#8ba0bf", radius: 14, glow: 1 },
  },
  {
    key: "verdant",
    name: "幽绿军帐",
    desc: "翡翠主调 · 沉稳打样",
    dots: ["#0a1a14", "#2a4436", "#9fd6a8", "#6fc3b8"],
    tokens: { bg: "#0a1a14", bgAlt: "#0e241b", surface: "#10271e", border: "#2a4436", accent: "#9fd6a8", success: "#7fcf8f", warning: "#cfc06a", danger: "#c9615a", info: "#6fc3b8", muted: "#8bbfa6", radius: 14, glow: 1 },
  },
  {
    key: "crimson",
    name: "血色残阳",
    desc: "暗红主调 · 高压开荒",
    dots: ["#1a0d0d", "#4e2a2a", "#e08575", "#d6b98c"],
    tokens: { bg: "#1a0d0d", bgAlt: "#241212", surface: "#2a1616", border: "#4e2a2a", accent: "#e08575", success: "#a8c79a", warning: "#d9a05f", danger: "#c9615a", info: "#d6b98c", muted: "#bf9186", radius: 14, glow: 1 },
  },
  {
    key: "iron",
    name: "玄铁夜幕",
    desc: "冷灰蓝 · 极简克制",
    dots: ["#0b0e14", "#2c3446", "#b8c4d9", "#8fb4cf"],
    tokens: { bg: "#0b0e14", bgAlt: "#10141d", surface: "#141926", border: "#2c3446", accent: "#b8c4d9", success: "#8fb8a0", warning: "#c9b489", danger: "#c9615a", info: "#8fb4cf", muted: "#7d8aa3", radius: 14, glow: 1 },
  },
];

const TOKEN_FIELDS: { key: keyof DesignTokens; label: string; desc: string }[] = [
  { key: "bg", label: "页面底色", desc: "午夜蓝基底" },
  { key: "bgAlt", label: "渐变辅色", desc: "页面顶部微亮" },
  { key: "surface", label: "面板底色", desc: "卡片背景" },
  { key: "border", label: "面板描边", desc: "1px 蓝金细边" },
  { key: "accent", label: "主强调（鎏金）", desc: "标题/按钮/高亮" },
  { key: "success", label: "增益色（玉绿）", desc: "节省/收益/成功" },
  { key: "warning", label: "次级提醒", desc: "温润黄（借金系）" },
  { key: "danger", label: "警示色（绛朱）", desc: "下架/违规/危险" },
  { key: "info", label: "对象色（天青）", desc: "装备/材料/物品" },
  { key: "muted", label: "弱化文字色", desc: "次要信息" },
];

/** 通用版导出头：剥离本站业务映射，跨站点可直接复用 */
const UNIVERSAL_DOC_INTRO = `# 鎏金 HUD 设计系统（通用版 · 跨站点复用）

> **版本说明**：本文件为「通用版」导出——剥离了具体站点的业务语义映射，任何站点可直接按「语义槽位」填充业务含义后接入。原版（站点专属版）请在「设计中心 → 导出设计规范」选择「原版」获取。

---

`;

/* ---------- 组件 ---------- */

export default function DesignPanel() {
  const [loading, setLoading] = useState(true);
  const [tokens, setTokens] = useState<DesignTokens | null>(null);
  const [savedTokens, setSavedTokens] = useState<DesignTokens | null>(null);
  const [doc, setDoc] = useState("");
  const [docIsCustom, setDocIsCustom] = useState(false);
  const [assets, setAssets] = useState<DesignAssetRow[]>([]);
  const [savingTokens, setSavingTokens] = useState(false);
  const [savingDoc, setSavingDoc] = useState(false);
  const [exportMode, setExportMode] = useState<"original" | "universal">("original");
  const [exportText, setExportText] = useState("");
  const [assetOpen, setAssetOpen] = useState(false);
  const [editing, setEditing] = useState<DesignAssetRow | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/admin/design", { cache: "no-store" });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "读取失败");
      const d = json.data as {
        tokens: DesignTokens;
        doc: string;
        docIsCustom: boolean;
        assets: DesignAssetRow[];
      };
      setTokens(d.tokens);
      setSavedTokens(d.tokens);
      setDoc(d.doc);
      setDocIsCustom(d.docIsCustom);
      setAssets(d.assets ?? []);
    } catch (err) {
      centerNotify({ kind: "err", title: "读取失败", message: err instanceof Error ? err.message : "请稍后重试" });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  /** 本地实时预览：把 --ov-* 写到根元素 */
  const preview = useCallback((t: DesignTokens) => {
    const root = document.documentElement;
    root.style.setProperty("--ov-bg", t.bg);
    root.style.setProperty("--ov-bg-alt", t.bgAlt);
    root.style.setProperty("--ov-surface", t.surface);
    root.style.setProperty("--ov-border", t.border);
    root.style.setProperty("--ov-accent", t.accent);
    root.style.setProperty("--ov-success", t.success);
    root.style.setProperty("--ov-warning", t.warning);
    root.style.setProperty("--ov-danger", t.danger);
    root.style.setProperty("--ov-info", t.info);
    root.style.setProperty("--ov-muted", t.muted);
    root.style.setProperty("--ov-radius", String(t.radius));
    root.style.setProperty("--ov-glow", String(t.glow));
  }, []);

  const updateToken = (key: keyof DesignTokens, value: string | number) => {
    setTokens((prev) => {
      if (!prev) return prev;
      const next = { ...prev, [key]: value } as DesignTokens;
      preview(next);
      return next;
    });
  };

  const applyPreset = (p: (typeof PRESETS)[number]) => {
    setTokens({ ...p.tokens });
    preview(p.tokens);
    centerNotify({ kind: "info", title: `已应用预设「${p.name}」`, message: "确认无误后点击「保存并全站生效」" });
  };

  const restorePreview = () => {
    if (savedTokens) {
      setTokens({ ...savedTokens });
      preview(savedTokens);
    }
  };

  const saveTokens = async () => {
    if (!tokens) return;
    setSavingTokens(true);
    try {
      const res = await fetch("/api/admin/design", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "tokens", tokens }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "保存失败");
      setSavedTokens({ ...tokens });
      centerNotify({ kind: "ok", title: "主题已保存", message: "新色板已全站生效" });
    } catch (err) {
      centerNotify({ kind: "err", title: "保存失败", message: err instanceof Error ? err.message : "请稍后重试" });
    } finally {
      setSavingTokens(false);
    }
  };

  const resetAll = async () => {
    const okReset = await confirmDialog({ title: "恢复全部默认", description: "确认恢复全部默认（色板 + 设计文档 + 关闭全部自定义）？", actionText: "恢复默认", danger: true });
    if (!okReset) return;
    try {
      const res = await fetch("/api/admin/design", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "reset" }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "重置失败");
      centerNotify({ kind: "ok", title: "已恢复默认", message: "刷新后按默认主题渲染" });
      await load();
      document.documentElement.style.removeProperty("--ov-bg");
      document.documentElement.style.removeProperty("--ov-bg-alt");
      document.documentElement.style.removeProperty("--ov-surface");
      document.documentElement.style.removeProperty("--ov-border");
      document.documentElement.style.removeProperty("--ov-accent");
      document.documentElement.style.removeProperty("--ov-success");
      document.documentElement.style.removeProperty("--ov-warning");
      document.documentElement.style.removeProperty("--ov-danger");
      document.documentElement.style.removeProperty("--ov-info");
      document.documentElement.style.removeProperty("--ov-muted");
      document.documentElement.style.removeProperty("--ov-radius");
      document.documentElement.style.removeProperty("--ov-glow");
    } catch (err) {
      centerNotify({ kind: "err", title: "重置失败", message: err instanceof Error ? err.message : "请稍后重试" });
    }
  };

  const saveDoc = async () => {
    setSavingDoc(true);
    try {
      const res = await fetch("/api/admin/design", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "doc", doc }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "保存失败");
      setDocIsCustom(true);
      centerNotify({ kind: "ok", title: "文档已保存", message: `共 ${doc.length} 字，可在下方导出` });
    } catch (err) {
      centerNotify({ kind: "err", title: "保存失败", message: err instanceof Error ? err.message : "请稍后重试" });
    } finally {
      setSavingDoc(false);
    }
  };

  /* ---------- 导出 ---------- */

  const tokensTable = (t: DesignTokens, variant: "original" | "universal") => {
    const coin = variant === "original" ? "售价/银币/余额（本站货币）" : "货币/核心金额（接入站自填）";
    const fame = variant === "original" ? "节省/收益/成功（本站增益）" : "正向收益/增益数据（接入站自填）";
    const item = variant === "original" ? "装备/材料/配装对象（本站物品）" : "中性对象/物品数据（接入站自填）";
    const rec = variant === "original" ? "下架/违规/警示（本站警示）" : "警示/进行中/危险动作（接入站自填）";
    return [
      "## 当前主题参数", "",
      "| 参数 | 值 |", "| --- | --- |",
      `| 页面底色 | \`${t.bg}\` |`,
      `| 背景渐变辅色 | \`${t.bgAlt}\` |`,
      `| 面板底色 | \`${t.surface}\` |`,
      `| 面板描边 | \`${t.border}\` |`,
      `| 主强调（鎏金） | \`${t.accent}\` |`,
      `| 增益色（--fame） | \`${t.success}\` · ${fame} |`,
      `| 次级提醒 | \`${t.warning}\` |`,
      `| 警示色（--rec） | \`${t.danger}\` · ${rec} |`,
      `| 对象色（--item） | \`${t.info}\` · ${item} |`,
      `| 货币/强调金（--coin） | \`${t.accent}\` · ${coin} |`,
      `| 弱化文字色 | \`${t.muted}\` |`,
      `| 圆角基准 | \`${t.radius}px\` |`,
      `| 背景光晕强度 | \`×${t.glow}\` |`,
      "",
    ].join("\n");
  };

  const assetPackSection = (rows: DesignAssetRow[]) => {
    const active = rows.filter((r) => r.active);
    if (active.length === 0) return "## 素材清单\n\n（素材库暂无启用素材。）";
    const lines: string[] = [
      "## 素材清单（打包导出 · 自包含 data URI）", "",
      "> 引用方式：解码 data URI 保存为对应格式文件；站点内统一走 `/api/design/assets/<id>` 公开地址作 `<img src>`。", "",
      "| # | 名称 | 类别 | 格式 | 引用地址 | 说明 |", "| --- | --- | --- | --- | --- | --- |",
    ];
    active.forEach((a, i) => {
      lines.push(`| ${i + 1} | ${a.name} | ${a.category === "icon" ? "图标" : "设计元素"} | ${a.mime.replace("image/", "")} | \`/api/design/assets/${a.id}\` | ${a.note || "—"} |`);
    });
    lines.push("");
    active.forEach((a) => {
      lines.push(`### ${a.name}（#${a.id} · ${a.category === "icon" ? "图标" : "设计元素"}）`, "", "```", a.dataUri, "```", "");
    });
    return lines.join("\n");
  };

  const buildExport = (mode: "original" | "universal") => {
    if (!tokens) return "";
    if (mode === "universal") {
      return [UNIVERSAL_DOC_INTRO, tokensTable(tokens, "universal"), assetPackSection(assets)].join("\n");
    }
    return [doc, tokensTable(tokens, "original"), assetPackSection(assets)].join("\n");
  };

  const refreshExport = (mode: "original" | "universal") => {
    setExportMode(mode);
    setExportText(buildExport(mode));
  };

  const copyExport = async () => {
    const text = exportText || buildExport(exportMode);
    try {
      await navigator.clipboard.writeText(text);
      centerNotify({ kind: "ok", title: "已复制全文", message: `${text.length} 字（含素材 data URI）` });
    } catch {
      centerNotify({ kind: "err", title: "复制失败", message: "浏览器拒绝了剪贴板权限，请手动全选复制" });
    }
  };

  const downloadExport = async () => {
    const text = exportText || buildExport(exportMode);
    const filename = exportMode === "original" ? "design-spec-original.md" : "design-spec-universal.md";
    try {
      const blob = new Blob([text], { type: "text/markdown;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      link.click();
      window.URL.revokeObjectURL(url);
      centerNotify({ kind: "ok", title: "已开始下载", message: filename });
    } catch {
      centerNotify({ kind: "err", title: "下载失败", message: "请改用「复制全文」" });
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center gap-2 py-16 text-sm text-ink-2">
        <Loader2 className="h-4 w-4 animate-spin text-accent" /> 正在加载设计中心…
      </div>
    );
  }
  if (!tokens) return null;

  return (
    <div className="space-y-5">
      {/* 配色预设 */}
      <section className="card p-4">
        <div className="mb-3 flex items-center gap-2">
          <Palette className="h-4 w-4 text-accent" />
          <h2 className="font-semibold text-foreground">配色预设</h2>
          <span className="text-xs text-ink-3">点击应用 → 微调 → 保存全站生效</span>
        </div>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {PRESETS.map((p) => {
            const activeNow = tokens.bg === p.tokens.bg && tokens.accent === p.tokens.accent;
            return (
              <button
                key={p.key}
                type="button"
                onClick={() => applyPreset(p)}
                className={
                  "rounded-card border p-3 text-left transition-colors " +
                  (activeNow ? "border-accent bg-accent/10" : "border-line hover:border-accent/50")
                }
              >
                <div className="mb-2 flex gap-1.5">
                  {p.dots.map((c) => (
                    <span key={c} className="h-4 w-4 rounded-full border border-line" style={{ background: c }} />
                  ))}
                </div>
                <div className="text-sm font-medium text-foreground">{p.name}</div>
                <div className="mt-0.5 text-xs text-ink-3">{p.desc}</div>
              </button>
            );
          })}
        </div>
      </section>

      {/* 色板微调 */}
      <section className="card p-4">
        <div className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Palette className="h-4 w-4 text-accent" />
            <h2 className="font-semibold text-foreground">色板微调</h2>
          </div>
          <div className="flex items-center gap-2">
            <button type="button" className="btn-ghost btn-sm" onClick={restorePreview}>
              <RotateCcw className="h-3.5 w-3.5" /> 撤销预览
            </button>
            <button type="button" className="btn-danger btn-sm" onClick={resetAll}>
              恢复全部默认
            </button>
          </div>
        </div>
        <div className="grid gap-x-6 gap-y-2.5 md:grid-cols-2">
          {TOKEN_FIELDS.map((f) => (
            <div key={f.key} className="flex items-center gap-3 rounded-card border border-line bg-bg-alt/40 px-3 py-2">
              <input
                type="color"
                value={tokens[f.key] as string}
                onChange={(e) => updateToken(f.key, e.target.value)}
                className="h-7 w-9 shrink-0 cursor-pointer rounded border border-line bg-transparent p-0"
                aria-label={f.label}
              />
              <div className="min-w-0 flex-1">
                <div className="truncate text-[13px] font-medium text-foreground">{f.label}</div>
                <div className="truncate text-[11px] text-ink-3">{f.desc}</div>
              </div>
              <input
                type="text"
                value={tokens[f.key] as string}
                onChange={(e) => {
                  const v = e.target.value.trim();
                  if (/^#[0-9a-fA-F]{6}$/.test(v)) updateToken(f.key, v.toLowerCase());
                }}
                className="input w-[104px] px-2 py-1 text-center font-mono text-xs"
                spellCheck={false}
              />
            </div>
          ))}
        </div>
        <div className="mt-3 grid gap-4 md:grid-cols-2">
          <label className="rounded-card border border-line bg-bg-alt/40 px-3 py-2.5">
            <div className="flex items-center justify-between text-[13px] font-medium text-foreground">
              <span>圆角基准</span>
              <span className="font-mono text-accent">{tokens.radius}px</span>
            </div>
            <input
              type="range"
              min={2}
              max={16}
              step={1}
              value={tokens.radius}
              onChange={(e) => updateToken("radius", Number(e.target.value))}
              className="mt-2 w-full accent-[var(--ov-accent,var(--color-accent))]"
            />
            <div className="mt-0.5 text-[11px] text-ink-3">2~16px，卡片/按钮/输入框统一跟随</div>
          </label>
          <label className="rounded-card border border-line bg-bg-alt/40 px-3 py-2.5">
            <div className="flex items-center justify-between text-[13px] font-medium text-foreground">
              <span>背景放射线 / 光晕强度</span>
              <span className="font-mono text-accent">×{tokens.glow}</span>
            </div>
            <input
              type="range"
              min={0}
              max={2}
              step={0.1}
              value={tokens.glow}
              onChange={(e) => updateToken("glow", Number(e.target.value))}
              className="mt-2 w-full accent-[var(--ov-accent,var(--color-accent))]"
            />
            <div className="mt-0.5 text-[11px] text-ink-3">0 为关闭背景特效，2 为最强</div>
          </label>
        </div>
        <div className="mt-4">
          <button type="button" className="btn-primary" onClick={saveTokens} disabled={savingTokens}>
            {savingTokens ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
            保存并全站生效
          </button>
        </div>
      </section>

      {/* 设计系统文档 */}
      <section className="card p-4">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <FileText className="h-4 w-4 text-accent" />
            <h2 className="font-semibold text-foreground">设计系统文档（本站视觉规范）</h2>
            {docIsCustom ? (
              <span className="rounded-full border border-accent/40 bg-accent/10 px-2 py-0.5 text-[11px] text-accent">已自定义</span>
            ) : (
              <span className="rounded-full border border-line bg-bg-alt px-2 py-0.5 text-[11px] text-ink-3">系统默认版</span>
            )}
          </div>
          <button type="button" className="btn-primary btn-sm" onClick={saveDoc} disabled={savingDoc}>
            {savingDoc ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
            保存文档
          </button>
        </div>
        <p className="mb-2 text-xs text-ink-3">
          分层规范：核心设计语言（跨站点通用）+ 本站应用层。导出「原版」含此文档 + 当前参数 + 素材包；导出「通用版」为跨站通用规范。上限 200,000 字。
        </p>
        <textarea
          value={doc}
          onChange={(e) => setDoc(e.target.value.slice(0, 200_000))}
          rows={14}
          spellCheck={false}
          className="input w-full font-mono text-xs leading-relaxed"
          placeholder="设计系统文档（Markdown）…"
        />
        <div className="mt-1 text-right text-[11px] text-ink-3">{doc.length} / 200,000 字</div>
      </section>

      {/* 素材库 */}
      <AssetLibrary
        assets={assets}
        open={assetOpen}
        onToggle={() => setAssetOpen((v) => !v)}
        editing={editing}
        onEdit={(a) => setEditing(a)}
        onCloseEdit={() => setEditing(null)}
        onChanged={load}
      />

      {/* 导出 */}
      <section className="card p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Package className="h-4 w-4 text-accent" />
            <h2 className="font-semibold text-foreground">导出设计规范</h2>
            <span className="text-xs text-ink-3">文档 + 当前参数表 + 素材包（自包含）</span>
          </div>
          <div className="flex items-center gap-2">
            <button type="button" className="btn-ghost btn-sm" onClick={() => refreshExport(exportMode)}>
              <RotateCcw className="h-3.5 w-3.5" /> 重新生成
            </button>
            <button type="button" className="btn-secondary btn-sm" onClick={copyExport}>
              <Copy className="h-3.5 w-3.5" /> 复制全文
            </button>
            <button type="button" className="btn-primary btn-sm" onClick={downloadExport}>
              <Download className="h-3.5 w-3.5" /> 下载 Markdown
            </button>
          </div>
        </div>
        <div className="mb-2 flex gap-2">
          {(
            [
              { key: "original", label: "原版（本站专属）", desc: "当前编辑的设计文档 + 本站语义参数" },
              { key: "universal", label: "通用版（跨站通用）", desc: "通用设计语言说明 + 通用语义槽位，可直接复用" },
            ] as const
          ).map((m) => (
            <button
              key={m.key}
              type="button"
              onClick={() => refreshExport(m.key)}
              className={
                "flex-1 rounded-card border px-3 py-2 text-left transition-colors " +
                (exportMode === m.key ? "border-accent bg-accent/10" : "border-line hover:border-accent/50")
              }
            >
              <div className="text-[13px] font-medium text-foreground">{m.label}</div>
              <div className="mt-0.5 text-[11px] text-ink-3">{m.desc}</div>
            </button>
          ))}
        </div>
        <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-all rounded-card border border-line bg-bg-alt/60 p-3 font-mono text-[11px] leading-relaxed text-ink-2">
          {exportText || "点击左侧版本生成导出内容…"}
        </pre>
      </section>
    </div>
  );
}

/* ---------- 素材库子组件 ---------- */

function AssetLibrary(props: {
  assets: DesignAssetRow[];
  open: boolean;
  onToggle: () => void;
  editing: DesignAssetRow | null;
  onEdit: (a: DesignAssetRow) => void;
  onCloseEdit: () => void;
  onChanged: () => Promise<void>;
}) {
  const { assets, open, onToggle, editing, onEdit, onCloseEdit, onChanged } = props;
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState<{ name: string; category: "icon" | "element"; note: string; dataUri: string; mime: string; fileName: string }>({
    name: "",
    category: "icon",
    note: "",
    dataUri: "",
    mime: "image/png",
    fileName: "",
  });

  useEffect(() => {
    if (editing) {
      setForm({
        name: editing.name,
        category: editing.category,
        note: editing.note,
        dataUri: "",
        mime: editing.mime,
        fileName: "",
      });
    } else {
      setForm({ name: "", category: "icon", note: "", dataUri: "", mime: "image/png", fileName: "" });
    }
  }, [editing]);

  const pickFile = (file: File | null) => {
    if (!file) return;
    if (file.size > 1_000_000) {
      centerNotify({ kind: "warn", title: "图片过大", message: "请压缩到 1MB 以内再上传（推荐 WebP/PNG）" });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const uri = String(reader.result ?? "");
      const m = /^data:([a-z+./-]+);base64,/.exec(uri);
      setForm((prev) => ({ ...prev, dataUri: uri, mime: m ? m[1] : "image/png", fileName: file.name }));
    };
    reader.readAsDataURL(file);
  };

  const submit = async () => {
    if (!form.name.trim()) {
      centerNotify({ kind: "warn", title: "请填写素材名称", message: "" });
      return;
    }
    if (!editing && !form.dataUri) {
      centerNotify({ kind: "warn", title: "请选择图片文件", message: "" });
      return;
    }
    setBusy(true);
    try {
      const body = editing
        ? {
            action: "asset.update",
            id: editing.id,
            name: form.name,
            category: form.category,
            note: form.note,
            dataUri: form.dataUri,
            mime: form.mime,
          }
        : { action: "asset.create", name: form.name, category: form.category, note: form.note, dataUri: form.dataUri, mime: form.mime };
      const res = await fetch("/api/admin/design", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "保存失败");
      centerNotify({ kind: "ok", title: editing ? "素材已更新" : "素材已上传", message: form.name });
      onCloseEdit();
      await onChanged();
    } catch (err) {
      centerNotify({ kind: "err", title: "保存失败", message: err instanceof Error ? err.message : "请稍后重试" });
    } finally {
      setBusy(false);
    }
  };

  const toggleActive = async (a: DesignAssetRow) => {
    try {
      const res = await fetch("/api/admin/design", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "asset.update", id: a.id, active: !a.active }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "操作失败");
      await onChanged();
    } catch (err) {
      centerNotify({ kind: "err", title: "操作失败", message: err instanceof Error ? err.message : "请稍后重试" });
    }
  };

  const remove = async (a: DesignAssetRow) => {
    const okDel = await confirmDialog({ title: "删除素材", description: `确认删除素材「${a.name}」？导出规范后将不再包含该素材。`, actionText: "删除", danger: true });
    if (!okDel) return;
    try {
      const res = await fetch("/api/admin/design", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "asset.delete", id: a.id }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "删除失败");
      centerNotify({ kind: "ok", title: "已删除", message: a.name });
      await onChanged();
    } catch (err) {
      centerNotify({ kind: "err", title: "删除失败", message: err instanceof Error ? err.message : "请稍后重试" });
    }
  };

  return (
    <section className="card p-4">
      <button type="button" onClick={onToggle} className="flex w-full items-center justify-between gap-2 text-left">
        <div className="flex items-center gap-2">
          <ImageIcon className="h-4 w-4 text-accent" />
          <h2 className="font-semibold text-foreground">素材库（设计元素 / Icon）</h2>
          <span className="rounded-full border border-line bg-bg-alt px-2 py-0.5 text-[11px] text-ink-3">
            {assets.filter((a) => a.active).length} 项启用
          </span>
        </div>
        <ChevronDown className={"h-4 w-4 text-ink-3 transition-transform " + (open ? "rotate-180" : "")} />
      </button>
      <p className="mt-1.5 text-xs text-ink-3">
        统一收口品牌素材：上传后前台经 <code className="font-mono">/api/design/assets/{"<id>"}</code> 公开调用；导出规范时自动打包（自包含 data URI）。新增物料一律先进素材库，确保全站统一。
      </p>
      {open && (
        <div className="mt-3 space-y-3">
          {/* 编辑 / 新增表单 */}
          <div className="rounded-card border border-line bg-bg-alt/40 p-3">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-[13px] font-medium text-foreground">{editing ? `编辑素材 #${editing.id}` : "新增素材"}</span>
              {editing && (
                <button type="button" className="btn-ghost btn-sm" onClick={onCloseEdit}>
                  取消编辑
                </button>
              )}
            </div>
            <div className="grid gap-2 md:grid-cols-[1fr_140px_auto]">
              <input
                value={form.name}
                onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
                placeholder="素材名称（如：金环徽记 / 分隔金线）"
                className="input"
                maxLength={60}
              />
              <select
                value={form.category}
                onChange={(e) => setForm((p) => ({ ...p, category: e.target.value as "icon" | "element" }))}
                className="input"
              >
                <option value="icon">图标（icon）</option>
                <option value="element">设计元素（纹理/图形）</option>
              </select>
              <FileDropInput
                onChange={(f) => pickFile(f)}
                triggerLabel={editing ? "换图（可粘贴/拖拽/双击）" : "选择图片（单击可粘贴/拖拽/双击）"}
                hasFile={!!form.dataUri}
                previewUrl={form.dataUri}
                accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml"
              />
            </div>
            <input
              value={form.note}
              onChange={(e) => setForm((p) => ({ ...p, note: e.target.value }))}
              placeholder="用途说明（可选，会写进导出文档，如「按钮主色徽记 · 512px」）"
              className="input mt-2"
              maxLength={300}
            />
            {form.dataUri && (
              <div className="mt-2 flex items-center gap-2">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={form.dataUri} alt="预览" className="h-10 w-10 rounded border border-line object-contain" />
                <span className="text-[11px] text-ink-3">{form.fileName} · 就绪</span>
              </div>
            )}
            <div className="mt-2">
              <button type="button" className="btn-primary btn-sm" onClick={submit} disabled={busy}>
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
                {editing ? "保存修改" : "上传入库"}
              </button>
            </div>
          </div>

          {/* 素材列表 */}
          {assets.length === 0 ? (
            <div className="rounded-card border border-dashed border-line py-8 text-center text-sm text-ink-3">暂无素材，上传第一个设计元素吧</div>
          ) : (
            <div className="grid gap-2 sm:grid-cols-2">
              {assets.map((a) => (
                <div
                  key={a.id}
                  className={"flex items-center gap-3 rounded-card border p-2.5 " + (a.active ? "border-line" : "border-line/50 opacity-60")}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={a.dataUri} alt={a.name} className="h-11 w-11 shrink-0 rounded border border-line object-contain p-0.5" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-[13px] font-medium text-foreground">{a.name}</span>
                      <span className="shrink-0 rounded-full border border-line px-1.5 text-[10px] text-ink-3">
                        {a.category === "icon" ? "图标" : "元素"}
                      </span>
                      {!a.active && <span className="shrink-0 rounded-full border border-danger/40 px-1.5 text-[10px] text-danger">停用</span>}
                    </div>
                    <div className="truncate text-[11px] text-ink-3">{a.note || `/api/design/assets/${a.id}`}</div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <button type="button" className="btn-ghost btn-sm px-1.5" title={a.active ? "停用" : "启用"} onClick={() => toggleActive(a)}>
                      {a.active ? "停用" : "启用"}
                    </button>
                    <button type="button" className="btn-ghost btn-sm px-1.5" title="编辑" onClick={() => onEdit(a)}>
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    <button type="button" className="btn-ghost btn-sm px-1.5 text-danger" title="删除" onClick={() => remove(a)}>
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
