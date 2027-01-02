import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSupabaseClient } from "@/storage/database/supabase-client";
import { createMember, findMemberFieldConflict, getDefaultLevel } from "@/lib/data/shop";
import { checkRateLimit, getClientIp } from "@/lib/auth/rate-limit";
import { consumeCaptchaToken, verifyCaptchaToken } from "@/lib/auth/captcha";
import { createNotification, createNotificationsForMembers, listSuperAdminIds } from "@/lib/data/notifications";
import { pushNewUserNotify } from "@/lib/data/notify";
import { getCurrentAgreement } from "@/lib/data/agreements";
import { rejectCrossOriginRequest } from "@/lib/auth/request-security";
import { hashPassword } from "@/lib/auth/admin";
import { isAllianceIsolatedMode } from "@/lib/auth/db-mode";
import { readAuthJsonBody } from "@/lib/auth/request-body";

export const dynamic = "force-dynamic";

class AllianceAuthMigrationError extends Error {
  constructor(message = "联盟认证迁移未完成") {
    super(message);
    this.name = "AllianceAuthMigrationError";
  }
}

const registerSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, "会员名至少 2 个字符")
      .max(32, "会员名过长"),
    loginName: z
      .string()
      .trim()
      .min(1, "登录账号至少 1 个字符")
      .max(32, "登录账号过长")
      .regex(/^[0-9A-Za-z\u4e00-\u9fa5]+$/, "登录账号不可包含符号或空格"),
    password: z
      .string()
      .min(6, "密码至少 6 位")
      .max(64, "密码过长")
      .refine((p) => !/\s/.test(p), "密码不能包含空格"),
    confirmPassword: z.string().min(6).max(64),
    // 滑动验证颁发的一次性签名 token（防恶意注册）
    captchaToken: z.string().min(10, "请先完成滑动验证"),
    // 公会名：来自截图识别（会长角色称号行），用户无感静默录入
    guild: z.string().trim().max(20).optional(),
    // 注册协议：必须勾选同意（电子签章，服务端落库版本+原文快照）
    registerVersion:z.number().int().positive(),privacyVersion:z.number().int().positive(),
    agree: z.literal(true, { message: "请先阅读并同意《用户注册协议》" }),
    // 推广邀请码（选填）：有效时归入铜牌会员档，其每笔消费的 3% 作为推广奖励给邀请人
    inviteCode: z.string().trim().max(32).optional(),
  })
  .refine((v) => v.password === v.confirmPassword, {
    message: "两次输入的密码不一致",
    path: ["confirmPassword"],
  });


