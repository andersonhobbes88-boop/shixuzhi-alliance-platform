import "server-only";
import { createHash } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { Config, HeaderUtils, LLMClient } from "coze-coding-dev-sdk";
import { requireLogin, AdminAuthError } from "@/lib/auth/admin";
import { canSeeMarketCost } from "@/lib/auth/cost-visibility";
import { evaluateMarketAccess } from "@/lib/data/market";
import { getLevel } from "@/lib/data/shop";
import { listEquipment, listMaterialPrices, listArtifactPrices, getMarkupSettings, getMaterialMarkupMap } from "@/lib/data/pricing";
import { buildMarketPrompt, parseMarketFrame, mergeMarketFrames, type ParsedMarketItem, recognizeMarketText } from "@/lib/ai/market-vision";
import { sliceTallImage } from "@/lib/ai/image-slice";
import { analyzeMarketItems, summarizeMarketItems } from "@/lib/calc/market";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

const MAX_IMAGES = 10;
const MAX_B64 = 20_000_000;

const schema = z.object({
  images: z
    .array(z.string().regex(/^data:image\/(png|jpe?g|webp|gif);base64,/i, "仅支持 png/jpg/webp/gif 图片"))
    .min(1)
    .max(MAX_IMAGES)
    .optional(),
  image: z.string().regex(/^data:image\/(png|jpe?g|webp|gif);base64,/i).optional(),
});

/** 黑市计算：军需行截图识别 → 装备匹配 → 档位成本 → 利润率（登录 + 黑市权限门禁） */
export async function POST(req: NextRequest) {
  if(req.headers.get("x-recognition-consent")!=="once")return NextResponse.json({error:"请先确认本次识别授权"},{status:403})
  try {
    const session = await requireLogin();
    const access = await evaluateMarketAccess({ id: session.id, role: session.role, levelId: session.levelId ?? null });
    if (!access.allowed) {
      return NextResponse.json({ error: access.reasonText, access: { allowed: false, reason: access.reason } }, { status: 403 });
    }

    const parsed = schema.safeParse(await req.json());
    if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "参数不合法" }, { status: 400 });
    const images = parsed.data.images?.length ? parsed.data.images : parsed.data.image ? [parsed.data.image] : [];
    if (images.length === 0) return NextResponse.json({ error: "请至少上传一张截图" }, { status: 400 });
    for (const img of images) {
      if ((img.split(",")[1] ?? "").length > MAX_B64) {
        return NextResponse.json({ error: "单张截图过大，请压缩后再上传" }, { status: 413 });
      }
    }

    // 识别（流式 → 全文 → JSON 解析）。多张并发（10 张上限，串行会超时）；
    // 长截图先切片（高图整张发给 LLM 会被压缩到附魔角标不可辨 → 整批识别成 X.0），每段独立识别后合并
    const config = new Config({ timeout: 60_000 });
    const client = new LLMClient(config, HeaderUtils.extractForwardHeaders(req.headers));
    const prompt = buildMarketPrompt();
    const review: string[] = [];
    const seen = new Set<string>();
    const frames: { index: number; rows: ParsedMarketItem[] }[] = [];
    const pending: Promise<{ index: number; items: ParsedMarketItem[]; review: string[] }>[] = [];
    // 解码分组执行，限制长图的瞬时占用，原图顺序及缩略图来源不变。
    for (let start = 0; start < images.length; start += 3) {
      const group = await Promise.all(images.slice(start, start + 3).map(async (img, offset) => {
        const index = start + offset;
        const hash = createHash("sha256").update(img.slice(img.indexOf(",") + 1)).digest("hex");
        if (seen.has(hash)) return { index, parts: [], duplicate: true };
        seen.add(hash);
        return { index, parts: await sliceTallImage(img), duplicate: false };
      }));
      // 先启动本组模型请求，再解码下一组。保持原有多图并发。
      for (const { index, parts, duplicate } of group) {
        pending.push(Promise.all(parts.map(part => recognizeMarketText(client, part, prompt))).then(texts => ({
          index, ...(duplicate ? { items: [], review: ["重复截图，未重复计数"] } : parseMarketFrame(texts)),
        })));
      }
    }
    for (const frame of await Promise.all(pending)) {
      frames.push({ index: frame.index, rows: frame.items });
      review.push(...frame.review.map(v => "图" + (frame.index + 1) + " " + v));
    }
    const merged = mergeMarketFrames(frames);
    if (!merged.length) {
      return NextResponse.json({ error: review.slice(0, 3).join("，") || "未读到有效求购行，请核对军需行截图" }, { status: 422 });
    }
    if (merged.length > 300) review.push("本次仅展示前 300 项，请分批上传");
    const raws = merged.slice(0, 300);

    const [equipment, materialPrices, artifactPrices, markups, materialMarkups] = await Promise.all([
      listEquipment(),
      listMaterialPrices(),
      listArtifactPrices(),
      getMarkupSettings(),
      getMaterialMarkupMap(),
    ]);

    // 价格口径（2026-10-07）：管理员/核心管理员/制造类等级看制造成本；其余会员按其等级加成算会员价
    // （倒卖差价口径）。无权限者的响应中不含制造成本数字，服务端算好装备价格再下发。
    const level = session.levelId != null ? await getLevel(session.levelId).catch(() => null) : null;
    const priceBasis = canSeeMarketCost(session.role, level?.name ?? null) ? "mfg" : "member";

    const items = analyzeMarketItems(raws, {
      equipment,
      materialPrices,
      artifactPrices,
      markups,
      materialMarkups,
      priceBasis,
      memberMarkup: level?.markup ?? 0,
    });
    return NextResponse.json({ data: { items, summary: summarizeMarketItems(items), priceBasis, review } });
  } catch (err) {
    if (err instanceof AdminAuthError) {
      return NextResponse.json({ error: "请先登录" }, { status: 401 });
    }
    console.error("[market/analyze POST]", err);
    return NextResponse.json({ error: err instanceof Error ? err.message : "识别失败" }, { status: 500 });
  }
}
