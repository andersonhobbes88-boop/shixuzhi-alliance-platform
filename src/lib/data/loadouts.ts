import { getSupabase } from "@/storage/database/supabase-client";
import { normalizeLoadoutTags, type LoadoutSlots, type BackpackItem } from "@/lib/loadout-shared";
import { changeBalance } from "@/lib/data/shop";
import { createNotification } from "@/lib/data/notifications";

/** 配装方案数据层：方案 CRUD / 点赞点踩收藏 / 一键复制 / 使用计时 / 30 天自动取消共享 */

export const LOADOUT_SHARE_DAYS = 30;
export const LOADOUT_KEEP_FAVORITES = 50;
/** 单个方案 AI 润色次数上限 */
export const LOADOUT_POLISH_LIMIT = 3;

/** AI 巡查结论（后台共享攻略：单帖风险报告） */
export interface LoadoutAiReview {
  result: "safe" | "risky" | "violation";
  summary: string;
  issues: string[];
  advice: string;
  /** 分析时的内容指纹（名称+简介+装备栏摘要）；内容未变且结论安全可跳过重复分析 */
  contentHash: string;
  analyzedAt: string;
}

export interface LoadoutView {
  id: number;
  memberId: number;
  memberName: string;
  name: string;
  /** 用途标签（可多选，≤3）；tag 为首个标签，供旧逻辑兼容 */
  tags: string[];
  tag: string;
  description: string;
  isPublic: boolean;
  slots: LoadoutSlots;
  /** 背包携带物品（各类装备/消耗品，多选） */
  backpack: BackpackItem[];
  likes: number;
  dislikes: number;
  favorites: number;
  liked: boolean;
  disliked: boolean;
  favorited: boolean;
  /** 累计被打赏银币（所有用户打赏合计，平台不抽成） */
  tipsTotal: number;
  usedAt: string | null;
  createdAt: string;
  updatedAt: string;
  /** 管理员精选置顶（分享广场排序优先 + 徽章展示） */
  adminPinned: boolean;
  /** AI 润色已用次数（上限 LOADOUT_POLISH_LIMIT） */
  polishCount: number;
  /** 最近一次保存被屏蔽的违禁句数量（>0 视为内容曾命中违禁词） */
  maskedCount: number;
  maskedAt: string | null;
  /** 最近一次保存命中的屏蔽词/规则（告知作者；规则类显示 label 不回显明文） */
  maskedWords: string[];
  /** 是否被管理员下架（作者须修改内容且不再命中违禁词，才可重新共享） */
  adminUnshared: boolean;
  /** 后台 AI 巡查结论 */
  aiReview: LoadoutAiReview | null;
}

type RawRow = Record<string, unknown>;

function shapeLoadout(r: RawRow, memberName: string, mine?: Set<string>): LoadoutView {
  const key = (k: string) => (mine?.has(k) ?? false);
  const rawTags = Array.isArray(r.tags) ? (r.tags as unknown[]).filter((t): t is string => typeof t === "string" && t.trim().length > 0) : [];
  const legacyTag = (r.tag as string) ?? "其他";
  const tags = rawTags.length > 0 ? rawTags.slice(0, 3) : [legacyTag];
  const aiReview = r.ai_review && typeof r.ai_review === "object" ? (r.ai_review as LoadoutAiReview) : null;
  return {
    id: r.id as number,
    memberId: r.member_id as number,
    memberName,
    name: r.name as string,
    tags,
    tag: tags[0] ?? "其他",
    description: (r.description as string) ?? "",
    isPublic: Boolean(r.is_public),
    slots: (r.slots as LoadoutSlots) ?? {},
    backpack: (Array.isArray(r.backpack) ? (r.backpack as BackpackItem[]) : []) ?? [],
    likes: (r.likes as number) ?? 0,
    dislikes: (r.dislikes as number) ?? 0,
    favorites: (r.favorites as number) ?? 0,
    tipsTotal: Number(r.tips_total ?? 0),
    liked: key("like"),
    disliked: key("dislike"),
    favorited: key("favorite"),
    usedAt: (r.used_at as string | null) ?? null,
    createdAt: r.created_at as string,
    updatedAt: r.updated_at as string,
    adminPinned: Boolean(r.admin_pinned),
    polishCount: Number(r.polish_count ?? 0),
    maskedCount: Number(r.masked_count ?? 0),
    maskedAt: (r.masked_at as string | null) ?? null,
    maskedWords: Array.isArray(r.masked_words) ? (r.masked_words as unknown[]).filter((w): w is string => typeof w === "string") : [],
    adminUnshared: Boolean(r.admin_unshared),
    aiReview,
  };
}

