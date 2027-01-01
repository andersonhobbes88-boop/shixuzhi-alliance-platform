import {processingAccess} from "@/lib/house/access";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { AdminAuthError } from "@/lib/auth/admin";
import { listMaterialPrices, getMaterialMarkupMap } from "@/lib/data/pricing";
import { computeProcessingPlan, type ProcessingInputItem } from "@/lib/calc/processing";
import { isMaterialName } from "@/lib/calc/semi-finished";
import { MATERIAL_TIERS } from "@/lib/calc/types";
import { rejectCrossOriginRequest } from "@/lib/auth/request-security";
import { checkRateLimit, getClientIp } from "@/lib/auth/rate-limit";

export const dynamic = "force-dynamic";

/** 后台「库存管理-加工筹备」：按输入原料数量 + 后台市价/加成系数，计算需备半成品与预计产出 */

const itemSchema = z.object({
  material: z.string().refine((v) => isMaterialName(v), "材料不合法"),
  tier: z.string().refine((v) => (MATERIAL_TIERS as readonly string[]).includes(v), "档位不合法"),
  quantity: z.number().int().min(0).max(99_999_999),
});

const bodySchema = z.object({
  items: z.array(itemSchema).max(200),
});

export async function POST(req: NextRequest) {
  const originError = rejectCrossOriginRequest(req);
  if (originError) return originError;
  const rate = checkRateLimit(`processing-plan:${getClientIp(req)}`, { windowMs: 10 * 60_000, max: 60, blockMs: 10 * 60_000 });
  if (!rate.allowed) return NextResponse.json({ error: "加工筹备计算过于频繁，请稍后再试" }, { status: 429, headers: { "Retry-After": String(rate.retryAfterSec) } });
  try {
    if(!(await processingAccess()))return NextResponse.json({error:"请联系游戏网站管理员开通"},{status:403});
    const parsed = bodySchema.safeParse(await req.json());
    if (!parsed.success) return NextResponse.json({ error: "参数不合法" }, { status: 400 });

    const [prices, markups] = await Promise.all([listMaterialPrices(), getMaterialMarkupMap()]);
    const rawPrices: Record<string, number> = {};
    for (const p of prices) rawPrices[`${p.material}:${p.tier}`] = Number(p.price) || 0;

    const items: ProcessingInputItem[] = parsed.data.items.map((it) => ({
      material: it.material as ProcessingInputItem["material"],
      tier: it.tier as ProcessingInputItem["tier"],
      quantity: it.quantity,
    }));
    const plan = computeProcessingPlan(items, rawPrices, markups);
    return NextResponse.json({ data: plan });
  } catch (err) {
    if (err instanceof AdminAuthError) {
      return NextResponse.json({ error: "未登录或无权限" }, { status: 401 });
    }
    console.error("[admin/processing-plan POST]", err);
    return NextResponse.json({ error: err instanceof Error ? err.message : "计算失败" }, { status: 500 });
  }
}
