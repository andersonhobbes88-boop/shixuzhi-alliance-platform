import { currentTiers } from "@/lib/catalog/craft";
import { operate, operations } from "@/lib/data/operations";
import "server-only";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireLogin } from "@/lib/auth/admin";
import { clearRecycleSequence } from "@/lib/ai/recycle-sequence-dedup";
import { clearRecognitionCacheByMember } from "@/lib/ai/recognition-cache";
import { getMaterialMarkupMap, getRecycleRates, getRecycleScope, listMaterialPrices } from "@/lib/data/pricing";
import { buildRecycleSemiMap, recycleUnitPriceOf, type RecycleKind } from "@/lib/calc/recycle";
import { DELIVERY_PLACES, DELIVERY_TIMES, RECYCLE_PAYOUT_METHODS } from "@/lib/calc/recycle-options";
import { EQUIPMENT_LEVELS } from "@/lib/calc/types";
import { getSupabase } from "@/storage/database/supabase-client";
import { pushNewRecycleNotify } from "@/lib/data/notify";

const PAYOUT_METHODS = RECYCLE_PAYOUT_METHODS.map((m) => m.value) as [string, ...string[]];

// 材料回收仅涉及 5 种原材料 × 27 个档位：白名单之外的一律拒绝，
// 防止乱写的材料/档位落库成 0 元或异常行污染订单。
const RECYCLE_MATERIALS = ["木", "铁", "石", "棉", "皮"] as const;
const RECYCLE_TIERS = EQUIPMENT_LEVELS as readonly string[];

// 单行数量硬上限：一次回收最多 3 张截图 × 每张约 25 格 × 每格单组上限 999 ≈ 7.5 万，
// 取 99,999 已远超真实场景。超过说明是手滑输入/恶意输入，直接拒绝，避免天价待审单。
const MAX_LINE_QTY = 99_999;

const createSchema = z.object({
  lines: z
    .array(
      z.object({
        material: z.enum(RECYCLE_MATERIALS),
        tier: z.string().refine((t) => RECYCLE_TIERS.includes(t), { message: "档位不合法" }),
        quantity: z.number().int().positive().max(99_999),
        expectedUnit: z.number().positive().finite().optional(),
        // 品类：raw 原材料 / semi 半成品（提交与计价均按品类分派）
        kind: z.enum(["raw", "semi"]).optional().default("raw"),
      })
    )
    .min(1)
    .max(500),
  payoutMethod: z.enum(PAYOUT_METHODS).optional().default("silver"),
  deliveryPlace: z.string().trim().min(1).max(32),
  deliveryTime: z.string().trim().min(1).max(64),
  note: z.string().trim().max(255).optional().default(""),
});

function genOrderNo(): string {
  const now = new Date();
  const p = (n: number, l = 2) => String(n).padStart(l, "0");
  return `RC${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}${p(Math.floor(Math.random() * 90) + 10)}`;
}