/** 互动状态（当前用户对该方案的 like/dislike/favorite；viewerId<=0 表示未登录浏览，跳过查询） */
async function myReactions(loadoutIds: number[], memberId: number): Promise<Map<number, Set<string>>> {
  const map = new Map<number, Set<string>>();
  if (memberId <= 0 || loadoutIds.length === 0) return map;
  const { data } = await getSupabase()
    .from("loadout_reactions")
    .select("loadout_id, kind")
    .eq("member_id", memberId)
    .in("loadout_id", loadoutIds);
  for (const r of data ?? []) {
    const id = r.loadout_id as number;
    if (!map.has(id)) map.set(id, new Set());
    map.get(id)!.add(r.kind as string);
  }
  return map;
}

async function memberNames(ids: number[]): Promise<Map<number, string>> {
  const map = new Map<number, string>();
  const uniq = Array.from(new Set(ids.filter(Boolean)));
  if (uniq.length === 0) return map;
  const { data } = await getSupabase().from("members").select("id, name").in("id", uniq);
  for (const m of data ?? []) map.set(m.id as number, m.name as string);
  return map;
}

/** 方案累计被打赏金额（按 loadout_id 聚合；无打赏记录的方案返回 0） */
async function tipTotals(loadoutIds: number[]): Promise<Map<number, number>> {
  const map = new Map<number, number>();
  const uniq = Array.from(new Set(loadoutIds.filter(Boolean)));
  if (uniq.length === 0) return map;
  const { data } = await getSupabase().from("loadout_tips").select("loadout_id, amount").in("loadout_id", uniq);
  for (const r of data ?? []) {
    const id = r.loadout_id as number;
    map.set(id, (map.get(id) ?? 0) + Number(r.amount ?? 0));
  }
  return map;
}

async function shapeList(rows: RawRow[], viewerId: number): Promise<LoadoutView[]> {
  const ids = rows.map((r) => r.id as number);
  const [reactions, names, tips] = await Promise.all([
    myReactions(ids, viewerId),
    memberNames(rows.map((r) => r.member_id as number)),
    tipTotals(ids),
  ]);
  return rows.map((r) => {
    const shaped = shapeLoadout(r, names.get(r.member_id as number) ?? "会员", reactions.get(r.id as number));
    shaped.tipsTotal = tips.get(shaped.id) ?? 0;
    return shaped;
  });
}

/** 懒清理：公开方案连续 30 天无人使用且收藏量 < 50 → 自动取消共享（管理员精选置顶豁免；读取分享列表时触发） */
async function expireStaleShares(): Promise<void> {
  const cutoff = new Date(Date.now() - LOADOUT_SHARE_DAYS * 24 * 3600 * 1000).toISOString();
  const supabase = getSupabase();
  await supabase
    .from("loadouts")
    .update({ is_public: false })
    .eq("is_public", true)
    .eq("admin_pinned", false)
    .lt("favorites", LOADOUT_KEEP_FAVORITES)
    .or(`used_at.is.null,used_at.lt.${cutoff}`);
}

export async function listMyLoadouts(memberId: number): Promise<LoadoutView[]> {
  const { data, error } = await getSupabase()
    .from("loadouts")
    .select("*")
    .eq("member_id", memberId)
    .order("updated_at", { ascending: false })
    .limit(200);
  if (error) throw new Error("读取配装方案失败: " + error.message);
  return shapeList((data ?? []) as RawRow[], memberId);
}

export async function listFavoriteLoadouts(memberId: number): Promise<LoadoutView[]> {
  const { data: favs } = await getSupabase()
    .from("loadout_reactions")
    .select("loadout_id")
    .eq("member_id", memberId)
    .eq("kind", "favorite");
  const ids = (favs ?? []).map((f) => f.loadout_id as number);
  if (ids.length === 0) return [];
  const { data, error } = await getSupabase()
    .from("loadouts")
    .select("*")
    .in("id", ids)
    .order("favorites", { ascending: false })
    .limit(200);
  if (error) throw new Error("读取收藏方案失败: " + error.message);
  return shapeList((data ?? []) as RawRow[], memberId);
}

export async function listSharedLoadouts(viewerId: number): Promise<LoadoutView[]> {
  await expireStaleShares();
  const { data, error } = await getSupabase()
    .from("loadouts")
    .select("*")
    .eq("is_public", true)
    .order("admin_pinned", { ascending: false })
    .order("favorites", { ascending: false })
    .order("likes", { ascending: false })
    .order("id", { ascending: false })
    .limit(200);
  if (error) throw new Error("读取分享方案失败: " + error.message);
  return shapeList((data ?? []) as RawRow[], viewerId);
}

