import "server-only";
import { getSupabase } from "@/storage/database/supabase-client";

/** 设计素材库：统一收口常用设计元素/icon，前台经 /api/design/assets/[id] 公开只读调用 */
export interface DesignAsset {
  id: number;
  name: string;
  category: "icon" | "element";
  mime: string;
  dataUri: string;
  note: string;
  active: boolean;
  sortOrder: number;
  updatedAt: string;
}

const MIME_WHITELIST = new Set(["image/png", "image/jpeg", "image/webp", "image/gif", "image/svg+xml"]);
const MAX_URI_BYTES = 1_400_000; // 与广告位同规格：1.4MB data URI 上限

function shapeAsset(r: Record<string, unknown>): DesignAsset {
  return {
    id: Number(r.id),
    name: String(r.name ?? ""),
    category: r.category === "element" ? "element" : "icon",
    mime: String(r.mime ?? "image/png"),
    dataUri: String(r.data_uri ?? ""),
    note: String(r.note ?? ""),
    active: Boolean(r.active),
    sortOrder: Number(r.sort_order ?? 0),
    updatedAt: String(r.updated_at ?? ""),
  };
}

export function validateAssetDataUri(dataUri: string): string | null {
  if (typeof dataUri !== "string" || !dataUri.startsWith("data:")) return "图片数据不合法";
  const match = /^data:([a-z+./-]+);base64,/.exec(dataUri);
  if (!match || !MIME_WHITELIST.has(match[1])) return "仅支持 png/jpg/webp/gif/svg 图片";
  if (dataUri.length > MAX_URI_BYTES) return "图片过大（上限 1.4MB），请压缩后再上传";
  return null;
}

export async function listDesignAssets(includeInactive = false): Promise<DesignAsset[]> {
  const db = getSupabase();
  let query = db
    .from("design_assets")
    .select("id,name,category,mime,data_uri,note,active,sort_order,updated_at")
    .order("sort_order", { ascending: true })
    .order("id", { ascending: true });
  if (!includeInactive) query = query.eq("active", true);
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return (data ?? []).map(shapeAsset);
}

export async function getDesignAsset(id: number): Promise<DesignAsset | null> {
  const db = getSupabase();
  const { data, error } = await db.from("design_assets").select("*").eq("id", id).maybeSingle();
  if (error) throw new Error(error.message);
  return data ? shapeAsset(data) : null;
}

export interface SaveAssetInput {
  name: string;
  category: "icon" | "element";
  mime: string;
  dataUri: string;
  note?: string;
  sortOrder?: number;
  active?: boolean;
}

export async function createDesignAsset(input: SaveAssetInput): Promise<DesignAsset> {
  const db = getSupabase();
  const { data, error } = await db
    .from("design_assets")
    .insert({
      name: input.name.slice(0, 60),
      category: input.category,
      mime: input.mime,
      data_uri: input.dataUri,
      note: (input.note ?? "").slice(0, 300),
      sort_order: input.sortOrder ?? 0,
      active: input.active ?? true,
    })
    .select("*")
    .single();
  if (error) throw new Error(error.message);
  return shapeAsset(data);
}

/** 更新素材：dataUri 为空串时仅改元信息（不替换图） */
export async function updateDesignAsset(id: number, input: Partial<SaveAssetInput> & { active?: boolean }): Promise<DesignAsset> {
  const db = getSupabase();
  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (input.name != null) patch.name = input.name.slice(0, 60);
  if (input.category != null) patch.category = input.category;
  if (input.note != null) patch.note = input.note.slice(0, 300);
  if (input.sortOrder != null) patch.sort_order = input.sortOrder;
  if (input.active != null) patch.active = input.active;
  if (input.dataUri != null && input.dataUri !== "") {
    patch.mime = input.mime;
    patch.data_uri = input.dataUri;
  }
  const { data, error } = await db.from("design_assets").update(patch).eq("id", id).select("*").single();
  if (error) throw new Error(error.message);
  return shapeAsset(data);
}

export async function deleteDesignAsset(id: number): Promise<void> {
  const db = getSupabase();
  const { error } = await db.from("design_assets").delete().eq("id", id);
  if (error) throw new Error(error.message);
}

/** 素材清单 Markdown（打包导出用：每条含名称/类别/说明/引用方式 + data URI 代码块，自包含可复用） */
export function buildAssetPackSection(assets: DesignAsset[]): string {
  if (assets.length === 0) {
    return "## 素材清单\n\n（素材库暂无启用素材，可在「设计中心 → 素材库」上传。）";
  }
  const lines: string[] = [
    "## 素材清单（打包导出 · 自包含 data URI）",
    "",
    "> 引用方式：解码 data URI 直接保存为对应格式文件；站点内统一走 `/api/design/assets/<id>` 公开只读地址作 `<img src>`。",
    "",
    "| # | 名称 | 类别 | 格式 | 引用地址 | 说明 |",
    "| --- | --- | --- | --- | --- | --- |",
  ];
  assets.forEach((a, i) => {
    lines.push(
      `| ${i + 1} | ${a.name} | ${a.category === "icon" ? "图标" : "设计元素"} | ${a.mime.replace("image/", "")} | \`/api/design/assets/${a.id}\` | ${a.note || "—"} |`,
    );
  });
  lines.push("");
  assets.forEach((a) => {
    lines.push(`### ${a.name}（#${a.id} · ${a.category === "icon" ? "图标" : "设计元素"}）`, "", "```", a.dataUri, "```", "");
  });
  return lines.join("\n");
}

/** 参数表 Markdown（原版=本站映射语义 / 通用版=通用语义槽位） */
export function buildTokensSection(
  t: { bg: string; bgAlt: string; surface: string; border: string; accent: string; success: string; warning: string; danger: string; info: string; muted: string; radius: number; glow: number },
  variant: "original" | "universal",
): string {
  const coin = variant === "original" ? "售价/银币/余额（本站货币）" : "货币/核心金额（接入站自填）";
  const fame = variant === "original" ? "节省/收益/成功（本站增益）" : "正向收益/增益数据（接入站自填）";
  const item = variant === "original" ? "装备/材料/配装对象（本站物品）" : "中性对象/物品数据（接入站自填）";
  const rec = variant === "original" ? "下架/违规/警示（本站警示）" : "警示/进行中/危险动作（接入站自填）";
  return [
    "## 当前主题参数（后台「设计中心」实时值）",
    "",
    "| 参数 | 值 |",
    "| --- | --- |",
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
}
