import "server-only";
import sharp from "sharp";
import type { NextRequest } from "next/server";
import { runVisionJson, extractJson, type ContentPart } from "@/lib/ai/vision";
import { MATERIAL_TIERS } from "@/lib/calc/types";

/** 游戏物品列表截图通用识别：每行条目 = 左侧物品图标（红框区域）+ 右侧物品名称（蓝框文字）。
 * 视觉模型 OCR 名称并定位图标外接框，服务端裁出 1:1 图标图块，供装备库/材料库及后续物品库的
 * AI 智能填充/识别补全复用。 */

export interface ParsedBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function parseBox(raw: unknown, imgW: number, imgH: number): ParsedBox | null {
  if (!raw || typeof raw !== "object") return null;
  const b = raw as Record<string, unknown>;
  const nums = [b.x, b.y, b.w ?? b.width, b.h ?? b.height].map((v) => Number(v));
  if (nums.some((n) => !Number.isFinite(n))) return null;
  const [x, y, w, h] = nums;
  if (w <= 2 || h <= 2) return null;
  return {
    x: Math.max(0, Math.min(x, imgW - 2)),
    y: Math.max(0, Math.min(y, imgH - 2)),
    w: Math.min(w, imgW),
    h: Math.min(h, imgH),
  };
}

/** 将矩形外扩为居中正方形（外扩 pad 像素），clamp 到图片边界 */
export function squarify(box: ParsedBox, imgW: number, imgH: number, pad = 6): { left: number; top: number; width: number; height: number } {
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  let side = Math.max(box.w, box.h) + pad * 2;
  side = Math.max(8, Math.min(side, imgW, imgH));
  let left = Math.round(cx - side / 2);
  let top = Math.round(cy - side / 2);
  left = Math.max(0, Math.min(left, imgW - side));
  top = Math.max(0, Math.min(top, imgH - side));
  return { left, top, width: Math.round(side), height: Math.round(side) };
}

/** 图标框失衡收缩：AI 偶尔会把「图标+部分名称」框进来（w≫h）或纵向框长（h≫w）。
 * 物品图标本身接近正方形且位于行的左侧/列的顶部，此时以短边为准、靠左/靠上收缩为正方形。 */
function tightenIconBox(box: ParsedBox): ParsedBox {
  if (box.w / box.h > 1.35) return { x: box.x, y: box.y, w: box.h, h: box.h };
  if (box.h / box.w > 1.35) return { x: box.x, y: box.y, w: box.w, h: box.w };
  return box;
}

/** 从 data URI 裁出正方形图块（1:1），返回 200×200 PNG data URI；失败返回 null */
export async function cropSquare(imageDataUri: string, box: ParsedBox, size = 200): Promise<string | null> {
  try {
    const b64 = imageDataUri.slice(imageDataUri.indexOf(",") + 1);
    const buf = Buffer.from(b64, "base64");
    const meta = await sharp(buf).metadata();
    const imgW = meta.width ?? 0;
    const imgH = meta.height ?? 0;
    if (!imgW || !imgH) return null;
    const region = squarify(tightenIconBox(box), imgW, imgH);
    const cropped = await sharp(buf)
      .extract(region)
      .resize({ width: size, height: size, fit: "cover" })
      .png()
      .toBuffer();
    return `data:image/png;base64,${cropped.toString("base64")}`;
  } catch {
    return null;
  }
}

export async function imageSize(imageDataUri: string): Promise<{ width: number; height: number } | null> {
  try {
    const b64 = imageDataUri.slice(imageDataUri.indexOf(",") + 1);
    const meta = await sharp(Buffer.from(b64, "base64")).metadata();
    return meta.width && meta.height ? { width: meta.width, height: meta.height } : null;
  } catch {
    return null;
  }
}

export interface ItemListEntry {
  imageIndex: number;
  name: string;
  box: ParsedBox | null;
  confidence: "high" | "low";
  note: string;
  /** 模型按各库 extraGuide 输出的附加字段（如材料库的 material/tier/kind 建议），原样透传 */
  extra: Record<string, unknown>;
}

/** 视觉调用：识别「图标+名称」列表截图。返回每个条目的 OCR 名称与图标框（未裁切）。
 * extraGuide：各库自己的归位说明（追加到 system prompt）。 */