export async function getLoadout(id: number): Promise<LoadoutView | null> {
  const { data } = await getSupabase().from("loadouts").select("*").eq("id", id).maybeSingle();
  if (!data) return null;
  const names = await memberNames([data.member_id as number]);
  const shaped = shapeLoadout(data as RawRow, names.get(data.member_id as number) ?? "会员");
  const tips = await tipTotals([id]);
  shaped.tipsTotal = tips.get(id) ?? 0;
  return shaped;
}

export interface SaveLoadoutInput {
  name: string;
  /** 用途标签（可多选，≤3）；兼容旧调用仅传 tag 的写法 */
  tags?: string[];
  tag?: string;
  description: string;
  isPublic: boolean;
  slots: LoadoutSlots;
  backpack?: BackpackItem[];
  /** 本次保存被屏蔽的违禁句数量（0 表示内容干净） */
  maskedHits?: number;
  /** 最近一次保存命中的屏蔽词/规则 label（用于告知作者与后台留痕） */
  maskedWords?: string[];
  /**
   * 管理员下架标记（undefined=不改，false=清除）。
   * 作者更新时内容已无违禁命中（maskedHits=0）即清除标记、恢复自由共享；
   * 仍有命中则保留原标记（由调用方在 isPublic=true 时先行拦截）。
   */
  adminUnshared?: boolean;
}

export async function createLoadout(memberId: number, input: SaveLoadoutInput): Promise<LoadoutView> {
  const tags = normalizeLoadoutTags(input.tags ?? input.tag);
  const maskedHits = input.maskedHits ?? 0;
  const { data, error } = await getSupabase()
    .from("loadouts")
    .insert({
      member_id: memberId,
      name: input.name,
      tag: tags[0],
      tags,
      description: input.description,
      is_public: input.isPublic,
      slots: input.slots ?? {},
      backpack: input.backpack ?? [],
      masked_count: maskedHits,
      masked_at: maskedHits > 0 ? new Date().toISOString() : null,
      masked_words: input.maskedWords ?? [],
      used_at: new Date().toISOString(),
    })
    .select()
    .single();
  if (error || !data) throw new Error("创建配装方案失败: " + (error?.message ?? ""));
  return shapeLoadout(data as RawRow, "我");
}

export async function updateLoadout(id: number, memberId: number, input: SaveLoadoutInput): Promise<void> {
  const own = await getLoadout(id);
  if (!own) throw new Error("配装方案不存在");
  if (own.memberId !== memberId) throw new Error("只能修改自己的配装方案");
  const tags = normalizeLoadoutTags(input.tags ?? input.tag);
  const maskedHits = input.maskedHits ?? 0;
  // 管理员下架标记：内容已干净（无违禁命中）即解除，否则保留原状
  const adminUnshared = input.adminUnshared !== undefined ? input.adminUnshared : maskedHits > 0 ? own.adminUnshared : false;
  const { error } = await getSupabase()
    .from("loadouts")
    .update({
      name: input.name,
      tag: tags[0],
      tags,
      description: input.description,
      is_public: input.isPublic,
      slots: input.slots ?? {},
      backpack: input.backpack ?? [],
      masked_count: maskedHits,
      masked_at: maskedHits > 0 ? new Date().toISOString() : null,
      masked_words: input.maskedWords ?? [],
      admin_unshared: adminUnshared,
      updated_at: new Date().toISOString(),
    })
    .eq("id", id);
  if (error) throw new Error("更新配装方案失败: " + error.message);
}

export async function deleteLoadout(id: number, memberId: number): Promise<void> {
  const own = await getLoadout(id);
  if (!own) throw new Error("配装方案不存在");
  if (own.memberId !== memberId) throw new Error("只能删除自己的配装方案");
  const supabase = getSupabase();
  await supabase.from("loadout_reactions").delete().eq("loadout_id", id);
  await supabase.from("loadouts").delete().eq("id", id);
}

