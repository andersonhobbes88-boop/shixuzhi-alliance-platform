import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requirePermission, requireSuperAdmin, requireAnyAdmin, gateByPolicy, writeAuditLog } from "@/lib/auth/permissions";
import { requireSensitive } from "@/lib/auth/sensitive";
import { getSupabase } from "@/storage/database/supabase-client";
import { createNotification } from "@/lib/data/notifications";
import {
  getMemberById,
  listTransactions,
  changeBalance,
  updateMemberProfile,
  changeMemberPassword,
  setMemberManualLevel,
  setMemberTags,
  deleteMember,
  findMemberFieldConflict,
  listLevels,
  listTags,
} from "@/lib/data/shop";

export const dynamic = "force-dynamic";

interface Ctx {
  params: Promise<{ id: string }>;
}

// 会员详情 + 流水（仅管理员）；?reveal=1 需二次验证后返回明文密码
export async function GET(request: NextRequest, ctx: Ctx) {
  let operator;
  try {
    operator = await requirePermission("members");
  } catch {
    return NextResponse.json({ error: "无权限" }, { status: 403 });
  }
  try {
    const { id } = await ctx.params;
    const memberId = Number(id);
    if (!Number.isInteger(memberId) || memberId <= 0) {
      return NextResponse.json({ error: "会员 ID 不合法" }, { status: 400 });
    }
    const reveal = request.nextUrl.searchParams.get("reveal") === "1";
    if (reveal) {
      // 明文密码：所有管理员（成员权限）经敏感操作密码验证后均可查看
      try {
        await gateByPolicy(request, "member.password");
      } catch {
        return NextResponse.json({ error: "请先完成敏感操作验证" }, { status: 403 });
      }
    }
    const [member, transactions] = await Promise.all([
      getMemberById(memberId),
      listTransactions(memberId, 200),
    ]);
    if (!member) return NextResponse.json({ error: "会员不存在" }, { status: 404 });
    const payload: Record<string, unknown> = { ...member, password_hash: undefined, plain_password: undefined };
    // 装备打造申请（含明细）+ 材料回收单：与储值流水合并展示（会员全部交易记录）
    const supabase = getSupabase();
    const [ordersRes, recyclesRes] = await Promise.all([
      supabase
        .from("orders")
        .select("id,no,total_price,status,payment_method,level_name,operator_name,created_at,order_items(equipment_id,equipment_name,level,quantity,line_price,status)")
        .eq("member_id", memberId)
        .neq("status", "draft")
        .order("created_at", { ascending: false })
        .limit(100),
      supabase
        .from("recycle_orders")
        .select("id,no,total,status,method,operator_name,created_at")
        .eq("member_id", memberId)
        .order("created_at", { ascending: false })
        .limit(100),
    ]);
    if (reveal) {
      const { data: pwRow } = await (await import("@/storage/database/supabase-client")).getSupabase()
        .from("members").select("plain_password").eq("id", memberId).maybeSingle();
      payload.plain_password = (pwRow?.plain_password as string | null) ?? "";
    }
    return NextResponse.json({
      data: {
        member: payload,
        transactions,
        orders: ordersRes.data ?? [],
        recycles: recyclesRes.data ?? [],
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "读取流水失败";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

const profileSchema = z.object({
  action: z.literal("profile"),
  name: z.string().trim().min(1).max(64).optional(),
  loginName: z.string().trim().min(1).max(64).nullable().optional(),
  role: z.enum(["admin", "member"]).optional(),
  levelId: z.number().int().positive().nullable().optional(),
  note: z.string().max(255).optional(),
  active: z.boolean().optional(),
  canRecycle: z.boolean().optional(),
  tagIds: z.array(z.number().int().positive()).max(20).optional(),
});

// 单独设置会员等级：手动指定，以该等级为准，不改动标签
const levelSchema = z.object({
  action: z.literal("level"),
  levelId: z.number().int().positive().nullable(),
});

// 单独调整会员标签：仅作分类标记，不影响会员等级
const tagsSchema = z.object({
  action: z.literal("tags"),
  tagIds: z.array(z.number().int().positive()).max(20),
});

const passwordSchema = z.object({
  action: z.literal("password"),
  newPassword: z.string().min(6, "密码至少 6 位").max(64),
  mustChange: z.boolean().default(true),
});

const fundSchema = z.object({
  action: z.literal("fund"),
  // recharge 充值 / refund 退款（加钱，amount>0）；consume 代客消费（扣钱，amount>0）；adjust 直接调账（amount 可正可负）
  type: z.enum(["recharge", "consume", "refund", "adjust"]),
  amount: z.number().refine((v) => v !== 0, "金额不能为 0").refine((v) => Math.abs(v) <= 1e10, "金额超出范围"),
  remark: z.string().max(255).default(""),
});

const patchSchema = z.discriminatedUnion("action", [profileSchema, levelSchema, tagsSchema, passwordSchema, fundSchema]);

// 删除会员账号（仅管理员，无需敏感验证；禁止删除管理员账号）
export async function DELETE(request: NextRequest, ctx: Ctx) {
  let operator;
  try {
    operator = await requireAnyAdmin();
    // 删除会员账号为高危操作：仅核心超级管理员店主（id=1）本人可执行
    if (operator.id !== 1) {
      return NextResponse.json({ error: "仅核心超级管理员（店主）可删除会员账号" }, { status: 403 });
    }
    // 无论敏感策略是否开启，删除会员一律强制校验敏感操作密码
    await requireSensitive(request);
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message || "无权限或需要敏感操作验证" }, { status: 403 });
  }
  try {
    const { id } = await ctx.params;
    const memberId = Number(id);
    if (!Number.isInteger(memberId) || memberId <= 0) {
      return NextResponse.json({ error: "会员 ID 不合法" }, { status: 400 });
    }
    const target = await getMemberById(memberId);
    if (!target) return NextResponse.json({ error: "会员不存在" }, { status: 404 });
    if (memberId === 1) {
      return NextResponse.json({ error: "核心超级管理员（店主）账号不可删除" }, { status: 403 });
    }
    if (target.role === "admin" || memberId === operator.id) {
      return NextResponse.json({ error: "管理员账号不可删除" }, { status: 403 });
    }
    const summary = await deleteMember(memberId);
    await writeAuditLog({
      admin: operator,
      action: "member.delete",
      targetType: "member",
      targetId: memberId,
      detail: { name: target.name, summary },
      req: request,
    });
    return NextResponse.json({ data: { ok: true, id: memberId, summary } });
  } catch (err) {
    const message = err instanceof Error ? err.message : "删除会员失败";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest, ctx: Ctx) {
  let operator;
  try {
    operator = await requirePermission("members");
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message || "无权限" }, { status: 403 });
  }
  try {
    const { id } = await ctx.params;
    const memberId = Number(id);
    if (!Number.isInteger(memberId) || memberId <= 0) {
      return NextResponse.json({ error: "会员 ID 不合法" }, { status: 400 });
    }
    const target = await getMemberById(memberId);
    if (!target) return NextResponse.json({ error: "会员不存在" }, { status: 404 });

    const body = (await request.json()) as unknown;
    const parsed = patchSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "参数不合法", detail: parsed.error.flatten() }, { status: 400 });
    }
    const d = parsed.data;

    if (d.action === "password") {
      // 创建/重置他人密码：所有管理员（策略强制敏感密码，不可关闭）
      await gateByPolicy(request, "member.password");
      await changeMemberPassword(memberId, d.newPassword, d.mustChange);
      await writeAuditLog({
        admin: operator,
        action: "member.password.reset",
        targetType: "member",
        targetId: memberId,
        detail: { name: target.name, mustChange: d.mustChange },
        req: request,
      });
      await createNotification({
        memberId,
        type: "account",
        title: "密码已被重置",
        content: `管理员「${operator.name}」重置了您的登录密码，请使用新密码登录后及时修改。`,
        link: "/account",
      });
      return NextResponse.json({ data: { ok: true } });
    }

    if (d.action === "fund") {
      // 非核心管理员不能修改自己账户余额
      if (!operator.isSuperAdmin && memberId === operator.id) {
        return NextResponse.json({ error: "非核心管理员不能修改自己账户的余额" }, { status: 403 });
      }
      await gateByPolicy(request, "member.fund");
      // consume / recharge / refund 传正数；adjust 可正可负
      const amount = d.type === "adjust" ? d.amount : Math.abs(d.amount);
      const remarkMap: Record<string, string> = {
        recharge: "管理员代客储值",
        consume: "管理员代客消费",
        refund: "管理员退款",
        adjust: "管理员调整余额",
      };
      const newBalance = await changeBalance({
        memberId,
        type: d.type,
        amount,
        operator: { id: operator.id, name: operator.name },
        remark: d.remark || remarkMap[d.type],
      });
      await writeAuditLog({
        admin: operator,
        action: "member.fund." + d.type,
        targetType: "member",
        targetId: memberId,
        detail: { name: target.name, type: d.type, amount, remark: d.remark || remarkMap[d.type] },
        req: request,
      });
      if (d.type !== "consume") {
        const fmt = amount.toLocaleString("zh-CN");
        const titleMap: Record<string, string> = {
          recharge: "储值到账",
          refund: "退款到账",
          adjust: "余额已调整",
        };
        await createNotification({
          memberId,
          type: "balance",
          title: titleMap[d.type] ?? "余额变动",
          content: `${d.type === "recharge" ? "储值" : d.type === "refund" ? "退款" : "调整"} ${fmt} 银币已${d.type === "adjust" ? "生效" : "到账"}，当前余额 ${newBalance.toLocaleString("zh-CN")}。备注：${d.remark || remarkMap[d.type]}`,
          link: "/account?tab=txns",
        });
      }
      const fresh = await getMemberById(memberId);
      return NextResponse.json({ data: { balance: newBalance, member: fresh ? { ...fresh, password_hash: undefined } : null } });
    }

    // 单独调整标签：仅作分类标记，不影响会员等级
    if (d.action === "tags") {
      await gateByPolicy(request, "member.tags");
      await setMemberTags(memberId, d.tagIds);
      // 审计带上标签名（而非只有 ID），前端才能显示「设置了哪些标签」
      const tagNames = (await listTags()).filter((t) => d.tagIds.includes(t.id)).map((t) => t.name);
      await writeAuditLog({
        admin: operator,
        action: "member.tags",
        targetType: "member",
        targetId: memberId,
        detail: { name: target.name, tagIds: d.tagIds, tagNames },
        req: request,
      });
      const fresh = await getMemberById(memberId);
      return NextResponse.json({ data: { member: fresh ? { ...fresh, password_hash: undefined } : null } });
    }

    // 单独设置等级：手动指定，以该等级为准，不改动标签、不被标签联动覆盖
    if (d.action === "level") {
      await gateByPolicy(request, "member.level");
      await setMemberManualLevel(memberId, d.levelId);
      const lv = (await listLevels(false)).find((x) => x.id === d.levelId);
      await writeAuditLog({
        admin: operator,
        action: "member.level",
        targetType: "member",
        targetId: memberId,
        detail: { name: target.name, levelId: d.levelId, levelName: lv?.name ?? null },
        req: request,
      });
      const fresh = await getMemberById(memberId);
      return NextResponse.json({ data: { member: fresh ? { ...fresh, password_hash: undefined } : null } });
    }

    // 硬锁核心超级管理员（店主，id=1）：任何人不可改其角色/停用，防止被取代
    if (memberId === 1 && (d.role === "member" || d.active === false)) {
      return NextResponse.json({ error: "核心超级管理员（店主）不可被降级或停用" }, { status: 403 });
    }
    // 其余为 profile：禁止停用/降级自己，避免锁死后台
    if (memberId === operator.id && (d.role === "member" || d.active === false)) {
      return NextResponse.json({ error: "不能降级或停用当前登录的管理员账号" }, { status: 400 });
    }
    await gateByPolicy(request, "member.profile");
    // 非核心管理员不得通过 profile 把他人提升为管理员
    if (!operator.isSuperAdmin && d.role === "admin") {
      return NextResponse.json({ error: "仅核心管理员可授权管理员" }, { status: 403 });
    }
    if (d.name !== undefined || d.loginName !== undefined) {
      const conflict = await findMemberFieldConflict(
        { name: d.name, loginName: d.loginName ?? undefined },
        memberId
      );
      if (conflict === "name") {
        return NextResponse.json({ error: "该会员名已被使用，请更换" }, { status: 409 });
      }
      if (conflict === "loginName") {
        return NextResponse.json({ error: "该登录账号已被使用，请更换" }, { status: 409 });
      }
    }
    await updateMemberProfile(memberId, {
      name: d.name,
      loginName: d.loginName ?? undefined,
      role: operator.isSuperAdmin ? d.role : undefined,
      levelId: d.levelId,
      note: d.note,
      active: d.active,
      canRecycle: d.canRecycle,
      tagIds: d.tagIds,
    });
    await writeAuditLog({
      admin: operator,
      action: "member.profile",
      targetType: "member",
      targetId: memberId,
      detail: { name: target.name },
      req: request,
    });
    const fresh = await getMemberById(memberId);
    return NextResponse.json({ data: { member: fresh ? { ...fresh, password_hash: undefined } : null } });
  } catch (err) {
    const message = err instanceof Error ? err.message : "更新会员失败";
    const status = /duplicate|unique|已存在/i.test(message) ? 409 : 400;
    return NextResponse.json({ error: status === 409 ? "会员名或登录名已存在" : message }, { status });
  }
}