async function registerAllianceMember(input: z.infer<typeof registerSchema>, register: Awaited<ReturnType<typeof getCurrentAgreement>>, privacy: Awaited<ReturnType<typeof getCurrentAgreement>>) {
  const client = getSupabaseClient();
  const { name, loginName, password } = input;
  const { data: duplicate, error: duplicateError } = await client
    .from("alliance_members")
    .select("id")
    .or(`login_name.eq.${loginName},display_name.eq.${name}`)
    .limit(1);
  if (duplicateError) throw new AllianceAuthMigrationError();
  if (duplicate && duplicate.length > 0) return NextResponse.json({ error: "该登录账号或游戏账号已被使用，请直接登录或更换" }, { status: 409 });

  let level: { id: number; name: string; credit_limit: number; sort_order: number; icon_url: string | null } | null = null;
  const { data: defaultLevel, error: levelError } = await client
    .from("alliance_member_levels")
    .select("id,name,credit_limit,sort_order,icon_url")
    .eq("active", true)
    .eq("is_default", true)
    .order("sort_order", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (levelError) throw new AllianceAuthMigrationError();
  // Supabase's generated database type may not yet include the new isolated
  // table in older workspaces, so narrow the response locally after the query.
  const levelRow = defaultLevel as unknown as { id: number; name: string; credit_limit: number; sort_order: number; icon_url: string | null } | null;
  level = levelRow;

  let inviterId: number | null = null;
  const inviteCode = (input.inviteCode ?? "").trim().toUpperCase();
  if (inviteCode) {
    const { data: inviter, error: inviterError } = await client
      .from("alliance_members")
      .select("id")
      .eq("promo_code", inviteCode)
      .eq("active", true)
      .maybeSingle();
    if (inviterError) throw new AllianceAuthMigrationError();
    if (!inviter) return NextResponse.json({ error: "邀请码不存在，请核对后重试（不确定可留空）" }, { status: 400 });
    inviterId = inviter.id as number;
  }

  const { data: member, error: memberError } = await client
    .from("alliance_members")
    .insert({
      display_name: name,
      login_name: loginName,
      password_hash: hashPassword(password),
      must_change_password: false,
      role: "member",
      level_id: level?.id ?? null,
      level_name: level?.name ?? null,
      level_sort_order: level?.sort_order ?? null,
      level_icon_url: level?.icon_url ?? null,
      credit_limit: level?.credit_limit ?? 0,
      balance: 0,
      active: true,
      can_recycle: true,
      is_super_admin: false,
      admin_permissions: [],
      invited_by: inviterId,
      guild: input.guild ?? null,
      note: "",
    })
    .select("id,display_name")
    .single();
  if (memberError || !member) {
    if (memberError && /column|relation|schema cache/i.test(memberError.message)) throw new AllianceAuthMigrationError();
    throw new Error(memberError?.message || "联盟会员创建失败");
  }

  const memberId = member.id as number;
  const { error: accountError } = await client.from("alliance_accounts").upsert([
    { account_id: String(memberId), member_id: memberId, account_kind: "member", status: "active" },
    { account_id: `member:${memberId}`, member_id: memberId, account_kind: "member", status: "active" },
  ], { onConflict: "account_id" });
  if (accountError) {
    if (/column|relation|schema cache/i.test(accountError.message)) throw new AllianceAuthMigrationError();
    throw new Error("联盟账户创建失败");
  }

  const { error: consentError } = await client.from("alliance_member_consents").insert([
    { member_id: memberId, kind: "register", version: register.version, content_snapshot: register.content },
    { member_id: memberId, kind: "privacy", version: privacy.version, content_snapshot: privacy.content },
  ]);
  if (consentError) {
    if (/column|relation|schema cache/i.test(consentError.message)) throw new AllianceAuthMigrationError();
    throw new Error("联盟协议签署记录创建失败");
  }
  return NextResponse.json({ data: { ok: true, name: member.display_name } }, { status: 201 });
}

export async function POST(request: NextRequest) {
  const originError = rejectCrossOriginRequest(request);
  if (originError) return originError;
  try {
    // 注册限流：同一 IP 每 10 分钟最多 5 次，防止批量灌水
    const ip = getClientIp(request);
    const limit = checkRateLimit(`register:ip:${ip}`, { windowMs: 10 * 60_000, max: 5, blockMs: 10 * 60_000 });
    if (!limit.allowed) {
      return NextResponse.json(
        { error: `操作过于频繁，请 ${limit.retryAfterSec} 秒后再试` },
        { status: 429, headers: { "Retry-After": String(limit.retryAfterSec) } },
      );
    }

    const body = await readAuthJsonBody(request);
    if (!body.ok) {
      return NextResponse.json(
        { error: body.status === 413 ? "请求体过大" : "请求参数不是有效 JSON" },
        { status: body.status },
      );
    }
    const parsed = registerSchema.safeParse(body.body);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return NextResponse.json({ error: issue?.message ?? "参数不合法" }, { status: 400 });
    }
    const { name, loginName, password } = parsed.data;
    const [register,privacy]=await Promise.all([getCurrentAgreement("register"),getCurrentAgreement("privacy")])
    if(register.version!==parsed.data.registerVersion||privacy.version!==parsed.data.privacyVersion)return NextResponse.json({error:"协议有更新，请刷新并重新阅读确认"},{status:409})

    // 滑动验证：签名/时效校验（单次使用在校验通过、即将建号前消耗，避免改个昵称重试就要重新滑）
    const captchaContext = { ip };
    if (!verifyCaptchaToken(parsed.data.captchaToken, captchaContext)) {
      return NextResponse.json({ error: "滑动验证无效或已过期，请重新完成验证" }, { status: 400 });
    }

    // 校验通过后立即消耗一次性验证 token。独立联盟分支必须在任何旧表读取之前结束。
    if (!consumeCaptchaToken(parsed.data.captchaToken, captchaContext)) {
      return NextResponse.json({ error: "滑动验证已被使用，请重新完成验证" }, { status: 400 });
    }
    if (isAllianceIsolatedMode()) {
      return await registerAllianceMember(parsed.data, register, privacy);
    }

    const client = getSupabaseClient();
    // 登录账号唯一
    const { data: dupLogin, error: q1 } = await client
      .from("members")
      .select("id")
      .eq("login_name", loginName)
      .maybeSingle();
    if (q1) return NextResponse.json({ error: "注册失败，请稍后重试" }, { status: 500 });
    if (dupLogin) return NextResponse.json({ error: "该登录账号已被使用，请更换" }, { status: 409 });

    // 会员名（昵称）唯一：重复时明确提示更换，避免撞唯一索引变成技术性报错
    let dupName: "name" | "loginName" | null = null;
    try {
      dupName = await findMemberFieldConflict({ name });
    } catch {
      dupName = null;
    }
    if (dupName === "name") {
      // 会员名来自游戏截图识别（不可手动输入），无法「更换」——引导直接登录
      return NextResponse.json(
        { error: "该游戏账号已注册过：单个游戏账号不可重复注册，若是你本人的账号请直接登录" },
        { status: 409 },
      );
    }

    // 新会员固定归入「默认等级」（后台标记 is_default，通常为铜牌），不再依赖 sort_order 排序第一档
    let level = await getDefaultLevel();

    // 推广邀请码：有效则邀请人档位校验通过，注册后记 invited_by；无效码明确报错避免用户误填拿不到奖励
    let inviter: { id: number; name: string } | null = null;
    const inviteCode = (parsed.data.inviteCode ?? "").trim().toUpperCase();
    if (inviteCode) {
      const { data: inv, error: invErr } = await client
        .from("members")
        .select("id, name")
        .eq("promo_code", inviteCode)
        .maybeSingle();
      if (invErr) return NextResponse.json({ error: "注册失败，请稍后重试" }, { status: 500 });
      if (!inv) {
        return NextResponse.json({ error: "邀请码不存在，请核对后重试（不确定可留空）" }, { status: 400 });
      }
      inviter = inv as { id: number; name: string };
      // 通过邀请码注册：固定归入「铜牌会员」档（而非默认入门档）；找不到铜牌档则回退默认档
      const { data: bronze } = await client
        .from("member_levels")
        .select("id")
        .eq("active", true)
        .ilike("name", "%铜牌%")
        .order("sort_order", { ascending: true })
        .limit(1)
        .maybeSingle();
      if (bronze?.id) {
        level = level ? { ...level, id: bronze.id as number } : level;
      }
    }

    const member = await createMember({
      consent:{register:{version:register.version,content:register.content},privacy:{version:privacy.version,content:privacy.content}},
      name,
      loginName,
      password,
      role: "member",
      levelId: (level?.id as number | undefined) ?? null,
    });
    // 记录推广关系 + 通知邀请人（不透露新会员身份，明细仅超管后台可见）
    if (inviter) {
      await client.from("members").update({ invited_by: inviter.id }).eq("id", member.id);
      try {
        await createNotification({
          memberId: inviter.id,
          type: "balance",
          title: "推广新成员加入",
          content: "有一位新成员通过您的推广码注册加入，其每笔消费的 3% 将自动充入您的储值账户，可在「储值流水」查看推广奖励入账、在「邀请返利」查看累计奖励。",
          link: "/account?tab=promo",
          severity: "important",
        });
      } catch {
        // 通知失败不阻塞注册
      }
    }

    await createNotification({
      memberId: member.id,
      type: "system",
      title: "欢迎加入万事屋",
      content: "账号注册成功。您可以在「装备算价」下单、在「材料回收」出售材料，遇到问题可随时通过「问题反馈」联系我们。",
    });

    // 新会员注册通知核心管理员：站内信 + ntfy 推送（失败不阻塞注册）
    try {
      const levelName = level?.name as string | undefined;
      const adminIds = await listSuperAdminIds();
      if (adminIds.length > 0) {
        await createNotificationsForMembers(adminIds, {
          type: "account",
          title: "新会员注册",
          content: `${member.name} 已注册加入万事屋（等级：${levelName ?? "默认等级"}${inviter ? `，邀请人：${inviter.name}` : ""}）。`,
          link: "/admin?tab=members",
          severity: "info",
          senderName: "系统",
        });
      }
      pushNewUserNotify({ memberName: member.name, levelName, inviterName: inviter?.name ?? null });
    } catch (notifyErr) {
      console.error("[register] 新会员注册通知发送失败:", notifyErr instanceof Error ? notifyErr.message : notifyErr);
    }

    return NextResponse.json({ data: { ok: true, name: member.name } }, { status: 201 });
  } catch (err) {
    if (err instanceof AllianceAuthMigrationError) {
      return NextResponse.json({ error: "联盟认证迁移未完成，请先执行 20270103_alliance_auth.sql" }, { status: 503 });
    }
    const message = err instanceof Error ? err.message : "注册失败";
    // 并发窗口兜底：撞 name/login_name 唯一索引时给业务化 409 提示
    if (/duplicate|unique constraint|members_name_key|members_login_name_key/i.test(message)) {
      return NextResponse.json({ error: "会员名或登录账号已被使用，请更换后重试" }, { status: 409 });
    }
    console.error("[register] failed:", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "注册失败，请稍后再试" }, { status: 500 });
  }
}
