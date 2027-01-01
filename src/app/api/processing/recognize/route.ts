import {processingAccess} from "@/lib/house/access";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { Config, HeaderUtils, LLMClient } from "coze-coding-dev-sdk";
import { AdminAuthError } from "@/lib/auth/admin";
import { buildRecyclePrompt, MODEL_MAX_STACK_QTY, readMaterialFrame, recognizeImageText } from "@/lib/ai/recycle-vision";
import { rejectCrossOriginRequest } from "@/lib/auth/request-security";
import { checkRateLimit, getClientIp } from "@/lib/auth/rate-limit";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * 后台「库存管理-材料仓库」AI 识别：上传背包截图，识别 半成品/原材料 材料与档位数量。
 * 识别规则与前台「材料回收」完全同源（buildRecyclePrompt + readMaterialFrame + recognizeImageText，
 * 规则唯一来源在 lib/ai/recycle-vision.ts），仅管理员可用；
 * 不做回收序列去重（库存是快照记录，重复截图由管理员自行确认）。
 */

const MAX_IMAGES = 3;
const MAX_B64 = 20_000_000;

const schema = z.object({
  image: z.string().regex(/^data:image\/(png|jpe?g|webp|gif);base64,/i, "仅支持 png/jpg/webp/gif 图片").optional(),
  images: z.array(z.string().regex(/^data:image\/(png|jpe?g|webp|gif);base64,/i, "仅支持 png/jpg/webp/gif 图片")).max(MAX_IMAGES).optional(),
  // 识别品类范围（可选，默认原材料+半成品双开）；「加工筹备」调用传 { raw: true, semi: false } 只收原材料
  scope: z.object({ raw: z.boolean(), semi: z.boolean() }).optional(),
});

export interface InventoryRecognizedItem {
  kind: "raw" | "semi";
  material: string;
  tier: string | null;
  quantity: number;
}

export async function POST(req: NextRequest) {
  const originError = rejectCrossOriginRequest(req);
  if (originError) return originError;
  const rate = checkRateLimit(`processing-recognize:${getClientIp(req)}`, { windowMs: 10 * 60_000, max: 10, blockMs: 10 * 60_000 });
  if (!rate.allowed) return NextResponse.json({ error: "识别请求过于频繁，请稍后再试" }, { status: 429, headers: { "Retry-After": String(rate.retryAfterSec) } });
  if(req.headers.get("x-recognition-consent")!=="once")return NextResponse.json({error:"请先确认本次识别授权"},{status:403})
  try {
    if(!(await processingAccess()))return NextResponse.json({error:"请联系游戏网站管理员开通"},{status:403});
    const parsed = schema.safeParse(await req.json());
    if (!parsed.success) return NextResponse.json({ error: "参数不合法" }, { status: 400 });

    const images = parsed.data.images?.length ? parsed.data.images : parsed.data.image ? [parsed.data.image] : [];
    if (images.length === 0) return NextResponse.json({ error: "请至少上传一张截图" }, { status: 400 });
    if (images.length > MAX_IMAGES) {
      return NextResponse.json({ error: `一次最多上传 ${MAX_IMAGES} 张截图` }, { status: 400 });
    }
    for (const img of images) {
      if ((img.split(",")[1] ?? "").length > MAX_B64) {
        return NextResponse.json({ error: "单张截图过大，请压缩后再上传" }, { status: 413 });
      }
    }

    // 识别品类范围：默认双开（原材料+半成品）；加工筹备传 { raw: true, semi: false } 只收原材料
    const scope = {
      raw: parsed.data.scope?.raw !== false,
      semi: parsed.data.scope?.semi !== false,
    };
    if (!scope.raw && !scope.semi) {
      return NextResponse.json({ error: "识别品类范围不能为空" }, { status: 400 });
    }
    const prompt = buildRecyclePrompt(scope);

    const config = new Config({ timeout: 45000 });
    const forwardHeaders = HeaderUtils.extractForwardHeaders(req.headers);
    const client = new LLMClient(config, forwardHeaders);

    const all: InventoryRecognizedItem[] = [];
    let anomalies = 0;
    const review: string[] = [];
    const seen = new Set<string>();
    for (const [i, img] of images.entries()) {
      const key = img.slice(img.indexOf(",") + 1);
      if (seen.has(key)) { review.push("图" + (i + 1) + " 重复，未累加"); continue; }
      seen.add(key);
      // 共享识别执行层：LLM 流式调用（失败返回空串，跳过该图继续）+ 共享解析规则
      const text = await recognizeImageText(client, img, prompt);
      const frame = readMaterialFrame(text, scope);
      if (!frame.items.length && !frame.review.length) review.push("图" + (i + 1) + " 未读到材料");
      review.push(...frame.review.map(msg => "图" + (i + 1) + " " + msg));
      for (const it of frame.items) {
        const kind = it.rawKind;
        if (it.quantity > MODEL_MAX_STACK_QTY) {
          anomalies++;
          continue;
        }
        all.push({ kind, material: it.material, tier: it.tier, quantity: it.quantity });
      }
    }

    // 服务端按 品类+材料+档位 聚合
    const map = new Map<string, InventoryRecognizedItem>();
    for (const it of all) {
      if (!it.tier) continue; // 无档位的丢弃（前端提示手动补选）
      const key = `${it.kind}|${it.material}|${it.tier}`;
      const exist = map.get(key);
      if (exist) exist.quantity += it.quantity;
      else map.set(key, { ...it });
    }
    return NextResponse.json({
      data: {
        usedAi: true,
        items: Array.from(map.values()),
        noTierCount: all.filter((it) => !it.tier).length,
        anomalies,
        review,
        totalImages: images.length,
      },
    });
  } catch (err) {
    if (err instanceof AdminAuthError) {
      return NextResponse.json({ error: "未登录或无权限" }, { status: 401 });
    }
    console.error("[admin/inventory/recognize POST]", err);
    return NextResponse.json({ error: err instanceof Error ? err.message : "识别失败" }, { status: 500 });
  }
}
