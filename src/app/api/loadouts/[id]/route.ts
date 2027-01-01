import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth/admin";
import {
  updateLoadout,
  deleteLoadout,
  reactLoadout,
  copyLoadout,
  touchLoadoutUse,
  setLoadoutPinned,
  getLoadout,
  polishLoadoutDescription,
  LOADOUT_POLISH_LIMIT,
  tipLoadout,
  TIP_AMOUNT_MIN,
  TIP_AMOUNT_MAX,
  TIP_MESSAGE_MAX,
} from "@/lib/data/loadouts";
import { LOADOUT_TAGS, LOADOUT_MAX_TAGS, LOADOUT_SLOT_KEYS, type LoadoutSlots } from "@/lib/loadout-shared";
import { requirePermission, writeAuditLog, PermissionError } from "@/lib/auth/permissions";
import { AdminAuthError } from "@/lib/auth/admin";
import { maskContent } from "@/lib/content/content-filter";
import { hasLoadoutAgreed, markLoadoutAgreed } from "@/lib/data/content";
import { createNotification } from "@/lib/data/notifications";
import { polishDescription } from "@/lib/ai/loadout-assist";
import { listEquipment } from "@/lib/data/pricing";
import { InsufficientBalanceError } from "@/lib/data/shop";

export const dynamic = "force-dynamic";

interface Ctx {
  params: Promise<{ id: string }>;
}

const slotRefSchema = z
  .object({
    id: z.number().int().positive().nullable().optional(),
    level: z.string().max(8).optional(),
    label: z.string().max(64).optional(),
    /** 选自物品库的条目 id（坐骑/食物/药水/充能药油等非装备槽位） */
    goodsId: z.number().int().positive().optional(),
  })
  .nullable()
  .optional();

const backpackItemSchema = z.object({
  id: z.number().int(), // 自定义物品为负 id 占位
  level: z.string().max(8), // 自定义物品允许空串（无等级）
  quantity: z.number().int().min(1).max(999),
  custom: z.boolean().optional(),
  name: z.string().max(24).optional(),
  price: z.number().min(0).max(999999999).optional(),
  /** 选自物品库的条目 id（坐骑/补给品/材料等，非装备售价体系） */
  goodsId: z.number().int().positive().optional(),
});

const tagEnum = z.enum(LOADOUT_TAGS as unknown as [string, ...string[]]);

const updateSchema = z.object({
  name: z.string().trim().min(1).max(35, "方案名称最长 35 个字"),
  /** 用途标签（多选，≤3）；兼容旧字段 tag */
  tags: z.array(tagEnum).max(LOADOUT_MAX_TAGS, `用途标签最多 ${LOADOUT_MAX_TAGS} 个`).optional(),
  tag: tagEnum.optional(),
  description: z.string().max(600, "配装思路简介最长 600 个字").default(""),
  isPublic: z.boolean(),
  slots: z.record(z.string(), slotRefSchema).default({}),
  backpack: z.array(backpackItemSchema).max(60).default([]),
  agree: z.boolean().optional(),
});

/** 过滤非法槽位 key，仅保留 LOADOUT_SLOT_KEYS 中的有效槽位 */
function sanitizeSlots(slots: Record<string, unknown>): LoadoutSlots {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(slots ?? {})) {
    if ((LOADOUT_SLOT_KEYS as string[]).includes(k)) out[k] = v;
  }
  return out as LoadoutSlots;
}

const patchSchema = z.discriminatedUnion("action", [
  updateSchema.extend({ action: z.literal("update") }),
  z.object({
    action: z.literal("react"),
    kind: z.enum(["like", "dislike", "favorite"]),
    active: z.boolean(),
  }),
  z.object({ action: z.literal("use") }),
  z.object({ action: z.literal("copy") }),
  z.object({ action: z.literal("pin"), pinned: z.boolean() }),
  z.object({ action: z.literal("polish") }),
  z.object({
    action: z.literal("tip"),
    amount: z.number().int().min(TIP_AMOUNT_MIN, `打赏金额最低 ${TIP_AMOUNT_MIN} 银币`).max(TIP_AMOUNT_MAX),
    message: z.string().max(TIP_MESSAGE_MAX, `打赏留言最长 ${TIP_MESSAGE_MAX} 字`).optional(),
  }),
]);