/** 点赞/点踩/收藏切换；like 与 dislike 互斥，favorite 独立。返回最新互动态与计数 */
export async function reactLoadout(
  id: number,
  memberId: number,
  kind: "like" | "dislike" | "favorite",
  active: boolean,
): Promise<LoadoutView> {
  const own = await getLoadout(id);
  if (!own) throw new Error("配装方案不存在");
  const supabase = getSupabase();
  if (active) {
    if (kind === "like") await supabase.from("loadout_reactions").delete().eq("loadout_id", id).eq("member_id", memberId).eq("kind", "dislike");
    if (kind === "dislike") await supabase.from("loadout_reactions").delete().eq("loadout_id", id).eq("member_id", memberId).eq("kind", "like");
    await supabase
      .from("loadout_reactions")
      .upsert({ loadout_id: id, member_id: memberId, kind }, { onConflict: "loadout_id,member_id,kind" });
  } else {
    await supabase.from("loadout_reactions").delete().eq("loadout_id", id).eq("member_id", memberId).eq("kind", kind);
  }
  await recountLoadout(id);
  const fresh = await getLoadout(id);
  if (!fresh) throw new Error("配装方案不存在");
  return fresh;
}

async function recountLoadout(id: number): Promise<void> {
  const supabase = getSupabase();
  const count = async (kind: string) => {
    const { count: c } = await supabase
      .from("loadout_reactions")
      .select("*", { count: "exact", head: true })
      .eq("loadout_id", id)
      .eq("kind", kind);
    return c ?? 0;
  };
  const [likes, dislikes, favorites] = await Promise.all([count("like"), count("dislike"), count("favorite")]);
  await supabase.from("loadouts").update({ likes, dislikes, favorites }).eq("id", id);
}

/** 记录「一键加入打造申请」使用时间（刷新 30 天共享计时） */
export async function touchLoadoutUse(id: number): Promise<void> {
  await getSupabase().from("loadouts").update({ used_at: new Date().toISOString() }).eq("id", id);
}

/** 一键复制他人/自己的方案：创建一份属于当前用户的私有副本 */
export async function copyLoadout(id: number, memberId: number): Promise<LoadoutView> {
  const src = await getLoadout(id);
  if (!src) throw new Error("配装方案不存在");
  const { data, error } = await getSupabase()
    .from("loadouts")
    .insert({
      member_id: memberId,
      name: `${src.name}（副本）`.slice(0, 64),
      tag: src.tag,
      tags: src.tags,
      description: src.description,
      is_public: false,
      slots: src.slots ?? {},
      backpack: src.backpack ?? [],
      used_at: new Date().toISOString(),
    })
    .select()
    .single();
  if (error || !data) throw new Error("复制配装方案失败: " + (error?.message ?? ""));
  return shapeLoadout(data as RawRow, "我");
}

/** 管理员精选置顶/取消置顶（分享广场排序优先 + 徽章；置顶方案豁免 30 天共享清理） */
export async function setLoadoutPinned(id: number, pinned: boolean): Promise<LoadoutView> {
  const src = await getLoadout(id);
  if (!src) throw new Error("配装方案不存在");
  const { error } = await getSupabase()
    .from("loadouts")
    .update({ admin_pinned: pinned, updated_at: new Date().toISOString() })
    .eq("id", id);
  if (error) throw new Error("更新精选状态失败: " + error.message);
  const fresh = await getLoadout(id);
  if (!fresh) throw new Error("配装方案不存在");
  return fresh;
}

/** 后台：全量方案列表（含私有/已下架，按更新时间倒序） */
export async function listLoadoutsForAdmin(limit = 500): Promise<LoadoutView[]> {
  const { data, error } = await getSupabase()
    .from("loadouts")
    .select("*")
    .order("updated_at", { ascending: false })
    .limit(limit);
  if (error) throw new Error("读取配装方案失败: " + error.message);
  return shapeList((data ?? []) as RawRow[], 0);
}

/** 后台：批量共享/取消共享（取消共享即从分享广场下架，不删除数据） */
export async function setLoadoutsPublic(ids: number[], isPublic: boolean): Promise<number> {
  if (ids.length === 0) return 0;
  // 管理员下架时打上标记（作者须修改内容且不再命中违禁词，才可自行重新共享）；
  // 管理员恢复共享 = 授权放行，同时清除标记
  const { data, error } = await getSupabase()
    .from("loadouts")
    .update({ is_public: isPublic, admin_unshared: !isPublic, updated_at: new Date().toISOString() })
    .in("id", ids)
    .select("id");
  if (error) throw new Error("更新共享状态失败: " + error.message);
  return data?.length ?? 0;
}

/** 后台：写入 AI 巡查结论（null 表示清除结论、需要重新分析） */
export async function saveLoadoutAiReview(id: number, review: LoadoutAiReview | null): Promise<void> {
  const { error } = await getSupabase().from("loadouts").update({ ai_review: review }).eq("id", id);
  if (error) throw new Error("保存 AI 分析结论失败: " + error.message);
}

/**
 * AI 润色配装简介：校验作者与次数上限后写入新简介并计数 +1。
 * 返回最新已用次数；超限由调用方转 429。
 */
