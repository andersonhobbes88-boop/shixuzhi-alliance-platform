import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSession, verifyPassword } from "@/lib/auth/admin";
import { getSupabase } from "@/storage/database/supabase-client";
import { transferBalance, TransferError } from "@/lib/data/shop";
import { checkRateLimit, getClientIp } from "@/lib/auth/rate-limit";
import { rejectCrossOriginRequest } from "@/lib/auth/request-security";

export const dynamic = "force-dynamic";

const schema = z.object({
  toPromoCode: z.string().trim().min(4, "请输入收款方的推广码").max(32),
  amount: z.number().int().positive().max(1_000_000_000),
  /** 登录密码二次验证 */
  password: z.string().min(1, "请输入登录密码完成二次验证").max(128),
});

/** POST /api/account/transfer - 会员间储值转账（推广码凭证 + 3% 手续费 + 密码二次验证） */
export async function POST(request: NextRequest) {
  const originError = rejectCrossOriginRequest(request);
  if (originError) return originError;
  const rate = checkRateLimit(`account-transfer:${getClientIp(request)}`, { windowMs: 60_000, max: 5, blockMs: 60_000 });
  if (!rate.allowed) {
    return NextResponse.json(
      { error: "转账操作过于频繁，请稍后再试" },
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
    const { toPromoCode, amount, password } = parsed.data;

    // 密码二次验证（防会话被盗后资金转移）
    const db = getSupabase();
    const { data: row, error: pwdErr } = await db
      .from("members")
      .select("password_hash")
      .eq("id", session.id)
      .maybeSingle();
    if (pwdErr) return NextResponse.json({ error: "校验身份失败，请重试" }, { status: 500 });
    if (!row || !verifyPassword(password, String(row.password_hash ?? ""))) {
      return NextResponse.json({ error: "登录密码不正确，转账未执行" }, { status: 401 });
    }

    const result = await transferBalance({
      fromId: session.id,
      fromName: session.name,
      toPromoCode,
      amount,
    });

    return NextResponse.json({
      data: {
        ...result,
        message: `转账成功：${result.toName} 已到账 ${result.received} 银币（手续费 ${result.fee}）`,
      },
    });
  } catch (err) {
    if (err instanceof TransferError) {
      return NextResponse.json({ error: err.message }, { status: 400 });
    }
    console.error("[account/transfer] failed:", err);
    return NextResponse.json({ error: "转账失败，请稍后重试" }, { status: 500 });
  }
}
