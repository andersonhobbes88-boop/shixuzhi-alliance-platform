import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth/admin";
import { getSupabase } from "@/storage/database/supabase-client";
import { checkRateLimit, getClientIp } from "@/lib/auth/rate-limit";
import { rejectCrossOriginRequest } from "@/lib/auth/request-security";

export const dynamic = "force-dynamic";

const schema = z.object({
  toPromoCode: z.string().trim().min(4, "请输入收款方的推广码").max(32),
});

/**
 * POST /api/account/transfer/resolve
 * 由收款方推广码查询接收人「会员名」（仅返回会员名，不返回等级/余额等任何其他信息），
 * 用于转账前的二次确认。凭证未匹配到会员时返回 404「收款凭证错误」。
 */
export async function POST(request: NextRequest) {
  const originError = rejectCrossOriginRequest(request);
  if (originError) return originError;
  const rate = checkRateLimit(`account-transfer-resolve:${getClientIp(request)}`, { windowMs: 60_000, max: 30, blockMs: 60_000 });
  if (!rate.allowed) {
    return NextResponse.json(
      { error: "查询操作过于频繁，请稍后再试" },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSec) } },
    );
  }
  try {
    const session = await getSession();
    if (!session) return NextResponse.json({ error: "请先登录后再使用转账功能" }, { status: 401 });

    const body = (await request.json()) as unknown;
    const parsed = schema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "参数不合法", detail: parsed.error.flatten() }, { status: 400 });
    }
    const code = parsed.data.toPromoCode.trim().toUpperCase();

    const db = getSupabase();
    const { data: row, error: qErr } = await db
      .from("members")
      .select("id, name")
      .eq("promo_code", code)
      .maybeSingle();
    if (qErr) {
      return NextResponse.json({ error: "查询接收方失败，请重试" }, { status: 500 });
    }
    if (!row) {
      return NextResponse.json({ error: "收款凭证错误：未找到该推广码对应的会员" }, { status: 404 });
    }
    if (Number(row.id) === session.id) {
      return NextResponse.json({ error: "不能转账给自己" }, { status: 400 });
    }

    return NextResponse.json({ data: { name: String(row.name ?? "会员") } });
  } catch (err) {
    console.error("[account/transfer/resolve] failed:", err);
    return NextResponse.json({ error: "转账失败，请稍后重试" }, { status: 500 });
  }
}
