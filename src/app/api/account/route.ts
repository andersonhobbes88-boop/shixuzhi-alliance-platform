import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getSupabase } from "@/storage/database/supabase-client";
import {
  getMemberById,
  getRawMember,
  listTransactions,
  updateMemberProfile,
  changeMemberPassword,
  findMemberFieldConflict,
  ensurePromoCode,
} from "@/lib/data/shop";
import { getMemberOverview } from "@/lib/data/stats";
import { listLevels } from "@/lib/data/shop";
import { getSession, verifyPassword } from "@/lib/auth/admin";
import { getMemberSignatures } from "@/lib/data/agreements";
import { checkRateLimit, getClientIp } from "@/lib/auth/rate-limit";
import { rejectCrossOriginRequest } from "@/lib/auth/request-security";

export const dynamic = "force-dynamic";

/** 匿名计数：邀请我的人数（不取名单，前端只显示「已邀请 N 人」） */
async function countInvited(memberId: number): Promise<number> {
  const client = getSupabase();
  const { count, error } = await client
    .from("members")
    .select("id", { count: "exact", head: true })
    .eq("invited_by", memberId);
  if (error) return 0;
  return count ?? 0;
}

/** 累计推广奖励（member_transactions type='promo' 净额：发放为正、取消扣回为负） */
async function getPromoRewardTotal(memberId: number): Promise<number> {
  const client = getSupabase();
  const { data, error } = await client
    .from("member_transactions")
    .select("amount")
    .eq("member_id", memberId)
    .eq("type", "promo");
  if (error) return 0;
  return (data ?? []).reduce((s, r) => s + Number(r.amount ?? 0), 0);
}

// 当前登录人个人信息（不返回密码哈希/权限信息），?view=transactions 返回本人流水
export async function GET(request: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "未登录" }, { status: 401 });
  try {
    const view = await getMemberById(session.id);
    if (!view) return NextResponse.json({ error: "账号不存在" }, { status: 404 });
    const base = {
      id: view.id,
      name: view.name,
      loginName: view.login_name,
      levelName: view.levelName,
      levelSortOrder: view.levelSortOrder,
      levelIconUrl: view.levelIconUrl,
      markup: view.markup,
      balance: view.balance,
      creditLimit: view.creditLimit,
      canRecycle: view.canRecycle,
      mustChangePassword: view.must_change_password,
    };
    if (request.nextUrl.searchParams.get("view") === "transactions") {
      const transactions = await listTransactions(session.id, 100);
      return NextResponse.json({ data: { ...base, transactions } });
    }

    // 本人协议签署记录（电子签章原文，只读、不可修改/撤销）
    if (request.nextUrl.searchParams.get("view") === "agreements") {
      const signatures = await getMemberSignatures(session.id);
      return NextResponse.json({ data: { ...base, signatures } });
    }
    const overview = await getMemberOverview(session.id);
    const levels = await listLevels(true);
    // 晋升方案仅展示「纳入晋升体系」的档位（核心管理员 in_promotion=false 不纳入）；
    // 基准档 = is_default 默认档（与等级排列顺序解耦——sort_order 可被拖拽成高级在前），
    // 兜底取晋升列表首项；标注 isBase 供前端展示为「新注册默认等级」起点。
    const promotions = levels
      .filter((lv) => lv.inPromotion)
      .map((lv) => ({
        id: lv.id,
        name: lv.name,
        sortOrder: lv.sortOrder,
        isBase: lv.isDefault,
        rechargeThreshold: lv.rechargeThreshold,
        consumeThreshold: lv.consumeThreshold,
        iconUrl: lv.iconUrl,
      }));
    if (promotions.length && !promotions.some((p) => p.isBase)) promotions[0].isBase = true;
    // 我的推广：推广码惰性生成（老会员兜底）+ 累计奖励（promo 流水净额）+ 邀请人数（匿名计数，不暴露具体成员）
    const [promoCode, invitedCount, rewardTotal] = await Promise.all([
      ensurePromoCode(session.id),
      countInvited(session.id),
      getPromoRewardTotal(session.id),
    ]);
    return NextResponse.json({
      data: { ...base, overview, promotions, promo: { promoCode, invitedCount, rewardTotal } },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "读取失败";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

const patchSchema = z
  .object({
    name: z.string().trim().min(1).max(64).optional(),
    loginName: z.string().trim().min(1).max(64).nullable().optional(),
    oldPassword: z.string().optional(),
    newPassword: z.string().min(6, "新密码至少 6 位").max(64).optional(),
    confirmPassword: z.string().max(64).optional(),
  })
  .refine((d) => !d.newPassword || !!d.oldPassword, {
    message: "修改密码需填写当前密码",
    path: ["oldPassword"],
  })
  .refine(
    (d) => !d.newPassword || !d.confirmPassword || d.newPassword === d.confirmPassword,
    {
      message: "两次输入的密码不一致",
      path: ["confirmPassword"],
    }
  );

// 会员自助：修改姓名/登录名/密码（不可改余额、等级、角色）
export async function PATCH(request: NextRequest) {
  const originError = rejectCrossOriginRequest(request);
  if (originError) return originError;
  const rate = checkRateLimit(`account-profile:${getClientIp(request)}`, { windowMs: 10 * 60_000, max: 20, blockMs: 10 * 60_000 });
  if (!rate.allowed) {
    return NextResponse.json({ error: "资料修改过于频繁，请稍后再试" }, { status: 429, headers: { "Retry-After": String(rate.retryAfterSec) } });
  }
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "未登录" }, { status: 401 });
  const body = (await request.json().catch(() => null)) as unknown;
  const parsed = patchSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "参数不合法" },
      { status: 400 },
    );
  }
  const d = parsed.data;
  try {
    if (d.newPassword) {
      const raw = await getRawMember(session.id);
      if (!raw || !verifyPassword(d.oldPassword ?? "", raw.password_hash)) {
        return NextResponse.json({ error: "当前密码不正确" }, { status: 401 });
      }
    }
    if (d.name !== undefined || d.loginName !== undefined) {
      const conflict = await findMemberFieldConflict(
        { name: d.name, loginName: d.loginName ?? undefined },
        session.id
      );
      if (conflict === "name") {
        return NextResponse.json({ error: "该会员名已被使用，请更换" }, { status: 409 });
      }
      if (conflict === "loginName") {
        return NextResponse.json({ error: "该登录账号已被使用，请更换" }, { status: 409 });
      }
      await updateMemberProfile(session.id, {
        name: d.name,
        loginName: d.loginName !== undefined ? d.loginName : undefined,
      });
    }
    if (d.newPassword) {
      await changeMemberPassword(session.id, d.newPassword, false);
    }
    return NextResponse.json({ data: { ok: true } });
  } catch (err) {
    const message = err instanceof Error ? err.message : "保存失败";
    const status = /已存在|duplicate|unique/i.test(message) ? 409 : 500;
    return NextResponse.json(
      { error: status === 409 ? "用户名或登录名已被占用" : message },
      { status },
    );
  }
}
