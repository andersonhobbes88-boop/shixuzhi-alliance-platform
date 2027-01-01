import "server-only";
import { getSupabase } from "@/storage/database/supabase-client";
import { DEFAULT_DESIGN_DOC, DESIGN_DOC_TITLE } from "@/lib/content/design-doc";

/** 设计中心色板 Token（--ov-* CSS 变量层，暗色鎏金主题） */
export interface DesignTokens {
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
  /** 圆角基准 px（2~16） */
  radius: number;
  /** 背景光晕/放射线强度倍率（0~2） */
  glow: number;
}

export const DEFAULT_DESIGN_TOKENS: DesignTokens = {
  bg: "#0a1626",
  bgAlt: "#0e1d33",
  surface: "#101f36",
  border: "#26385a",
  accent: "#e3c27d",
  success: "#86c793",
  warning: "#d9b45f",
  danger: "#c9615a",
  info: "#6fc3e8",
  muted: "#8ba0bf",
  radius: 14,
  glow: 1,
};

/** 军团配色预设（与失序之地同源四军） */
export const DESIGN_PRESETS: { key: string; name: string; desc: string; tokens: DesignTokens }[] = [
  {
    key: "gilded",
    name: "鎏金军械库",
    desc: "默认 · 午夜蓝 × 鎏金（金库台账）",
    tokens: { ...DEFAULT_DESIGN_TOKENS },
  },
  {
    key: "verdant",
    name: "幽绿军帐",
    desc: "翡翠主调 · 沉幕打翏",
    tokens: { ...DEFAULT_DESIGN_TOKENS, bg: "#0a1a14", bgAlt: "#0e241b", surface: "#10271e", border: "#2a4436", accent: "#9fd6a8", success: "#7fcf8f", info: "#6fc3b8", muted: "#8bbfa6", warning: "#cfc06a" },
  },
  {
    key: "crimson",
    name: "血色残阳",
    desc: "暗红主调 · 高压开荒",
    tokens: { ...DEFAULT_DESIGN_TOKENS, bg: "#1a0d0d", bgAlt: "#241212", surface: "#2a1616", border: "#4e2a2a", accent: "#e08575", success: "#a8c79a", info: "#d6b98c", muted: "#bf9186", warning: "#d9a05f" },
  },
  {
    key: "iron",
    name: "玄铁夜幕",
    desc: "冷灰蓝 · 极简克制",
    tokens: { ...DEFAULT_DESIGN_TOKENS, bg: "#0b0e14", bgAlt: "#10141d", surface: "#141926", border: "#2c3446", accent: "#b8c4d9", success: "#8fb8a0", info: "#8fb4cf", muted: "#7d8aa3", warning: "#c9b489" },
  },
];

const HEX_RE = /^#[0-9a-fA-F]{6}$/;

/** 校验并规范化 tokens（非法值回退默认） */
export function sanitizeDesignTokens(input: unknown): DesignTokens {
  const raw = (input ?? {}) as Record<string, unknown>;
  const hex = (v: unknown, fallback: string) => (typeof v === "string" && HEX_RE.test(v) ? v.toLowerCase() : fallback);
  const num = (v: unknown, fallback: number, min: number, max: number) => {
    const n = typeof v === "number" ? v : Number(v);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n * 10) / 10)) : fallback;
  };
  return {
    bg: hex(raw.bg, DEFAULT_DESIGN_TOKENS.bg),
    bgAlt: hex(raw.bgAlt, DEFAULT_DESIGN_TOKENS.bgAlt),
    surface: hex(raw.surface, DEFAULT_DESIGN_TOKENS.surface),
    border: hex(raw.border, DEFAULT_DESIGN_TOKENS.border),
    accent: hex(raw.accent, DEFAULT_DESIGN_TOKENS.accent),
    success: hex(raw.success, DEFAULT_DESIGN_TOKENS.success),
    warning: hex(raw.warning, DEFAULT_DESIGN_TOKENS.warning),
    danger: hex(raw.danger, DEFAULT_DESIGN_TOKENS.danger),
    info: hex(raw.info, DEFAULT_DESIGN_TOKENS.info),
    muted: hex(raw.muted, DEFAULT_DESIGN_TOKENS.muted),
    radius: num(raw.radius, DEFAULT_DESIGN_TOKENS.radius, 2, 16),
    glow: num(raw.glow, DEFAULT_DESIGN_TOKENS.glow, 0, 2),
  };
}

