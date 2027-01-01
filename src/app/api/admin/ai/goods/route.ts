import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import sharp from "sharp";
import { requirePermission } from "@/lib/auth/permissions";
import { recognizeItemList, cropEntryIcons } from "@/lib/ai/item-crop";
import { listGoods } from "@/lib/data/goods-admin";
import { fixOcr, parseName } from "@/lib/parse/goods-name";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const schema = z
  .object({
    images: z.array(z.string()).min(1, "请上传截图").max(3, "一次最多 3 张截图"),
    text: z.string().trim().max(2000).optional(),
    /** 预选分类：识别结果统一挂到该分类下（前端下拉选择） */
    cat1: z.string().trim().max(20).default(""),
    cat2: z.string().trim().max(20).default(""),
  })
  .refine((d) => d.images.every((u) => /^data:image\/(png|jpe?g|webp|gif);base64,/i.test(u)), {
    message: "图片格式仅支持 png/jpg/webp/gif",
  });

/** 识别前压缩：长边 ≤2048 的 JPEG（LLM 视觉识别足够清晰；超大原图在打包环境下会触发 SDK 流式栈溢出） */
async function compressForVision(uri: string): Promise<string> {
  try {
    const b64 = uri.slice(uri.indexOf(",") + 1);
    const buf = Buffer.from(b64, "base64");
    const meta = await sharp(buf).metadata();
    const long = Math.max(meta.width ?? 0, meta.height ?? 0);
    if (long <= 2048 && /^data:image\/jpe?g;/i.test(uri)) return uri;
    const out = await sharp(buf)
      .resize(2048, 2048, { fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 88 })
      .toBuffer();
    return `data:image/jpeg;base64,${out.toString("base64")}`;
  } catch {
    return uri;
  }
}

export interface GoodsAiRow {
  ocrName: string;
  fixed: string;
  raw: string;
  pureName: string;
  level: number | null;
  quality: string;
  variant: string;
  cat1: string;
  cat2: string;
  iconUri: string;
  cropped: boolean;
  confidence: "high" | "low";
  note: string;
  matchedId: number | null;
  matchedRaw: string | null;
  matchNote: string;
}

const EXTRA_GUIDE = `本次识别目标为「品货库」（游戏交易货品：坐骑/宠物/地图/宝箱/采集工具/食物/材料包/杂物/补给品等）。品货命名规则：
- 可能带前缀「异色-」（变异款，如 异色-8级巨齿野猪），后接可选品质（稀有/罕见/史诗/普通）、等级「N级」与名称；
- 常见条目如：7级吞天狼王、异色-4级冰原熊、4级金洞地图、6级远征宝箱、烤鱼、剥皮刀；
- OCR 的 name 逐字照抄原文，保留「异色-」连字符写法，不要自行补前缀。`;

/** 物品库截图识别录入：列表截图 → OCR 名称 + LLM grounding 裁切图标 → 品货口径解析 → 匹配库内条目 */
export async function POST(request: NextRequest) {
  try {
    await requirePermission("equipment");
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message || "无权限" }, { status: 403 });
  }
  try {
    const parsed = schema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues?.[0]?.message || "参数不合法" }, { status: 400 });
    }
    const { images, text, cat1, cat2 } = parsed.data;

    const visionImages = await Promise.all(images.map((uri) => compressForVision(uri)));
    const { entries } = await recognizeItemList(request, visionImages, { extraGuide: EXTRA_GUIDE, userText: text || undefined });
    if (!entries.length) {
      return NextResponse.json({ error: "未能从截图中识别到物品条目，请换一张更清晰的截图" }, { status: 422 });
    }
    const icons = await cropEntryIcons(visionImages, entries);

    const goods = await listGoods(false);
    const matchOne = (ocrName: string): { id: number | null; raw: string | null; note: string } => {
      const fixed = fixOcr(ocrName);
      if (!fixed) return { id: null, raw: null, note: "未识别到名称" };
      // 1) 完整名称精确（含连字符）
      const exact = goods.find((g) => g.raw === fixed);
      if (exact) return { id: exact.id, raw: exact.raw, note: "完整名称精确匹配" };
      // 2) 宽松（去连字符/空格）
      const norm = fixed.replace(/[-\s]/g, "");
      const loose = goods.find((g) => g.raw.replace(/[-\s]/g, "") === norm);
      if (loose) return { id: loose.id, raw: loose.raw, note: "容错匹配（连字符/空格）" };
      // 3) 解析后按 纯名称+等级 匹配
      const p = parseName(fixed);
      const byParse = goods.find((g) => g.name === p.name && (p.level == null || g.level === p.level));
      if (byParse) return { id: byParse.id, raw: byParse.raw, note: "按纯名称+等级匹配" };
      return { id: null, raw: null, note: "库内无匹配（将作为新增）" };
    };

    const rows: GoodsAiRow[] = entries.map((e, i) => {
      const fixed = fixOcr(e.name);
      const p = parseName(fixed);
      const match = matchOne(fixed);
      return {
        ocrName: e.name,
        fixed,
        raw: fixed || e.name,
        pureName: p.name,
        level: p.level,
        quality: p.quality || (p.variant === "异色" ? "异色" : ""),
        variant: p.variant,
        cat1,
        cat2,
        iconUri: icons[i]?.iconUri ?? "",
        cropped: icons[i]?.cropped ?? false,
        confidence: e.confidence,
        note: e.note,
        matchedId: match.id,
        matchedRaw: match.raw,
        matchNote: match.note,
      };
    });

    return NextResponse.json({ data: rows });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "识别失败" }, { status: 500 });
  }
}