export async function polishLoadoutDescription(id: number, memberId: number, description: string): Promise<LoadoutView> {
  const own = await getLoadout(id);
  if (!own) throw new Error("配装方案不存在");
  if (own.memberId !== memberId) throw new Error("只能润色自己的配装方案");
  if (own.polishCount >= LOADOUT_POLISH_LIMIT) throw new Error("POLISH_LIMIT");
  const { error } = await getSupabase()
    .from("loadouts")
    .update({ description, polish_count: own.polishCount + 1, updated_at: new Date().toISOString() })
    .eq("id", id);
  if (error) throw new Error("保存润色结果失败: " + error.message);
  const fresh = await getLoadout(id);
  if (!fresh) throw new Error("配装方案不存在");
  return fresh;
}

/* ---------------- 帖子打赏（储值银币，平台不抽成） ---------------- */

export const TIP_AMOUNT_MIN = 100;
export const TIP_AMOUNT_MAX = 100000000;
export const TIP_MESSAGE_MAX = 50;

export interface TipResult {
  /** 打赏后该方案累计被打赏金额 */
  tipsTotal: number;
  amount: number;
}

/**
 * 给公开共享的配装方案打赏：
 * 1. 扣打赏人余额（type=consume，不允许欠款 floor=0）
 * 2. 给作者加余额（type=recharge，金额全入账，平台不抽成）
 * 3. loadout_tips 落一笔打赏记录（作者收款失败时回滚打赏人扣款）
 * 双方流水 remark 均含帖子信息，在各自「储值与流水」界面可见。
 */
export async function tipLoadout(
  id: number,
  tipper: { id: number; name: string },
  amount: number,
  message?: string,
): Promise<TipResult> {
  const own = await getLoadout(id);
  if (!own) throw new Error("配装方案不存在");
  if (!own.isPublic) throw new Error("仅公开共享中的方案支持打赏");
  if (own.memberId === tipper.id) throw new Error("不能打赏自己发布的方案");
  const amt = Math.round(amount);
  if (!Number.isInteger(amt) || amt < TIP_AMOUNT_MIN || amt > TIP_AMOUNT_MAX) {
    throw new Error(`打赏金额须为 ${TIP_AMOUNT_MIN} ~ ${TIP_AMOUNT_MAX} 的整数银币`);
  }

  // 1. 扣打赏人（不允许欠款：floor=0）
  await changeBalance({
    memberId: tipper.id,
    type: "consume",
    amount: amt,
    operator: tipper,
    remark: `打赏配装方案「${own.name}」（作者：${own.memberName}）`,
    floor: 0,
  });

  // 2. 给作者入账；失败则补偿退回打赏人，保证资金不丢失
  try {
    await changeBalance({
      memberId: own.memberId,
      type: "recharge",
      amount: amt,
      operator: tipper,
      remark: `收到 ${tipper.name} 对「${own.name}」的打赏`,
    });
  } catch {
    await changeBalance({
      memberId: tipper.id,
      type: "recharge",
      amount: amt,
      operator: tipper,
      remark: `打赏「${own.name}」失败补偿退款`,
    }).catch(() => undefined);
    throw new Error("打赏入账失败，已退回你的打赏金额，请稍后重试");
  }

  // 3. 打赏记录落库（含留言；写库失败不阻塞转账结果，仅影响榜单统计）
  try {
    await getSupabase().from("loadout_tips").insert({
      loadout_id: id,
      loadout_title: own.name,
      loadout_author_id: own.memberId,
      loadout_author_name: own.memberName,
      tipper_id: tipper.id,
      tipper_name: tipper.name,
      amount: amt,
      message: (message ?? "").trim().slice(0, TIP_MESSAGE_MAX) || null,
    });
  } catch (err) {
    console.error("[loadout:tip] insert tip record failed:", err instanceof Error ? err.message : err);
  }

  // 4. 通知作者（旁路，失败不影响打赏）
  try {
    await createNotification({
      memberId: own.memberId,
      type: "system",
      severity: "info",
      title: "你的配装方案收到打赏",
      content: `${tipper.name} 打赏了你的方案「${own.name}」${amt.toLocaleString("zh-CN")} 银币，已全额存入你的余额（平台不抽成）。`,
      link: "/?tab=loadout",
      senderName: "系统通知",
    });
  } catch (err) {
    console.error("[loadout:tip] notify author failed:", err instanceof Error ? err.message : err);
  }

  const fresh = await getLoadout(id);
  return { tipsTotal: fresh?.tipsTotal ?? amt, amount: amt };
}
