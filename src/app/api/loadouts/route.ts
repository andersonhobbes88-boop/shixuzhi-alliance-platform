import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth/admin";
import {
  listMyLoadouts,
  listSharedLoadouts,
  listFavoriteLoadouts,
  createLoadout,
} from "@/lib/data/loadouts";
import { LOADOUT_TAGS, LOADOUT_SLOT_KEYS, LOADOUT_MAX_TAGS, type LoadoutSlotKey, type LoadoutSlots } from "@/lib/loadout-shared";
import { maskContent } from "@/lib/content/content-filter";
import { hasLoadoutAgreed, markLoadoutAgreed } from "@/lib/data/content";
import { createNotification } from "@/lib/data/notifications";

export const dynamic = "force-dynamic";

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

const createSchema = z.object({
  name: z.string().trim().min(1, "请填写方案名称").max(35, "方案名称最长 35 个字"),
  /** 用途标签（多选，≤3）；兼容旧字段 tag */
  tags: z.array(tagEnum).max(LOADOUT_MAX_TAGS, `用途标签最多 ${LOADOUT_MAX_TAGS} 个`).optional(),
  tag: tagEnum.optional(),
  description: z.string().max(600, "配装思路简介最长 600 个字").default(""),
  isPublic: z.boolean().default(false),
  slots: z.record(z.string(), slotRefSchema).default({}),
  backpack: z.array(backpackItemSchema).max(60).default([]),
  /** 首次公开共享时勾选同意上传须知 */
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

/** 配装方案列表：?scope=mine（本人方案+我的收藏，需登录）| shared（公开分享广场，未登录可浏览） */
export async function GET(request: NextRequest) {
  const session = await getSession();
  const scope = request.nextUrl.searchParams.get("scope") ?? "mine";
  try {
    if (scope === "shared") {
      // 未登录可浏览广场（viewerId=0：不查询互动状态，全部 liked/favorited=false）
      const shared = await listSharedLoadouts(session?.id ?? 0);
      return NextResponse.json({ data: { shared } });
    }
    if (!session) return NextResponse.json({ error: "请先登录后使用配装方案" }, { status: 401 });
    const [mine, favorites, agreed] = await Promise.all([
      listMyLoadouts(session.id),
      listFavoriteLoadouts(session.id),
      hasLoadoutAgreed(session.id),
    ]);
    return NextResponse.json({ data: { mine, favorites, agreed } });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "读取配装方案失败" }, { status: 500 });
  }
}

/** 新建配装方案（登录即可，归属当前用户） */
export async function POST(request: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "请先登录后使用配装方案" }, { status: 401 });
  const body = await request.json().catch(() => null);
  const parsed = createSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "参数不合法" }, { status: 400 });
  }
  const d = parsed.data;
  try {
    // 公开共享需先同意上传须知
    if (d.isPublic) {
      const agreed = await hasLoadoutAgreed(session.id);
      if (!agreed) {
        if (!d.agree) return NextResponse.json({ error: "请先阅读并同意《配装方案共享上传须知》后再公开共享", needAgreement: true }, { status: 403 });
        await markLoadoutAgreed(session.id);
      }
    }
    // 内容安全：命中违禁词/违规规则时，把涉及的整句替换为 * 号后照常保存
    const masked = await maskContent({ name: d.name, description: d.description });
    // 告知作者的屏蔽内容：词命中回显该词，规则命中只回显规则 label（不回显原文）
    const maskedWords = Array.from(
      new Set(masked.hits.map((h) => (h.type === "rule" ? h.label : h.value))),
    ).slice(0, 12);
    const created = await createLoadout(session.id, {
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
    if (masked.hits.length > 0) {
      // 站内留痕：告知作者哪些内容被屏蔽（createNotification 旁路，失败不影响保存）
      await createNotification({
        memberId: session.id,
        type: "system",
        severity: "important",
        title: "配装方案内容已自动屏蔽",
        content: `你的方案「${masked.name}」保存时命中 ${masked.hits.length} 处违禁内容，相关语句已替换为 * 号后保存。命中内容：${maskedWords.join("、")}。请编辑方案修改后再分享。`,
        link: "/",
        senderName: "系统巡查",
      });
    }
    return NextResponse.json({
      data: created,
      masked: masked.hits.length > 0,
      maskedCount: masked.hits.length,
      maskedWords,
      notice: masked.hits.length > 0 ? "内容中包含违禁词，已屏蔽相关词汇处理" : undefined,
    });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "创建失败" }, { status: 500 });
  }
}