async function parseId(ctx: Ctx): Promise<number | null> {
  const { id } = await ctx.params;
  const n = Number(id);
  return Number.isInteger(n) && n > 0 ? n : null;
}

/** 方案操作：update 改自己的方案 / react 点赞点踩收藏 / use 记录加购使用 / copy 一键复制副本 */
export async function PATCH(request: NextRequest, ctx: Ctx) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "请先登录后使用配装方案" }, { status: 401 });
  const id = await parseId(ctx);
  if (id == null) return NextResponse.json({ error: "方案 ID 不合法" }, { status: 400 });

  const body = await request.json().catch(() => null);
  const parsed = patchSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "参数不合法" }, { status: 400 });
  }
  const d = parsed.data;
  try {
    if (d.action === "update") {
      // 从私有切到公开共享时需先同意上传须知（已公开方案的编辑不再重复要求）
      if (d.isPublic) {
        const agreed = await hasLoadoutAgreed(session.id);
        if (!agreed) {
          const before = await getLoadout(id);
          const goingPublic = !before?.isPublic;
          if (goingPublic && !d.agree) {
            return NextResponse.json({ error: "请先阅读并同意《配装方案共享上传须知》后再公开共享", needAgreement: true }, { status: 403 });
          }
          if (!agreed && d.agree) await markLoadoutAgreed(session.id);
        }
      }
      // 内容安全：命中违禁词/违规规则时整句替换为 * 号后照常保存
      const masked = await maskContent({ name: d.name, description: d.description });
      // 告知作者的屏蔽内容：词命中回显该词，规则命中只回显规则 label（不回显原文）
      const maskedWords = Array.from(
        new Set(masked.hits.map((h) => (h.type === "rule" ? h.label : h.value))),
      ).slice(0, 12);
      const before = await getLoadout(id);
      // 门禁：被管理员下架的方案，作者须修改内容且不再命中违禁词，才可重新共享
      if (d.isPublic && before?.adminUnshared && masked.hits.length > 0) {
        return NextResponse.json(
          {
            error: "该方案已被管理员下架，内容仍包含违禁词，无法重新共享。请修改相关内容后再开启共享。",
            masked: true,
            maskedCount: masked.hits.length,
            maskedWords,
          },
          { status: 422 },
        );
      }
      await updateLoadout(id, session.id, {
        name: masked.name,
        tags: d.tags,
        tag: d.tag,
        description: masked.description,
        isPublic: d.isPublic,
        slots: sanitizeSlots(d.slots),
        backpack: d.backpack,
        maskedHits: masked.hits.length,
        maskedWords,
      });
      // 站内留痕：本次命中的屏蔽词与上次不同才通知（createNotification 旁路，失败不影响保存）
      const prevMaskedWords = JSON.stringify(before?.maskedWords ?? []);
      if (maskedWords.length > 0 && JSON.stringify(maskedWords) !== prevMaskedWords) {
        await createNotification({
          memberId: session.id,
          type: "system",
          severity: "important",
          title: "配装方案内容已自动屏蔽",
          content: `你的方案「${masked.name}」保存时命中 ${masked.hits.length} 处违禁内容，相关语句已替换为 * 号后保存。命中内容：${maskedWords.join("、")}。请修改后再分享。`,
          link: "/",
          senderName: "系统巡查",
        });
      }
      return NextResponse.json({
        data: { ok: true },
        masked: masked.hits.length > 0,
        maskedCount: masked.hits.length,
        maskedWords,
        notice: masked.hits.length > 0 ? "内容中包含违禁词，已屏蔽相关词汇处理" : undefined,
      });
    }
    if (d.action === "react") {
      const fresh = await reactLoadout(id, session.id, d.kind, d.active);
      return NextResponse.json({ data: fresh });
    }
    if (d.action === "use") {
      await touchLoadoutUse(id);
      return NextResponse.json({ data: { ok: true } });
    }
    if (d.action === "tip") {
      // 打赏：登录用户用储值银币打赏他人公开方案，金额全额入作者余额（平台不抽成）
      try {
        const result = await tipLoadout(id, { id: session.id, name: session.name }, d.amount, d.message);
        return NextResponse.json({ data: result });
      } catch (tipErr) {
        if (tipErr instanceof InsufficientBalanceError) {
          return NextResponse.json({ error: "余额不足，请先储值后再打赏" }, { status: 402 });
        }
        throw tipErr;
      }
    }
    if (d.action === "polish") {
      // AI 润色简介：仅作者可用，单方案限 LOADOUT_POLISH_LIMIT 次，输出再经内容规则校验
      const own = await getLoadout(id);
      if (!own) return NextResponse.json({ error: "配装方案不存在" }, { status: 404 });
      if (own.memberId !== session.id) return NextResponse.json({ error: "只能润色自己的配装方案" }, { status: 403 });
      if (own.polishCount >= LOADOUT_POLISH_LIMIT) {
        return NextResponse.json({ error: `该方案的 AI 润色次数已用完（${LOADOUT_POLISH_LIMIT}/${LOADOUT_POLISH_LIMIT}）` }, { status: 429 });
      }
      const eqList = await listEquipment();
      const nameById = new Map(eqList.map((e) => [e.id, e.display_name || e.name]));
      const items: string[] = [];
      for (const [slot, ref] of Object.entries(own.slots ?? {})) {
        if (ref && ref.id) items.push(`${slot}：${nameById.get(ref.id) ?? ref.label ?? "装备"}（${ref.level}）`);
      }
      for (const b of own.backpack ?? []) {
        items.push(`随身：${nameById.get(b.id) ?? "物品"}（${b.level}）×${b.quantity}`);
      }
      const polished = await polishDescription(request, { name: own.name, description: own.description, items });
      if (!polished.ok || !polished.description) {
        return NextResponse.json({ error: polished.reason ?? "AI 润色失败，请重试" }, { status: 502 });
      }
      const fresh = await polishLoadoutDescription(id, session.id, polished.description);
      return NextResponse.json({ data: fresh, description: polished.description, polishCount: fresh.polishCount, limit: LOADOUT_POLISH_LIMIT });
    }
    if (d.action === "pin") {
      // 精选置顶：需 loadoutPin 权限（超管默认全量），写审计
      const operator = await requirePermission("loadoutPin");
      const next = await setLoadoutPinned(id, d.pinned);
      await writeAuditLog({
        admin: { id: operator.id, name: operator.name },
        action: "loadout.pin",
        targetId: id,
        detail: { name: next.name, memberName: next.memberName, pinned: d.pinned },
      });
      return NextResponse.json({ data: next });
    }
    // copy：任何人可复制（含自己），生成属于自己的私有副本
    const copied = await copyLoadout(id, session.id);
    return NextResponse.json({ data: copied });
  } catch (err) {
    if (err instanceof AdminAuthError) {
      return NextResponse.json({ error: err.message }, { status: 401 });
    }
    if (err instanceof PermissionError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    const msg = err instanceof Error ? err.message : "操作失败";
    const status =
      msg.includes("只能") ? 403 : msg.includes("不存在") ? 404 : msg.includes("打赏") ? 400 : 500;
    if (status === 500) {
      console.error("[loadout:update] failed:", err instanceof Error ? err.message : err);
      return NextResponse.json({ error: "操作失败，请稍后再试" }, { status: 500 });
    }
    return NextResponse.json({ error: msg }, { status });
  }
}

export async function DELETE(_request: NextRequest, ctx: Ctx) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "请先登录后使用配装方案" }, { status: 401 });
  const id = await parseId(ctx);
  if (id == null) return NextResponse.json({ error: "方案 ID 不合法" }, { status: 400 });
  try {
    await deleteLoadout(id, session.id);
    return NextResponse.json({ data: { ok: true } });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "删除失败";
    const status = msg.includes("只能") ? 403 : msg.includes("不存在") ? 404 : 500;
    if (status === 500) {
      console.error("[loadout:delete] failed:", err instanceof Error ? err.message : err);
      return NextResponse.json({ error: "删除失败，请稍后再试" }, { status: 500 });
    }
    return NextResponse.json({ error: msg }, { status });
  }
}