/** 由 tokens 生成 --ov-* 覆盖层 CSS（注入 :root，globals.css 中 html.dark 引用） */
export function buildDesignCss(t: DesignTokens): string {
  return [
    `:root{`,
    `--ov-bg:${t.bg};`,
    `--ov-bg-alt:${t.bgAlt};`,
    `--ov-surface:${t.surface};`,
    `--ov-border:${t.border};`,
    `--ov-accent:${t.accent};`,
    `--ov-success:${t.success};`,
    `--ov-warning:${t.warning};`,
    `--ov-danger:${t.danger};`,
    `--ov-info:${t.info};`,
    `--ov-muted:${t.muted};`,
    `--ov-radius:${t.radius};`,
    `--ov-glow:${t.glow};`,
    `}`,
  ].join("");
}

/* ---------------- app_settings 读写（15s 内存缓存，全站请求高频） ---------------- */

type CacheEntry = { tokens: DesignTokens; doc: string | null; at: number };
let cache: CacheEntry | null = null;
const CACHE_MS = 15_000;

async function readSettings(): Promise<{ tokens: DesignTokens; doc: string | null }> {
  if (cache && Date.now() - cache.at < CACHE_MS) {
    return { tokens: cache.tokens, doc: cache.doc };
  }
  const db = getSupabase();
  const { data } = await db.from("app_settings").select("value").eq("key", "design_tokens").maybeSingle();
  // value 列为 text：tokens 存的是 JSON 字符串（兼容历史对象形态）
  let rawTokens: unknown = data?.value;
  if (typeof rawTokens === "string") {
    try {
      rawTokens = JSON.parse(rawTokens);
    } catch {
      rawTokens = null;
    }
  }
  const tokens = sanitizeDesignTokens(rawTokens);
  const { data: docRow } = await db.from("app_settings").select("value").eq("key", "design_doc").maybeSingle();
  const docRaw = docRow?.value;
  const doc = typeof docRaw === "string" && docRaw.trim().length >= 50 ? docRaw.slice(0, 200_000) : null;
  cache = { tokens, doc, at: Date.now() };
  return { tokens, doc };
}

export function invalidateDesignCache() {
  cache = null;
}

/** layout 注入用：tokens 与默认一致且未自定义文档时返回 null（不注入，走 CSS 默认值） */
export async function getDesignCss(): Promise<string | null> {
  try {
    const { tokens, doc } = await readSettings();
    const css = buildDesignCss(tokens);
    void doc;
    return css;
  } catch {
    return null;
  }
}

export async function getDesignTokens(): Promise<DesignTokens> {
  const { tokens } = await readSettings();
  return tokens;
}

export async function getDesignDoc(): Promise<{ doc: string; isCustom: boolean }> {
  const { doc } = await readSettings();
  return { doc: doc ?? DEFAULT_DESIGN_DOC, isCustom: doc != null };
}

export async function saveDesignTokens(tokens: DesignTokens, _operator: { id: number; name: string }) {
  const db = getSupabase();
  const value = sanitizeDesignTokens(tokens);
  const { error } = await db
    .from("app_settings")
    .upsert({ key: "design_tokens", value: JSON.stringify(value) }, { onConflict: "key" });
  if (error) throw new Error(error.message);
  invalidateDesignCache();
  return value;
}

export async function saveDesignDoc(doc: string, _operator: { id: number; name: string }) {
  const db = getSupabase();
  const trimmed = doc.trim().slice(0, 200_000);
  if (trimmed.length < 50) throw new Error("文档内容过短（至少 50 字）");
  const { error } = await db
    .from("app_settings")
    .upsert({ key: "design_doc", value: trimmed }, { onConflict: "key" });
  if (error) throw new Error(error.message);
  invalidateDesignCache();
  return trimmed;
}

export async function resetDesignAll(operator: { id: number; name: string }) {
  const db = getSupabase();
  await db.from("app_settings").delete().in("key", ["design_tokens", "design_doc"]);
  invalidateDesignCache();
  void operator;
}

export { DESIGN_DOC_TITLE };
