import "server-only";
import { operations, operate } from "./operations";
import { getSupabase } from "@/storage/database/supabase-client";
import { syncMemberLevel } from "@/lib/data/member-level";
import type { CostBreakdown } from "@/lib/calc/types";
import { safeIlike } from "@/lib/data/postgrest-safety";
import { createNotification } from "@/lib/data/notifications";

/* ---------------- 类型 ---------------- */

export interface Member {
  id: number;
  name: string;
  login_name: string | null;
  password_hash: string;
  must_change_password: boolean;
  role: "admin" | "member";
  level_id: number | null;
  note: string;
  balance: number | string;
  active: boolean;
  /** 公会名（注册截图识别自动录入） */
  guild: string | null;
  can_recycle?: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface MemberLevel {
  id: number;
  name: string;
  markup: number;
  creditLimit: number;
  sortOrder: number;
  active: boolean;
  rechargeThreshold: number; // 自动晋升：累计储值达标
  consumeThreshold: number; // 自动晋升：累计消费流水达标
  isDefault: boolean; // 新注册会员默认归入的等级
  inPromotion: boolean; // 是否纳入会员自动晋升体系
  memberCount: number; // 当前处于该等级的会员人数（排除核心超管 id=1，与数据看板口径一致）
  iconUrl: string | null; // 自定义等级图标（data URI），为空时前端按等级名回退内置图标
}

export interface MemberTag {
  id: number;
  name: string;
  color: string;
  isRecycle: boolean; // 标签是否拥有材料回收权限
}

export interface MemberTagView {
  id: number;
  name: string;
  color: string;
}

export interface MemberView extends Omit<Member, "balance"> {
  balance: number;
  levelName: string | null;
  levelSortOrder: number | null;
  levelIconUrl: string | null;
  markup: number;
  creditLimit: number;
  tags: MemberTagView[];
  tagNames: string[];
  canRecycle: boolean;
}

export type OrderStatus = "pending" | "processing" | "completed" | "cancelled";

export interface MemberTransaction {
  id: number;
  memberId: number;
  type: "recharge" | "consume" | "refund" | "adjust";
  amount: number;
  balanceAfter: number;
  orderId: number | null;
  orderNo: string | null;
  operatorId: number | null;
  operatorName: string;
  remark: string;
  createdAt: string;
}

export interface OrderItemIn {
  equipmentId: number;
  level: string;
  quantity: number;
}

export interface OrderItemOut extends OrderItemIn {
  id?: number;
  equipmentName: string;
  materialCost: number;
  artifactCost: number;
  costTotal: number;
  priceTotal: number;
  status: "active" | "cancelled";
  refunded: boolean;
}

export interface Order {
  id: number;
  orderNo: string;
  buyerName: string;
  memberId: number | null;
  memberName: string | null;
  paymentMethod: "silver" | "balance";
  levelId: number | null;
  levelName: string;
  markup: number;
  operatorId: number | null;
  operatorName: string;
  totalCost: number;
  totalPrice: number;
  charged: boolean;
  source: string;
  /** 当前应发/已发的推广奖励（已完成交付金额×3%）；取消明细后随差额调整 */
  promoReward: number;
  /** 被邀请人记录的邀请人 member_id（推广奖励收款方）；非邀请注册为 null */
  invitedBy: number | null;
  status: OrderStatus;
  remark: string;
  createdAt: string;
  items: OrderItemOut[];
}

function n(v: unknown): number {
  return v === null || v === undefined || v === "" ? 0 : Number(v);
}

/* ---------------- 等级 ---------------- */

export async function listLevels(onlyActive = false): Promise<MemberLevel[]> {
  let q = getSupabase().from("member_levels").select("*").order("sort_order", { ascending: true });
  if (onlyActive) q = q.eq("active", true);
  const { data, error } = await q;
  if (error) throw new Error("读取会员等级失败: " + error.message);

  // 统计各等级当前会员数（排除核心超管 id=1，与数据看板会员口径一致）
  const counts: Record<number, number> = {};
  try {
    const { data: members } = await getSupabase()
      .from("members")
      .select("level_id")
      .neq("id", 1);
    for (const m of members ?? []) {
      const lid = m.level_id as number | null;
      if (lid && lid > 0) counts[lid] = (counts[lid] ?? 0) + 1;
    }
  } catch {
    /* 计数失败不阻断等级列表 */
  }

  return (data ?? []).map((r) => ({
    id: r.id as number,
    name: r.name as string,
    markup: n(r.markup),
    creditLimit: n(r.credit_limit),
    sortOrder: n(r.sort_order),
    active: Boolean(r.active),
    rechargeThreshold: n(r.recharge_threshold),
    consumeThreshold: n(r.consume_threshold),
    isDefault: Boolean(r.is_default),
    inPromotion: r.in_promotion === undefined ? true : Boolean(r.in_promotion),
    memberCount: counts[r.id as number] ?? 0,
    iconUrl: (r.icon_url as string | null) ?? null,
  }));
}

/** 新注册会员默认归入的等级：优先 is_default 标记，否则回退 sort_order 最小的启用档（通常是铜牌） */
export async function getDefaultLevel(): Promise<MemberLevel | null> {
  const { data, error } = await getSupabase()
    .from("member_levels")
    .select("*")
    .eq("active", true)
    .order("is_default", { ascending: false })
    .order("sort_order", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error("读取默认会员等级失败: " + error.message);
  if (!data) return null;
  return {
    id: data.id as number,
    name: data.name as string,
    markup: n(data.markup),
    creditLimit: n(data.credit_limit),
    sortOrder: n(data.sort_order),
    active: Boolean(data.active),
    rechargeThreshold: n(data.recharge_threshold),
    consumeThreshold: n(data.consume_threshold),
    isDefault: Boolean(data.is_default),
    inPromotion: data.in_promotion === undefined ? true : Boolean(data.in_promotion),
    memberCount: 0,
    iconUrl: (data.icon_url as string | null) ?? null,
  };
}

export async function getLevel(id: number | null): Promise<MemberLevel | null> {
  if (id === null) return null;
  const { data, error } = await getSupabase().from("member_levels").select("*").eq("id", id).maybeSingle();
  if (error) throw new Error("读取会员等级失败: " + error.message);
  if (!data) return null;
  return {
    id: data.id as number,
    name: data.name as string,
    markup: n(data.markup),
    creditLimit: n(data.credit_limit),
    sortOrder: n(data.sort_order),
    active: Boolean(data.active),
    rechargeThreshold: n(data.recharge_threshold),
    consumeThreshold: n(data.consume_threshold),
    isDefault: Boolean(data.is_default),
    inPromotion: data.in_promotion === undefined ? true : Boolean(data.in_promotion),
    memberCount: 0,
    iconUrl: (data.icon_url as string | null) ?? null,
  };
}

export async function upsertLevel(input: {
  id?: number | null;
  name: string;
  markup: number;
  creditLimit: number;
  sortOrder?: number;
  active?: boolean;
  rechargeThreshold?: number;
  consumeThreshold?: number;
  isDefault?: boolean;
  inPromotion?: boolean;
  iconUrl?: string | null; // undefined=保留原值；string=设置（data URI）；空串/null=清除
}): Promise<MemberLevel> {
  // 公共字段：编辑欠款额度/加成等时绝不能冲掉 sort_order / is_default（见下方按新增/编辑分别处理）
  const payload: Record<string, unknown> = {
    name: input.name,
    markup: input.markup,
    credit_limit: input.creditLimit,
    active: input.active ?? true,
    recharge_threshold: input.rechargeThreshold ?? 0,
    consume_threshold: input.consumeThreshold ?? 0,
    updated_at: new Date().toISOString(),
  };
  let res;
  if (input.id) {
    // 编辑：仅当显式传入 sortOrder 才更新排序（前端上移/下移会传），否则保留原值，避免被重置为 0
    if (input.sortOrder !== undefined) payload.sort_order = input.sortOrder;
    if (input.isDefault !== undefined) payload.is_default = input.isDefault;
    if (input.inPromotion !== undefined) payload.in_promotion = input.inPromotion;
    // 显式传 iconUrl（含空串/null）才更新：可设置也可清除；undefined 时保留原图标
    if (input.iconUrl !== undefined) payload.icon_url = input.iconUrl || null;
    // 唯一性防呆：无论从星标还是行内编辑设置为默认档，都必须先清空其它默认标记，
    // 避免出现多个 is_default=true（否则注册选出的默认档不可控）。
    if (input.isDefault === true) await getSupabase().from("member_levels").update({ is_default: false }).neq("id", input.id);
    res = await getSupabase().from("member_levels").update(payload).eq("id", input.id).select().single();
  } else {
    // 新增：sort_order 缺省取当前最大值 +1，排到末尾；默认不设默认等级；默认纳入晋升
    let nextOrder = input.sortOrder;
    if (nextOrder === undefined) {
      const { data: last } = await getSupabase()
        .from("member_levels")
        .select("sort_order")
        .order("sort_order", { ascending: false })
        .limit(1)
        .maybeSingle();
      nextOrder = n(last?.sort_order) + 1;
    }
    payload.sort_order = nextOrder;
    payload.is_default = input.isDefault ?? false;
    payload.in_promotion = input.inPromotion ?? true;
    payload.icon_url = input.iconUrl || null;
    res = await getSupabase().from("member_levels").insert(payload).select().single();
  }
  if (res.error) throw new Error("保存会员等级失败: " + res.error.message);
  const r = res.data;
  return {
    id: r.id as number,
    name: r.name as string,
    markup: n(r.markup),
    creditLimit: n(r.credit_limit),
    sortOrder: n(r.sort_order),
    active: Boolean(r.active),
    rechargeThreshold: n(r.recharge_threshold),
    consumeThreshold: n(r.consume_threshold),
    isDefault: Boolean(r.is_default),
    inPromotion: r.in_promotion === undefined ? true : Boolean(r.in_promotion),
    memberCount: 0,
    iconUrl: (r.icon_url as string | null) ?? null,
  };
}

/** 仅更新等级图标（AI 生成图标 / 清除图标用） */
export async function updateLevelIcon(id: number, iconUrl: string | null): Promise<void> {
  const { error } = await getSupabase()
    .from("member_levels")
    .update({ icon_url: iconUrl, updated_at: new Date().toISOString() })
    .eq("id", id);
  if (error) throw new Error("更新等级图标失败: " + error.message);
}

/** 设置唯一的「新会员默认等级」：先清空其它默认标记，再置目标档 */
export async function setDefaultLevel(id: number): Promise<void> {
  const sb = getSupabase();
  const { error: clearErr } = await sb.from("member_levels").update({ is_default: false }).neq("id", 0);
  if (clearErr) throw new Error("设置默认等级失败: " + clearErr.message);
  const { error } = await sb.from("member_levels").update({ is_default: true, updated_at: new Date().toISOString() }).eq("id", id);
  if (error) throw new Error("设置默认等级失败: " + error.message);
}

/** 相邻两档交换 sort_order（上移/下移） */
export async function reorderLevels(idA: number, idB: number): Promise<void> {
  const sb = getSupabase();
  const { data: a, error: ea } = await sb.from("member_levels").select("id,sort_order").eq("id", idA).maybeSingle();
  const { data: b, error: eb } = await sb.from("member_levels").select("id,sort_order").eq("id", idB).maybeSingle();
  if (ea || eb || !a || !b) throw new Error("读取等级排序失败");
  const { error: u1 } = await sb.from("member_levels").update({ sort_order: n(b.sort_order), updated_at: new Date().toISOString() }).eq("id", idA);
  if (u1) throw new Error("调整排序失败: " + u1.message);
  const { error: u2 } = await sb.from("member_levels").update({ sort_order: n(a.sort_order), updated_at: new Date().toISOString() }).eq("id", idB);
  if (u2) throw new Error("调整排序失败: " + u2.message);
}

/**
 * 拖拽排序后按 id 顺序整体重排：给定从上到下的等级 id 列表，
 * 依次写入连续的 sort_order（0,1,2,…）。列表外的等级排到末尾，避免遗漏。
 */
export async function reorderLevelsByIds(orderedIds: number[]): Promise<void> {
  const sb = getSupabase();
  const { data: all, error } = await sb.from("member_levels").select("id").order("sort_order", { ascending: true });
  if (error) throw new Error("读取等级失败: " + error.message);
  const allIds = (all ?? []).map((r) => r.id as number);
  const known = new Set(orderedIds);
  // 先按传入顺序，再把未包含的等级按原顺序追加到末尾，保证不丢档
  const merged = [...orderedIds, ...allIds.filter((id) => !known.has(id))];
  const ts = new Date().toISOString();
  // 逐条更新（等级数量少，通常 ≤10，无需批量 RPC）
  for (let i = 0; i < merged.length; i++) {
    const { error: ue } = await sb.from("member_levels").update({ sort_order: i, updated_at: ts }).eq("id", merged[i]);
    if (ue) throw new Error("调整排序失败: " + ue.message);
  }
}

export async function deleteLevel(id: number): Promise<void> {
  const { error } = await getSupabase().from("member_levels").delete().eq("id", id);
  if (error) throw new Error("删除等级失败: " + error.message);
}

/* ---------------- 标签 ---------------- */

function shapeTag(r: Record<string, unknown>): MemberTag {
  return {
    id: r.id as number,
    name: r.name as string,
    color: (r.color as string) || "#8E8E93",
    isRecycle: Boolean(r.is_recycle),
  };
}

export async function listTags(): Promise<MemberTag[]> {
  const { data, error } = await getSupabase().from("member_tags").select("*").order("name");
  if (error) throw new Error("读取标签失败: " + error.message);
  return (data ?? []).map((r) => shapeTag(r as Record<string, unknown>));
}

export async function getTag(id: number): Promise<MemberTag | null> {
  const { data, error } = await getSupabase().from("member_tags").select("*").eq("id", id).maybeSingle();
  if (error || !data) return null;
  return shapeTag(data as Record<string, unknown>);
}

export async function createTag(input: { name: string; color?: string; isRecycle?: boolean }): Promise<MemberTag> {
  const { data, error } = await getSupabase()
    .from("member_tags")
    .insert({ name: input.name, color: input.color ?? "#8E8E93", is_recycle: input.isRecycle ?? false })
    .select()
    .single();
  if (error) throw new Error("创建标签失败: " + error.message);
  return shapeTag(data as Record<string, unknown>);
}

export async function updateTag(id: number, input: { name?: string; color?: string; isRecycle?: boolean }): Promise<void> {
  const payload: Record<string, unknown> = {};
  if (input.name !== undefined) payload.name = input.name;
  if (input.color !== undefined) payload.color = input.color;
  if (input.isRecycle !== undefined) payload.is_recycle = input.isRecycle;
  const { error } = await getSupabase().from("member_tags").update(payload).eq("id", id);
  if (error) throw new Error("更新标签失败: " + error.message);
}

export async function deleteTag(id: number): Promise<void> {
  const { error } = await getSupabase().from("member_tags").delete().eq("id", id);
  if (error) throw new Error("删除标签失败: " + error.message);
}

/* ---------------- 会员 ---------------- */

function shapeMember(r: Record<string, unknown>, level?: MemberLevel | null, tags?: MemberTagView[]): MemberView {
  const tagList = tags ?? [];
  return {
    id: r.id as number,
    name: r.name as string,
    login_name: (r.login_name as string | null) ?? null,
    password_hash: r.password_hash as string,
    must_change_password: Boolean(r.must_change_password),
    role: r.role === "admin" ? "admin" : "member",
    level_id: (r.level_id as number | null) ?? null,
    note: (r.note as string) ?? "",
    guild: (r.guild as string | null) ?? null,
    balance: n(r.balance),
    active: Boolean(r.active),
    can_recycle: Boolean(r.can_recycle),
    created_at: r.created_at as string | undefined,
    updated_at: r.updated_at as string | undefined,
    levelName: level?.name ?? null,
    levelSortOrder: level?.sortOrder ?? null,
    levelIconUrl: level?.iconUrl ?? null,
    markup: level?.markup ?? 0.65,
    creditLimit: level?.creditLimit ?? 0,
    tags: tagList,
    tagNames: tagList.map((t) => t.name),
    canRecycle: true,
  };
}

async function tagsFor(memberIds: number[]): Promise<Map<number, MemberTagView[]>> {
  const map = new Map<number, MemberTagView[]>();
  if (!memberIds.length) return map;
  const { data, error } = await getSupabase()
    .from("member_tag_map")
    .select("member_id, member_tags(id,name,color)")
    .in("member_id", memberIds);
  if (error) return map;
  for (const r of data ?? []) {
    const t = (r.member_tags as unknown as { id: number; name: string; color: string } | null);
    if (!t) continue;
    const arr = map.get(r.member_id as number) ?? [];
    arr.push({ id: t.id, name: t.name, color: t.color });
    map.set(r.member_id as number, arr);
  }
  return map;
}

export async function listMembers(params?: {
  keyword?: string;
  page?: number;
  pageSize?: number;
  levelId?: number | null;
  tagId?: number | null;
}): Promise<{ data: MemberView[]; total: number }> {
  const page = params?.page ?? 1;
  const pageSize = params?.pageSize ?? 500;
  const from = (page - 1) * pageSize;
  const to = from + pageSize - 1;

  // 按标签筛选：先取出该标签下的会员 id
  let tagMemberIds: number[] | null = null;
  if (params?.tagId != null) {
    const { data: mapRows } = await getSupabase()
      .from("member_tag_map")
      .select("member_id")
      .eq("tag_id", params.tagId);
    tagMemberIds = (mapRows ?? []).map((r) => r.member_id as number);
    if (tagMemberIds.length === 0) {
      return { data: [], total: 0 };
    }
  }

  let q = getSupabase()
    .from("members")
    .select("*", { count: "exact" })
    .order("id", { ascending: true })
    .range(from, to);
  if (params?.keyword) {
    const k = safeIlike(params.keyword);
    q = q.or(`name.ilike.${k},login_name.ilike.${k},note.ilike.${k}`);
  }
  if (params?.levelId != null) {
    q = q.eq("level_id", params.levelId);
  }
  if (tagMemberIds) {
    q = q.in("id", tagMemberIds);
  }
  const { data, count, error } = await q;
  if (error) throw new Error("读取会员失败: " + error.message);
  const levels = await listLevels(true);
  const levelMap = new Map(levels.map((l) => [l.id, l]));
  const tagMap = await tagsFor((data ?? []).map((r) => r.id as number));
  return {
    total: count ?? data?.length ?? 0,
    data: (data ?? []).map((r) => {
      const lv = levelMap.get(r.level_id as number) ?? null;
      return shapeMember(r as Record<string, unknown>, lv, tagMap.get(r.id as number) ?? []);
    }),
  };
}

export async function getMemberById(id: number): Promise<MemberView | null> {
  const { data, error } = await getSupabase().from("members").select("*").eq("id", id).maybeSingle();
  if (error) throw new Error("读取会员失败: " + error.message);
  if (!data) return null;
  const level = await getLevel(data.level_id as number | null);
  const tagMap = await tagsFor([id]);
  return shapeMember(data as Record<string, unknown>, level, tagMap.get(id) ?? []);
}

export async function getRawMember(id: number): Promise<Member | null> {
  const { data, error } = await getSupabase().from("members").select("*").eq("id", id).maybeSingle();
  if (error || !data) return null;
  return data as unknown as Member;
}

export async function findMembersByName(name: string, limit = 8): Promise<Array<{ id: number; name: string; balance: number; levelName: string | null; markup: number; creditLimit: number }>> {
  const { data, error } = await getSupabase()
    .from("members")
    .select("id,name,balance,level_id,active,member_levels(name,markup,credit_limit)")
    .ilike("name", `%${name}%`)
    .eq("active", true)
    .limit(limit);
  if (error) throw new Error("搜索会员失败: " + error.message);
  return (data ?? []).map((r) => {
    const lv = (r.member_levels as unknown as { name: string; markup: number | string; credit_limit: number | string } | null);
    return {
      id: r.id as number,
      name: r.name as string,
      balance: n(r.balance),
      levelName: lv?.name ?? null,
      markup: n(lv?.markup),
      creditLimit: n(lv?.credit_limit),
    };
  });
}

/**
 * 会员名/登录名查重：是否已被他人占用（excludeId 用于改名时排除自身）。
 * 返回首个冲突字段，无冲突返回 null。DB 层另有 name 全局唯一索引与
 * login_name 部分唯一索引兜底（并发窗口内的竞态由唯一约束拦截）。
 */
export async function findMemberFieldConflict(
  fields: { name?: string; loginName?: string },
  excludeId?: number
): Promise<"name" | "loginName" | null> {
  const sb = getSupabase();
  if (fields.name) {
    let q = sb.from("members").select("id").eq("name", fields.name).limit(1);
    if (excludeId) q = q.neq("id", excludeId);
    const { data, error } = await q;
    if (error) throw new Error("查询会员名失败: " + error.message);
    if (data && data.length > 0) return "name";
  }
  if (fields.loginName) {
    let q = sb.from("members").select("id").eq("login_name", fields.loginName).limit(1);
    if (excludeId) q = q.neq("id", excludeId);
    const { data, error } = await q;
    if (error) throw new Error("查询登录账号失败: " + error.message);
    if (data && data.length > 0) return "loginName";
  }
  return null;
}

export async function createMember(input: {
  consent?:{register:{version:number;content:string};privacy:{version:number;content:string}};
  name: string;
  loginName?: string;
  password?: string;
  role?: "admin" | "member";
  levelId?: number | null;
  note?: string;
  balance?: number;
  tagIds?: number[];
  canRecycle?: boolean;
  /** 公会名（注册截图识别自动带入，用户无感） */
  guild?: string | null;
}): Promise<MemberView> {
  const { hashPassword } = await import("@/lib/auth/admin");
  const tempPwd = input.password ?? randomInitialPassword();
  const insertPayload: Record<string, unknown> = {
    name: input.name,
    login_name: input.loginName || null,
    password_hash: hashPassword(tempPwd),
    plain_password: tempPwd,
    must_change_password: true,
    role: input.role ?? "member",
    level_id: input.levelId ?? null,
    level_manual: input.levelId != null,
    note: input.note ?? "",
    balance: input.balance ?? 0,
    can_recycle: Boolean(input.canRecycle),
  };
  // 公会名（注册截图识别自动带入；空则不写）
  if (input.guild) insertPayload.guild = input.guild;
  let data:{id:number}
  if(input.consent){
    const r=await getSupabase().rpc("sx21_join",{p:{name:input.name,login_name:input.loginName,password_hash:insertPayload.password_hash,level_id:input.levelId,...input.consent}})
    if(r.error||!r.data)throw Error("创建会员失败，请核对协议版本与账号状态")
    data={id:Number(r.data)}
  }else{
    const r=await getSupabase().from("members").insert(insertPayload).select().single()
    if (r.error) throw new Error("创建会员失败: " + r.error.message)
    data={id:Number(r.data.id)}
  }
  // 新会员直接发推广码（撞码重试；失败不阻塞注册，首次打开个人中心会兜底补生成）
  try {
    const promoCode = await generatePromoCode();
    await getSupabase().from("members").update({ promo_code: promoCode }).eq("id", data.id as number).is("promo_code", null);
  } catch (err) {
    console.error("[promo] 新会员生成推广码失败:", err);
  }
  if (input.tagIds?.length) await setMemberTags(data.id as number, input.tagIds);
  await syncMemberLevel(data.id as number);
  const view = await getMemberById(data.id as number);
  if (!view) throw new Error("创建会员失败");
  return view;
}

function randomInitialPassword(): string {
  return "gt" + Math.random().toString(36).slice(2, 8);
}

export async function updateMemberProfile(
  id: number,
  input: { name?: string; loginName?: string | null; note?: string; levelId?: number | null; role?: "admin" | "member"; active?: boolean; canRecycle?: boolean; tagIds?: number[] }
): Promise<void> {
  const payload: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (input.name !== undefined) payload.name = input.name;
  if (input.loginName !== undefined) payload.login_name = input.loginName || null;
  if (input.note !== undefined) payload.note = input.note;
  if (input.levelId !== undefined) {
    payload.level_id = input.levelId;
    // 兼容旧调用：显式带等级视为手动指定
    payload.level_manual = true;
  }
  if (input.role !== undefined) payload.role = input.role;
  if (input.active !== undefined) payload.active = input.active;
  if (input.canRecycle !== undefined) payload.can_recycle = input.canRecycle;
  const { error } = await getSupabase().from("members").update(payload).eq("id", id);
  if (error) throw new Error("更新会员失败: " + error.message);
  if (input.tagIds) await setMemberTags(id, input.tagIds);
  await syncMemberLevel(id);
}

/** 手动指定会员等级：以该等级为准并锁定，之后调整标签也不改动它（仅阈值可向上晋升），不改动标签 */
export async function setMemberManualLevel(id: number, levelId: number | null): Promise<void> {
  const { error } = await getSupabase()
    .from("members")
    .update({ level_id: levelId, level_manual: true, updated_at: new Date().toISOString() })
    .eq("id", id);
  if (error) throw new Error("更新会员等级失败: " + error.message);
  // 手动档之上仍允许阈值自动晋升（只升不降）
  await syncMemberLevel(id);
}

/**
 * 设置会员标签（纯标签，不再联动会员等级）：仅更新 member_tag_map，不改动等级。
 */
export async function setMemberTags(id: number, tagIds: number[]): Promise<void> {
  const del = await getSupabase().from("member_tag_map").delete().eq("member_id", id);
  if (del.error) throw new Error("更新会员标签失败: " + del.error.message);
  if (tagIds.length) {
    const ins = await getSupabase().from("member_tag_map").insert(tagIds.map((t) => ({ member_id: id, tag_id: t })));
    if (ins.error) throw new Error("更新会员标签失败: " + ins.error.message);
  }
}

/**
 * 删除会员账号（仅管理员，无需敏感验证）。
 * 级联清理：标签映射、回收单、订单明细/订单、流水，最后删除会员。
 * 管理员账号（id=1 / role=admin）禁止删除，由路由层先拦截。
 */
// 删除单个回收单（物理删除）。若该单已完成且曾把回收额充入会员余额，
// 先写一笔等额 consume 流水冲回，再删除回收单本身，保证余额/流水与订单一致。
export async function deleteRecycleOrder(
  orderId: number,
  operator: { id: number; name: string }
): Promise<{ orderNo: string; reversed: boolean; reversedAmount: number }> {
  const sb = getSupabase();
  const { data: order, error: fetchErr } = await sb
    .from("recycle_orders")
    .select("*")
    .eq("id", orderId)
    .maybeSingle();
  if (fetchErr) throw new Error("读取回收单失败: " + fetchErr.message);
  if (!order) {
    const e = new Error("回收单不存在") as Error & { notFound?: boolean };
    e.notFound = true;
    throw e;
  }

  const total = Number(order.total) || 0;
  const needReverse = order.status === "done" && order.payout_method === "balance" && Boolean(order.balance_applied) && total > 0;
  if (needReverse && typeof order.member_id === "number") {
    await changeBalance({
      memberId: order.member_id,
      type: "consume",
      amount: total,
      operator,
      remark: `删除回收单 ${order.order_no}，冲回已结付余额`,
    });
  }

  const { error } = await sb.from("recycle_orders").delete().eq("id", orderId);
  if (error) throw new Error("删除回收单失败: " + error.message);

  return { orderNo: order.order_no as string, reversed: needReverse, reversedAmount: needReverse ? total : 0 };
}

export async function deleteMember(id: number): Promise<{ orders: number; recycle: number; transactions: number }> {
  const sb = getSupabase();

  const { data: orderRows } = await sb.from("orders").select("id").eq("member_id", id);
  const orderIds = (orderRows ?? []).map((r) => r.id as number);
  if (orderIds.length) {
    await sb.from("order_items").delete().in("order_id", orderIds);
    await sb.from("member_transactions").update({ order_id: null }).in("order_id", orderIds);
    await sb.from("orders").delete().in("id", orderIds);
  }

  const { count: recCount } = await sb
    .from("recycle_orders").select("id", { count: "exact", head: true }).eq("member_id", id);
  await sb.from("recycle_orders").delete().eq("member_id", id);

  const { count: txCount } = await sb
    .from("member_transactions").select("id", { count: "exact", head: true }).eq("member_id", id);
  await sb.from("member_transactions").delete().eq("member_id", id);

  await sb.from("member_tag_map").delete().eq("member_id", id);
  const { error } = await sb.from("members").delete().eq("id", id);
  if (error) throw new Error("删除会员失败: " + error.message);

  return {
    orders: orderIds.length,
    recycle: recCount ?? 0,
    transactions: txCount ?? 0,
  };
}

export async function changeMemberPassword(id: number, newPassword: string, mustChange = false): Promise<void> {
  const { hashPassword } = await import("@/lib/auth/admin");
  const { error } = await getSupabase()
    .from("members")
    .update({ password_hash: hashPassword(newPassword), plain_password: newPassword, must_change_password: mustChange, updated_at: new Date().toISOString() })
    .eq("id", id);
  if (error) throw new Error("修改密码失败: " + error.message);
}

/* ---------------- 资金变动（全部走事务式流水，留痕） ---------------- */

/** 推广奖励：被邀请人消费后按 3% 给邀请人入账（发放为正、取消扣回为负）；不参与会员晋升统计 */
export type TxType = "recharge" | "consume" | "refund" | "adjust" | "promo" | "transfer";

export class InsufficientBalanceError extends Error {
  constructor(message = "余额不足") {
    super(message);
    this.name = "InsufficientBalanceError";
  }
}

export async function changeBalance(params: {
  memberId: number;
  type: TxType;
  amount: number; // recharge/refund/adjust(+) 传正；consume 内部取负
  operator: { id: number; name: string };
  remark: string;
  orderId?: number | null;
  /** 余额下限（如 -欠款额度）；扣款后低于下限将整体回滚并抛 InsufficientBalanceError */
  floor?: number | null;
}): Promise<number> {
  const { amount, type } = params;
  const signed = type === "consume" ? -Math.abs(amount) : amount;

  // 原子事务：数据库行锁 + 余额下限校验 + 流水写入同一事务，杜绝并发透支
  const { data, error } = await getSupabase().rpc("apply_balance_tx", {
    p_member_id: params.memberId,
    p_type: type,
    p_amount: round2(signed),
    p_order_id: params.orderId ?? null,
    p_operator_id: params.operator.id,
    p_operator_name: params.operator.name,
    p_remark: params.remark,
    p_floor: params.floor ?? null,
  });

  if (error) {
    if (error.message.includes("INSUFFICIENT_BALANCE")) {
      throw new InsufficientBalanceError("余额不足，超过允许欠款额度");
    }
    throw new Error("更新余额失败: " + error.message);
  }

  // 资金变动后同步等级（储值/消费达阈值自动晋升）
  await syncMemberLevel(params.memberId);
  return n(data);
}

/* ---------------- 推广体系（邀请码 / 消费 3% 推广奖励） ---------------- */

/** 推广奖励比例：被邀请会员每笔消费的 3% 充入邀请人储值账户 */
export const PROMO_RATE = 0.03;
const PROMO_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // 去掉易混淆的 I/O/0/1

/* ---------------- 会员间储值转账（推广码作收款凭证） ---------------- */

/** 转账手续费比例：收款方实际到账 = 转账金额 × (1 - 3%) */
export const TRANSFER_FEE_RATE = 0.03;

export class TransferError extends Error {}

/**
 * 会员间储值转账：以收款方推广码（邀请码）为收款凭证，3% 转移手续费。
 * 流程：校验凭证 → 扣转出方（floor=0 不可欠款）→ 入账收款方（失败全额补偿退回）→ 双方流水 + 收款方站内信。
 * 密码二次验证在 API 层完成（verifyPassword）。
 */
export async function transferBalance(opts: {
  fromId: number;
  fromName: string;
  toPromoCode: string;
  amount: number;
}): Promise<{ toId: number; toName: string; amount: number; fee: number; received: number; fromBalance: number }> {
  const code = opts.toPromoCode.trim().toUpperCase();
  if (!code) throw new TransferError("请输入收款方的推广码（邀请码）作为收款凭证");
  if (!Number.isInteger(opts.amount) || opts.amount <= 0) throw new TransferError("转账金额需为正整数银币");
  if (opts.amount > 1_000_000_000) throw new TransferError("单笔转账金额过大，请联系管理员处理");

  const sb = getSupabase();
  const { data: toRow, error: toErr } = await sb
    .from("members")
    .select("id, name")
    .eq("promo_code", code)
    .maybeSingle();
  if (toErr) throw new Error("查询收款账户失败: " + toErr.message);
  if (!toRow) throw new TransferError("收款凭证无效：未找到该推广码对应的会员，请核对后重试");
  const toId = Number(toRow.id);
  const toName = String(toRow.name ?? "会员");
  if (toId === opts.fromId) throw new TransferError("不能转账给自己");

  const fee = Math.floor(opts.amount * TRANSFER_FEE_RATE);
  const received = opts.amount - fee;
  if (received <= 0) throw new TransferError("转账金额过小，扣除手续费后到账为 0，请调高金额");

  // 1) 扣转出方（不可欠款）
  let fromBalance = 0;
  try {
    fromBalance = await changeBalance({
      memberId: opts.fromId,
      type: "transfer",
      amount: -opts.amount,
      operator: { id: opts.fromId, name: opts.fromName },
      remark: `会员转账：转出 ${opts.amount} 银币（手续费 ${fee}，收款凭证 ${code}）`,
      floor: 0,
    });
  } catch (err) {
    if (err instanceof InsufficientBalanceError) {
      throw new TransferError("余额不足，请先储值后再转账");
    }
    throw err;
  }

  // 2) 入账收款方，失败全额补偿退回
  try {
    await changeBalance({
      memberId: toId,
      type: "transfer",
      amount: received,
      operator: { id: opts.fromId, name: opts.fromName },
      remark: `收到会员转账：到账 ${received} 银币（原 ${opts.amount}，手续费 ${fee}，凭证 ${code}）`,
    });
  } catch (err) {
    console.error("[transfer] credit failed, refunding:", err);
    try {
      fromBalance = await changeBalance({
        memberId: opts.fromId,
        type: "transfer",
        amount: opts.amount,
        operator: { id: opts.fromId, name: opts.fromName },
        remark: `会员转账失败补偿：全额退回 ${opts.amount} 银币（收款凭证 ${code}）`,
      });
    } catch (refundErr) {
      console.error("[transfer] refund failed:", refundErr);
    }
    throw new TransferError("对方账户入账失败，本次转账已全额退回，请稍后重试");
  }

  // 3) 收款方站内信
  try {
    await createNotification({
      memberId: toId,
      type: "balance",
      title: "收到会员转账",
      content: `${opts.fromName} 向你转账 ${opts.amount} 银币，扣除 3% 转移手续费后实际到账 ${received} 银币（凭证 ${code}）。`,
      link: "/account?tab=txns",
      senderId: opts.fromId,
      senderName: opts.fromName,
    });
  } catch (notifyErr) {
    console.error("[transfer] notify failed:", notifyErr);
  }

  // 4) 转出方「转账成功」通知
  try {
    await createNotification({
      memberId: opts.fromId,
      type: "balance",
      title: "转账成功",
      content: `您已通过凭证 ${code} 向 ${toName} 转账 ${opts.amount} 银币，扣除 3% 转移手续费 ${fee} 银币，实际到账 ${received} 银币（可在「储值流水」查看）。`,
      link: "/account?tab=txns",
      severity: "important",
    });
  } catch (notifyErr) {
    console.error("[transfer] notify-from failed:", notifyErr);
  }

  return { toId, toName, amount: opts.amount, fee, received, fromBalance };
}

/** 生成 8 位推广码（去易混淆字符），撞码重试 */
export async function generatePromoCode(): Promise<string> {
  const sb = getSupabase();
  for (let i = 0; i < 6; i++) {
    const bytes = new Uint8Array(8);
    crypto.getRandomValues(bytes);
    const code = Array.from(bytes, (b) => PROMO_CODE_ALPHABET[b % PROMO_CODE_ALPHABET.length]).join("");
    const { data: exists } = await sb.from("members").select("id").eq("promo_code", code).limit(1).maybeSingle();
    if (!exists) return code;
  }
  throw new Error("推广码生成失败，请重试");
}

/** 惰性生成会员推广码：已有直接返回；老会员首次打开个人中心时补生成 */
export async function ensurePromoCode(memberId: number): Promise<string> {
  const sb = getSupabase();
  const { data } = await sb.from("members").select("promo_code").eq("id", memberId).maybeSingle();
  const existing = (data?.promo_code as string | null) ?? null;
  if (existing) return existing;
  const code = await generatePromoCode();
  const { error } = await sb.from("members").update({ promo_code: code }).eq("id", memberId).is("promo_code", null);
  if (error) throw new Error("推广码生成失败: " + error.message);
  const { data: after } = await sb.from("members").select("promo_code").eq("id", memberId).maybeSingle();
  return (after?.promo_code as string | null) ?? code;
}

/**
/**
 * 推广奖励结算（幂等，差额制）：目标值 = 订单「已完成交付」明细金额 × 3%，
 * 与 orders.promo_reward（已发基准）比较，delta>0 补发、delta<0 扣回（余额不足放弃本次差额）。
 * 触发时机：管理员把明细/整单标记为「已完成交付」后才计入；取消（部分/整单）后自动扣回。
 * remark 做模糊化处理：不暴露被邀请会员身份（具体明细仅超管「推广订单」版块可见）。
 */
export async function settlePromoReward(params: { orderId: number; reason: string }): Promise<void> {
  const order = await getOrderById(params.orderId);
  if (!order || order.invitedBy == null) return;
  // 「已完成交付」口径：仅订单状态为 completed 时，按其有效（未取消）明细金额结算；pending/processing/cancelled 均为 0
  const deliveredTotal =
    order.status === "completed"
      ? order.items.filter((it) => it.status !== "cancelled").reduce((s, it) => s + it.priceTotal, 0)
      : 0;
  const target = Math.floor(deliveredTotal * PROMO_RATE);
  const delta = target - order.promoReward;
  if (delta === 0) return;

  const sb = getSupabase();
  const inviterId = order.invitedBy;

  const remark =
    delta > 0
      ? `推广奖励入账：订单 ${order.orderNo} 完成交付金额的 3%（${params.reason}）`
      : `推广奖励扣回：订单 ${order.orderNo} ${params.reason}`;
  try {
    await changeBalance({
      memberId: inviterId,
      type: "promo",
      amount: delta, // 正=发放入账，负=取消扣回
      operator: { id: 1, name: "系统" },
      remark,
      orderId: params.orderId,
      // 扣回时不允许把邀请人余额扣成负数；失败即放弃本次差额（基准保留，后续结算重试）
      floor: delta > 0 ? null : 0,
    });
  } catch (err) {
    console.error("[promo] 推广奖励调整失败（放弃本次差额）:", order.orderNo, delta, err);
    return;
  }
  const { error } = await sb.from("orders").update({ promo_reward: target }).eq("id", params.orderId);
  if (error) console.error("[promo] 更新订单 promo_reward 失败:", error.message);

  // 通知邀请人：入账/扣回都发（不写被邀请人姓名，防身份泄露；明显提醒资金变动）
  try {
    await createNotification({
      memberId: inviterId,
      type: "balance",
      title: delta > 0 ? "推广奖励到账" : "推广奖励扣回",
      content:
        delta > 0
          ? `订单 ${order.orderNo} 已完成交付，推广奖励（3%）${delta} 银币已充入您的储值账户，可在「储值流水」查看。`
          : `订单 ${order.orderNo} 已取消或回退，本次推广奖励扣回 ${Math.abs(delta)} 银币。`,
      link: "/account?tab=txns",
      severity: "important",
    });
  } catch (notifyErr) {
    console.error("[promo] 通知失败:", order.orderNo, notifyErr);
  }
}

export async function listTransactions(memberId: number, limit = 100): Promise<MemberTransaction[]> {
  const { data, error } = await getSupabase()
    .from("member_transactions")
    .select("*, orders(order_no)")
    .eq("member_id", memberId)
    .order("id", { ascending: false })
    .limit(limit);
  if (error) throw new Error("读取流水失败: " + error.message);
  return (data ?? []).map((r) => ({
    id: r.id as number,
    memberId: r.member_id as number,
    type: r.type as MemberTransaction["type"],
    amount: n(r.amount),
    balanceAfter: n(r.balance_after),
    orderId: (r.order_id as number | null) ?? null,
    orderNo: ((r.orders as { order_no: string } | null)?.order_no) ?? null,
    operatorId: (r.operator_id as number | null) ?? null,
    operatorName: (r.operator_name as string) ?? "",
    remark: (r.remark as string) ?? "",
    createdAt: r.created_at as string,
  }));
}

/**
 * 删除一条储值流水（核心管理员纠错用），并保持账目一致：
 * - 回退该会员当前余额（减去该流水金额）
 * - 该流水之后的所有流水快照 balance_after 同步减去该金额
 * 仅改余额与快照，不重算会员等级。返回删除后最新余额。
 */
export async function deleteMemberTransaction(
  txId: number,
): Promise<{ memberId: number; memberName: string | null; removedAmount: number; newBalance: number }> {
  const sb = getSupabase();
  const { data: tx, error: txErr } = await sb
    .from("member_transactions")
    .select("id,member_id,amount")
    .eq("id", txId)
    .maybeSingle();
  if (txErr) throw new Error("读取流水失败: " + txErr.message);
  if (!tx) throw new Error("流水不存在或已删除");

  const memberId = tx.member_id as number;
  const removed = n(tx.amount);
  const { data: memberRow } = await sb.from("members").select("name").eq("id", memberId).maybeSingle();
  const memberName = (memberRow?.name as string | undefined) ?? null;

  const { error: delErr } = await sb.from("member_transactions").delete().eq("id", txId);
  if (delErr) throw new Error("删除流水失败: " + delErr.message);

  // 回退之后所有流水快照
  const { data: later, error: laterErr } = await sb
    .from("member_transactions")
    .select("id,balance_after")
    .eq("member_id", memberId)
    .gt("id", txId)
    .order("id", { ascending: true });
  if (laterErr) throw new Error("读取后续流水失败: " + laterErr.message);

  for (const row of later ?? []) {
    const nextBal = round2(n(row.balance_after) - removed);
    const { error: updErr } = await sb
      .from("member_transactions")
      .update({ balance_after: nextBal })
      .eq("id", row.id as number);
    if (updErr) throw new Error("回退流水快照失败: " + updErr.message);
  }

  // 重算会员余额：取该会员最后一条流水快照，无流水则 0
  const { data: last, error: lastErr } = await sb
    .from("member_transactions")
    .select("balance_after")
    .eq("member_id", memberId)
    .order("id", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (lastErr) throw new Error("读取最新余额失败: " + lastErr.message);
  const newBalance = last ? n(last.balance_after) : 0;
  const { error: balErr } = await sb
    .from("members")
    .update({ balance: newBalance })
    .eq("id", memberId);
  if (balErr) throw new Error("回退会员余额失败: " + balErr.message);

  return { memberId, memberName, removedAmount: removed, newBalance };
}

/* ---------------- 订单 ---------------- */

export function genOrderNo(): string {
  const d = new Date();
  const p = (x: number) => String(x).padStart(2, "0");
  return `PO${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}${String(Math.floor(Math.random() * 1000)).padStart(3, "0")}`;
}

export interface CreateOrderInput {
  requestId?:string;
  delay?:boolean;
  review?:boolean;
  buyerName: string;
  memberId?: number | null;
  paymentMethod: "silver" | "balance";
  source: "manual" | "ai";
  remark?: string;
  items: Array<OrderItemIn & { breakdown: CostBreakdown; priceTotal: number }>;
  operator: { id: number; name: string };
}

export async function createOrder(input: CreateOrderInput): Promise<Order> {
  const member = input.memberId ? await getMemberById(input.memberId) : null;
  const level = member ? await getLevel(member.level_id) : null;
  const markup = level?.markup ?? 0.65;
  const levelName = level?.name ?? "市场散客";
  const totalCost = round2(input.items.reduce((s, it) => s + it.breakdown.costTotal, 0));
  const totalPrice = round2(input.items.reduce((s, it) => s + it.priceTotal, 0));

  // 储值支付：校验欠款额度
  if (input.paymentMethod === "balance" && member) {
    const floor = -(member.creditLimit);
    if (member.balance - totalPrice < floor) {
      const err = new Error(
        member.creditLimit > 0
          ? `余额不足，本次结算后将低于允许欠款额度（余额 ${member.balance.toFixed(2)}，可欠 ${member.creditLimit.toFixed(2)}）`
          : `会员「${member.name}」余额不足（余额 ${member.balance.toFixed(2)}，需 ${totalPrice.toFixed(2)}），该等级不允许欠款`
      );
      (err as Error & { status?: number }).status = 402;
      throw err;
    }
  }

  const orderNo = genOrderNo();
  // 冻结下单时刻的邀请关系到订单（快照）：会员邀请人后续变更不影响历史订单的推广奖励归属
  let orderInvitedBy: number | null = null;
  if (input.memberId) {
    const { data: invRow } = await getSupabase()
      .from("members")
      .select("invited_by")
      .eq("id", input.memberId)
      .maybeSingle();
    orderInvitedBy = (invRow?.invited_by as number | null) ?? null;
  }
  const header = {
      order_no: orderNo,
      buyer_name: input.buyerName,
      member_id: input.memberId ?? null,
      price_tier: levelName,
      payment_method: input.paymentMethod,
      level_id: level?.id ?? null,
      level_name: levelName,
      markup,
      operator_id: input.operator.id,
      operator_name: input.operator.name,
      total_cost: totalCost,
      total_price: totalPrice,
      charged: input.paymentMethod === "balance" && !!member,
      source: input.source,
      remark: input.remark ?? "",
      invited_by: orderInvitedBy,
    };
  if (operations) {
    const lines=input.items.map(it=>({
      equipment_id:it.equipmentId, equipment_name:it.breakdown.equipment.display_name||it.breakdown.equipment.name,
      level:it.level,quantity:it.quantity,material_cost:round2(it.breakdown.materialCostTotal),
      artifact_cost:round2(it.breakdown.artifactCostTotal),cost_total:round2(it.breakdown.costTotal),price_total:round2(it.priceTotal),
      need:it.breakdown.materials.map(m=>({material:m.material,tier:it.level,amount:m.amount*it.quantity}))
    }));
    const saved=await operate<{id:number;replay?:boolean}>("place",{
      actor:input.operator.id,actorName:input.operator.name,requestId:input.requestId,
      floor:member?-member.creditLimit:0,header,lines,delay:!!input.delay,review:!!input.review,
      intent:{lines,member:input.memberId,payment:input.paymentMethod}
    });
    if (member && header.charged && !saved.replay) await syncMemberLevel(member.id).catch(()=>{});
    const created=await getOrderById(saved.id);
    if(!created) throw new Error("请到个人中心确认订单状态");
    return Object.assign(created,{replay:!!saved.replay});
  }
  const { data: order, error: orderErr } = await getSupabase()
    .from("orders")
    .insert(header)
    .select()
    .single();
  if (orderErr || !order) throw new Error("创建订单失败: " + (orderErr?.message ?? ""));
  const orderId = order.id as number;

  const rows = input.items.map((it) => ({
    order_id: orderId,
    equipment_id: it.equipmentId,
    equipment_name: it.breakdown.equipment.display_name || it.breakdown.equipment.name,
    level: it.level,
    quantity: it.quantity,
    material_cost: round2(it.breakdown.materialCostTotal),
    artifact_cost: round2(it.breakdown.artifactCostTotal),
    cost_total: round2(it.breakdown.costTotal),
    price_total: round2(it.priceTotal),
  }));
  const { error: itemErr } = await getSupabase().from("order_items").insert(rows);
  if (itemErr) {
    await getSupabase().from("orders").update({status:"cancelled",charged:false}).eq("id",orderId);
    throw new Error("写入订单明细失败");
  }

  if (input.paymentMethod === "balance" && member) {
    try {
      await changeBalance({
        memberId: member.id,
        type: "consume",
        amount: totalPrice,
        operator: input.operator,
        remark: `打造申请 ${orderNo}`,
        orderId,
        // 原子下限：扣款后不得低于 -欠款额度（数据库层兜底，防并发透支）
        floor: -member.creditLimit,
      });
    } catch (txErr) {
      // 扣款失败（并发透支等）补偿：把订单与明细置为 cancelled，避免脏单
      await getSupabase().from("order_items").update({ status: "cancelled" }).eq("order_id", orderId);
      await getSupabase().from("orders").update({ status: "cancelled" }).eq("id", orderId);
      throw txErr;
    }
  }

  // 推广奖励不在下单时发放：仅当管理员把明细标记为「已完成交付」后由 settlePromoReward 结算

  const created = await getOrderById(orderId);
  if (!created) throw new Error("订单读取失败");
  return created;
}

export async function getOrderById(id: number): Promise<Order | null> {
  const { data, error } = await getSupabase()
    .from("orders")
    .select("*, members(name)")
    .eq("id", id)
    .maybeSingle();
  if (error || !data) return null;
  return shapeOrder(data as Record<string, unknown>);
}

async function shapeOrder(r: Record<string, unknown>): Promise<Order> {
  const { data: items } = await getSupabase().from("order_items").select("*").eq("order_id", r.id).order("id");
  return {
    id: r.id as number,
    orderNo: r.order_no as string,
    buyerName: r.buyer_name as string,
    memberId: (r.member_id as number | null) ?? null,
    memberName: ((r.members as { name: string } | null)?.name) ?? null,
    paymentMethod: (r.payment_method as "silver" | "balance") ?? "silver",
    levelId: (r.level_id as number | null) ?? null,
    levelName: (r.level_name as string) ?? "",
    markup: n(r.markup),
    operatorId: (r.operator_id as number | null) ?? null,
    operatorName: (r.operator_name as string) ?? "",
    totalCost: n(r.total_cost),
    totalPrice: n(r.total_price),
    charged: Boolean(r.charged),
    source: (r.source as string) ?? "manual",
    promoReward: Math.max(0, Math.round(n(r.promo_reward))),
    invitedBy: (r.invited_by as number | null) ?? null,
    status: ((r.status as OrderStatus) ?? "pending"),
    remark: (r.remark as string) ?? "",
    createdAt: r.created_at as string,
    items: (items ?? []).map((it) => ({
      id: it.id as number,
      equipmentId: it.equipment_id as number,
      equipmentName: it.equipment_name as string,
      level: it.level as string,
      quantity: it.quantity as number,
      materialCost: n(it.material_cost),
      artifactCost: n(it.artifact_cost),
      costTotal: n(it.cost_total),
      priceTotal: n(it.price_total),
      status: ((it.status as "active" | "cancelled") ?? "active"),
      refunded: Boolean(it.refunded),
    })),
  };
}

export async function listOrders(params?: { buyer?: string; memberId?: number; page?: number; pageSize?: number; status?: string }): Promise<Order[]> {
  const page = params?.page ?? 1;
  const pageSize = params?.pageSize ?? 100;
  const from = (page - 1) * pageSize;
  const to = from + pageSize - 1;
  let q = getSupabase().from("orders").select("*, members(name)").order("id", { ascending: false }).range(from, to);
  if (params?.status) q = q.eq("status", params.status);
  if (params?.memberId) q = q.eq("member_id", params.memberId);
  else if (params?.buyer) {
    const like = safeIlike(params.buyer);
    const { data: mems } = await getSupabase().from("members").select("id").ilike("name", like);
    const ids = (mems ?? []).map((m) => m.id as number);
    q = q.or(`buyer_name.ilike.${like}${ids.length ? `,member_id.in.(${ids.join(",")})` : ""}`);
  }
  const { data, error } = await q;
  if (error) throw new Error("读取订单失败: " + error.message);
  return Promise.all((data ?? []).map((r) => shapeOrder(r as Record<string, unknown>)));
}

export interface UpdateOrderStatusInput {
  self?:boolean;
  external?:boolean;
  orderId: number;
  status?: OrderStatus;
  cancelItemIds?: number[];
  operator: { id: number; name: string };
}

/**
 * 修改订单状态；status='cancelled' 或提供了 cancelItemIds 时触发取消/退款。
 * - 整单取消：取消所有未取消明细。
 * - 部分取消：只取消 cancelItemIds 指定的明细。
 * - 已被储值扣费的明细，取消时自动退款回对应会员余额（仅一次，防重复退款）。
 */
export async function updateOrderStatus(input: UpdateOrderStatusInput): Promise<Order> {
  const order = await getOrderById(input.orderId);
  if (!order) throw new Error("订单不存在");

  if (operations) {
    await operate("change",{id:order.id,status:input.status,cancel:input.cancelItemIds??[],external:!!input.external,
      actor:input.operator.id,actorName:input.operator.name,self:!!input.self});
    const saved=await getOrderById(order.id);
    if(!saved)throw new Error("更新后请重新查询订单");
    return saved;
  }
  const activeItems = order.items.filter((it) => it.status === "active");
  let targetItems: typeof order.items = [];
  if (input.status === "cancelled") {
    targetItems = activeItems;
  } else if (input.cancelItemIds?.length) {
    const ids = new Set(input.cancelItemIds);
    targetItems = activeItems.filter((it) => it.id != null && ids.has(it.id));
  }

  // 依次取消明细并退款（仅当订单是储值扣费且明细未退款）
  for (const item of targetItems) {
    const refundable = order.memberId != null && order.charged && item.refunded === false;
    if (refundable) {
      await changeBalance({
        memberId: order.memberId as number,
        type: "refund",
        amount: item.priceTotal,
        operator: input.operator,
        remark: `订单 ${order.orderNo} 取消退款（${item.equipmentName} ${item.level} ×${item.quantity}）`,
        orderId: order.id,
      });
    }
    // 仅储值扣费的取消才标记为已退款；银币订单取消不会产生退款
    const upd: Record<string, unknown> = { status: "cancelled" };
    if (refundable) upd.refunded = true;
    const { error } = await getSupabase().from("order_items").update(upd).eq("id", item.id);
    if (error) throw new Error("更新订单明细失败: " + error.message);
  }

  // 更新订单状态
  if (input.status) {
    const { error } = await getSupabase().from("orders").update({ status: input.status }).eq("id", order.id);
    if (error) throw new Error("更新订单失败: " + error.message);
  }

  // 推广奖励结算：按最新订单状态（「已完成交付」明细金额）差额补发/扣回（幂等；取消与交付状态更新都走这里）
  try {
    const reason =
      input.status === "cancelled" ? "整单取消" : targetItems.length ? "部分明细取消" : "交付状态更新";
    await settlePromoReward({ orderId: order.id, reason });
  } catch (err) {
    console.error("[promo] 订单状态变更后结算推广奖励失败:", order.orderNo, err);
  }

  // 若全部明细已取消，自动将订单置为已取消
  if (input.status !== "cancelled" && targetItems.length) {
    const updated = await getOrderById(order.id);
    const allActive = updated?.items.every((it) => it.status === "cancelled");
    if (updated && allActive) {
      const { error } = await getSupabase().from("orders").update({ status: "cancelled" }).eq("id", order.id);
      if (error) throw new Error("更新订单状态失败: " + error.message);
    }
  }

  const result = await getOrderById(order.id);
  if (!result) throw new Error("订单读取失败");
  return result;
}

function round2(x: number): number {
  return Math.round((x + Number.EPSILON) * 100) / 100;
}