export async function recognizeItemList(
  request: NextRequest,
  images: string[],
  opts: { extraGuide?: string; userText?: string; timeout?: number } = {},
): Promise<{ entries: ItemListEntry[] }> {
  const sizes = await Promise.all(images.map((uri) => imageSize(uri)));
  const sizeTexts = sizes.map((s) => (s ? `${s.width}×${s.height}` : "未知"));

  const prompt = `你是游戏物品图库整理助手。输入是 1 张或多张游戏内截图，通常是「物品列表」：每一行条目由左侧的物品图标（方形小图，可能有品质边框/底色）和右侧的物品名称文字组成。请对截图中每个物品条目输出：
1. name：OCR 读出右侧的物品名称文字（如 铁锭、稀有锡锭、远征甲；单个物品特写图若无名称文字则留空字符串）。
2. box：左侧物品图标的外接矩形（像素坐标 x,y 为左上角，w,h 为宽高；允许比图标外扩 2~6 像素以保完整；单个物品特写图没有独立小图标时，box 给整张图 0,0,宽,高）。box 必须只框住左侧方形图标本身，严禁把右侧名称文字或整行条目框进来；图标宽高应接近正方形，边长通常约为所在行高的三分之二。
3. confidence：名称与图标框都明确为 high，任一不确定为 low。
游戏物品命名规则：物品名称可带附魔等级前缀——普通=x.0（无前缀、无额外信息）、稀有=x.1、罕见=x.2、史诗=x.3、传说=x.4（x 为大等级），如「史诗锡锭」=锡锭的 x.3 档。OCR 出的 name 保留原文（含前缀）。
${images.length ? `共有 ${images.length} 张截图（按输入顺序从 0 开始），每张原始像素尺寸依次为：${sizeTexts.map((s, i) => `第 ${i} 张 ${s}`).join("、")}。请以该坐标系给出 box。` : ""}
${opts.extraGuide ? `\n${opts.extraGuide}` : ""}
只输出 JSON 对象，不要任何多余文字：
{"items":[{"imageIndex":0,"name":"铁锭","box":{"x":120,"y":80,"w":64,"h":64},"confidence":"high","note":"简短说明"}]}
规则：每个条目一个对象；一张图多个条目就输出多个；总数不超过 80。`;

  const userContent: ContentPart[] = [];
  if (opts.userText) userContent.push({ type: "text", text: opts.userText });
  images.forEach((url, i) =>
    userContent.push(
      { type: "text", text: `第 ${i} 张（原始尺寸 ${sizeTexts[i]}）：` },
      { type: "image_url", image_url: { url, detail: "high" } },
    ),
  );

  const raw = await runVisionJson(
    request,
    [
      { role: "system", content: prompt },
      { role: "user", content: userContent },
    ],
    { temperature: 0.1, timeout: opts.timeout ?? 240000 },
  );

  const json = extractJson(raw);
  const list = Array.isArray(json)
    ? json
    : Array.isArray((json as { items?: unknown[] } | null)?.items)
      ? (json as { items: unknown[] }).items
      : [];

  const entries: ItemListEntry[] = [];
  for (const r of list) {
    const row = r && typeof r === "object" ? (r as Record<string, unknown>) : {};
    const idx = Number(row.imageIndex ?? row.index);
    if (!Number.isInteger(idx) || idx < 0 || idx >= images.length) continue;
    const size = sizes[idx];
    const known = new Set(["imageIndex", "index", "name", "box", "confidence", "note"]);
    const extra: Record<string, unknown> = {};
    Object.entries(row).forEach(([k, v]) => {
      if (!known.has(k)) extra[k] = v;
    });
    entries.push({
      imageIndex: idx,
      name: String(row.name ?? "").trim().slice(0, 60),
      box: parseBox(row.box, size?.width ?? 0, size?.height ?? 0),
      confidence: row.confidence === "high" ? "high" : "low",
      note: typeof row.note === "string" ? row.note.slice(0, 120) : "",
      extra,
    });
  }
  return { entries };
}

/** 对条目批量裁切图标：box 有效则裁 1:1 图块，失败/无框回退整图；无效来源图（如纯文字条目）返回空串。 */
export async function cropEntryIcons(
  images: string[],
  entries: ItemListEntry[],
): Promise<{ iconUri: string; cropped: boolean }[]> {
  return Promise.all(
    entries.map(async (e) => {
      if (e.imageIndex < 0 || e.imageIndex >= images.length) return { iconUri: "", cropped: false };
      if (e.box) {
        const uri = await cropSquare(images[e.imageIndex], e.box);
        if (uri) return { iconUri: uri, cropped: true };
      }
      return { iconUri: images[e.imageIndex], cropped: false };
    }),
  );
}

export const MATERIAL_TIER_LIST = (MATERIAL_TIERS as readonly string[]).join("、");

/** 游戏物品命名规则（附魔等级前缀 ↔ 档位小档）：
 * 普通=x.0（名称不带任何前缀）、稀有=x.1、罕见=x.2、史诗=x.3、传说=x.4（x 为大等级）。
 * 例：「史诗锡锭」= 锡锭的 x.3 档；「锡锭」= 锡锭的 x.0 档。 */
export const ENCHANT_PREFIX_MINOR: Record<string, string> = {
  传说: "4",
  史诗: "3",
  罕见: "2",
  稀有: "1",
};

/** 剥离附魔前缀：返回基础物品名与小档位（无前缀=null，代表普通 x.0） */
export function splitEnchantPrefix(name: string): { base: string; minor: string | null } {
  for (const [prefix, minor] of Object.entries(ENCHANT_PREFIX_MINOR)) {
    if (name.startsWith(prefix)) return { base: name.slice(prefix.length), minor };
  }
  return { base: name, minor: null };
}