// 登录用户均可提交回收单（不再受回收标签限制）；提交后需管理员审批确认
export async function POST(req: NextRequest) {
  let session;
  try {
    session = await requireLogin();
  } catch {
    return NextResponse.json({ error: "请先登录后再提交回收单" }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "请求体不是合法 JSON" }, { status: 400 });
  }
  const parsed = createSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "参数不合法，请检查材料明细、回收方式与交付信息" }, { status: 400 });
  }
  const { lines, payoutMethod, deliveryPlace, deliveryTime, note } = parsed.data;

  // 收购范围校验：未勾选的品类直接拒单（前端网格按单价表生成，正常不会出现）
  const scope = await getRecycleScope();
  const offKind = lines.find((l) => (l.kind === "semi" && !scope.acceptSemi) || (l.kind === "raw" && !scope.acceptRaw));
  if (offKind) {
    return NextResponse.json(
      {
        error: `${offKind.material}·${offKind.tier} 的${offKind.kind === "semi" ? "半成品" : "原材料"}暂未开放收购，请删除该明细后再提交`,
      },
      { status: 422 }
    );
  }

  // 合并后单行数量二次校验：多行同材料同档位合并累加后也可能超上限（如 500 行各 99,999）
  const MAX_MERGED_QTY = MAX_LINE_QTY;


  if (!DELIVERY_PLACES.includes(deliveryPlace as (typeof DELIVERY_PLACES)[number])) {
    return NextResponse.json({ error: "请选择有效的交付地点" }, { status: 400 });
  }
  if (!DELIVERY_TIMES.includes(deliveryTime as (typeof DELIVERY_TIMES)[number])) {
    return NextResponse.json({ error: "请选择有效的可交付时间段" }, { status: 400 });
  }

  const [mr, markups, rates] = await Promise.all([
    getSupabase().from("material_prices").select("material,tier,price"),
    getMaterialMarkupMap(),
    getRecycleRates(),
  ]);
  if (mr.error) return NextResponse.json({ error: "读取原材料价格失败" }, { status: 500 });
  const rawRows = (mr.data ?? []).map((r) => ({ material: r.material, tier: r.tier, price: Number(r.price) || 0 }));
  const rawMap = new Map<string, number>();
  for (const r of rawRows) rawMap.set(`${r.material}|${r.tier}`, r.price);
  const semiMap = buildRecycleSemiMap(rawRows, markups);
  const calcRates = { raw: rates.rawRate, semi: rates.semiRate };

  // 同一「品类+材料+档位」合并去重（多图识别可能产生重复行）
  const merged = new Map<string, { kind: RecycleKind; material: string; tier: string; quantity: number }>();
  for (const l of lines) {
    const kind: RecycleKind = l.kind === "semi" ? "semi" : "raw";
    const key = `${kind}|${l.material}|${l.tier}`;
    const cur = merged.get(key);
    if (cur) cur.quantity += l.quantity;
    else merged.set(key, { kind, material: l.material, tier: l.tier, quantity: l.quantity });
  }

  // 合并后单行数量二次校验：单次回收同档位最多几十堆（每堆上限 999），
  // 超过说明输入异常（手滑多打零/恶意填数），直接拒绝，避免天价待审单。
  for (const m of merged.values()) {
    if (m.quantity > MAX_MERGED_QTY) {
      return NextResponse.json(
        { error: `${m.material}·${m.tier}（${m.kind === "semi" ? "半成品" : "原材料"}）数量 ${m.quantity} 超出单行上限（${MAX_MERGED_QTY}），请核对后分单提交` },
        { status: 422 }
      );
    }
  }

  const detail = Array.from(merged.values()).map((l) => {
    const unit = markups.__wangdi && !currentTiers.has(l.tier) ? 0 : +recycleUnitPriceOf(l.kind, l.material, l.tier, rawMap, semiMap, calcRates).toFixed(2);
    return {
      kind: l.kind,
      material: l.material,
      tier: l.tier,
      quantity: l.quantity,
      unitPrice: +unit.toFixed(2),
      subtotal: +(unit * l.quantity).toFixed(2),
    };
  });
  const total = detail.reduce((s, d) => s + d.subtotal, 0);

  if(detail.some(x=>!(x.unitPrice>0)))return NextResponse.json({error:"有未核价的材料，请先询价"},{status:422});
    const prices = new Map(detail.map(l => [l.kind+"|"+l.material+"|"+l.tier,l.unitPrice]));
    if (lines.some(l => (operations || l.expectedUnit != null) && l.expectedUnit !== prices.get(l.kind+"|"+l.material+"|"+l.tier))) {
      return NextResponse.json({error:"回收单价有变，请核对更新后的总额再提交",reprice:true},{status:409});
    }
  const header={
      member_id: session.id,
      member_name: session.name,
      order_no: genOrderNo(),
      lines: detail,
      total,
      payout_method: payoutMethod,
      status: "pending",
      balance_applied: false,
      delivery_place: deliveryPlace,
      delivery_time: deliveryTime,
      note,
    };
  const {data:order,error}=operations?
    await operate<{order_no:string}>("recycle",{header,actor:session.id}).then(data=>({data,error:null})).catch(()=>({error:true,data:null})):
    await getSupabase().from("recycle_orders").insert(header)
    .select()
    .single();
  if (error || !order) return NextResponse.json({ error: "创建回收单失败" }, { status: 500 });

  // ntfy 手机推送（发后即忘，失败不影响提交主流程）
  pushNewRecycleNotify({
    orderNo: order.order_no,
    memberName: session.name,
    kindCount: detail.length,
    total,
    payoutMethod,
    deliveryPlace,
  });

  // 本批材料已正式提交：清除该会员的「最近识别序列」与「识别缓存」，
  // 下一批是新的一批——不再与上一批做跨次重叠去重，重传相同截图也会重新识别计价，
  // 避免「提交后 30 分钟内重传同图」被误判为重复而返回空结果（漏算会员材料）。
  clearRecycleSequence(session.id);
  clearRecognitionCacheByMember(session.id);

  return NextResponse.json({ data: order }, { status: 201 });
}

// 会员仅看本人；管理员可看全部（scope=all）
export async function GET(req: NextRequest) {
  let session;
  try {
    session = await requireLogin();
  } catch {
    return NextResponse.json({ error: "请先登录" }, { status: 401 });
  }
  const sp = req.nextUrl.searchParams;
  const scope = sp.get("scope");
  if (scope === "all") {
    if (session.role !== "admin") {
      return NextResponse.json({ error: "无权限查看全量回收单" }, { status: 403 });
    }
    const { getAdminSession } = await import("@/lib/auth/permissions");
    const admin = await getAdminSession();
    const allowed = admin?.isSuperAdmin || admin?.permissions.includes("recycle");
    if (!allowed) return NextResponse.json({ error: "你没有材料回收审批权限" }, { status: 403 });
  }
  const status = sp.get("status");
  let query = getSupabase().from("recycle_orders").select("*").order("created_at", { ascending: false }).limit(300);
  if (session.role !== "admin") query = query.eq("member_id", session.id);
  if (status) query = query.eq("status", status);
  const { data, error } = await query;
  if (error) return NextResponse.json({ error: "读取回收单失败" }, { status: 500 });
  return NextResponse.json({ data, operations });
}
