import "server-only";
import { getSupabase } from "@/storage/database/supabase-client";

function num(v: unknown): number {
  return v === null || v === undefined || v === "" ? 0 : Number(v);
}

/* ---------------- 会员个人概览 ---------------- */

export interface MemberOverview {
  totalRecharge: number; // 累计储值（recharge 正额合计）
  totalConsume: number; // 累计消费（consume 绝对值合计）
  orderCount: number; // 有效订单数（不含取消）
  orderTotal: number; // 有效订单会员价合计
  pendingOrderCount: number; // 待确认/交付中的订单数
}

export async function getMemberOverview(memberId: number): Promise<MemberOverview> {
  const supabase = getSupabase();

  const [txRes, orderRes, pendingRes] = await Promise.all([
    supabase
      .from("member_transactions")
      .select("type, amount")
      .eq("member_id", memberId),
    supabase
      .from("orders")
      .select("total_price")
      .eq("member_id", memberId)
      .neq("status", "cancelled"),
    supabase
      .from("orders")
      .select("id", { count: "exact", head: true })
      .eq("member_id", memberId)
      .in("status", ["pending", "processing"]),
  ]);

  let totalRecharge = 0;
  let totalConsume = 0;
  for (const row of txRes.data ?? []) {
    const amount = num((row as { amount: unknown }).amount);
    const type = (row as { type: string }).type;
    if (type === "recharge" && amount > 0) totalRecharge += amount;
    if (type === "consume" && amount < 0) totalConsume += Math.abs(amount);
  }

  let orderTotal = 0;
  for (const row of orderRes.data ?? []) {
    orderTotal += num((row as { total_price: unknown }).total_price);
  }

  return {
    totalRecharge,
    totalConsume,
    orderCount: orderRes.data?.length ?? 0,
    orderTotal,
    pendingOrderCount: pendingRes.count ?? 0,
  };
}

/* ---------------- 管理员数据看板 ---------------- */

export interface AdminDashboard {
  members: {
    total: number;
    newToday: number;
    new7d: number;
    new30d: number;
    active: number; // 有有效订单的会员数
  };
  sales: {
    orderCount: number; // 有效订单
    gmv: number; // 有效订单会员价（销售额）
    cost: number; // 有效订单成本
    profit: number; // 毛利 = 销售额 - 成本 - 推广奖励支出
    promoCost: number; // 推广奖励支出（净额：发放 - 扣回），从毛利中扣除
    silverAmount: number; // 银币结算额
    balanceAmount: number; // 储值结算额
    pendingCount: number; // 待处理订单
    today: number;
    last7d: number;
    last30d: number;
  };
  wallet: {
    totalRecharge: number; // 累计储值
    totalConsume: number; // 累计消费
    totalBalance: number; // 会员账户总余额（可为负=欠款）
    totalCreditLimit: number; // 授信总额度
  };
  recycle: {
    count: number;
    total: number;
    pendingCount: number;
    pendingTotal: number;
    confirmedCount: number;
    doneCount: number;
    doneTotal: number;
  };
  trend: { label: string; sales: number; orders: number }[]; // 近 14 天每日
  paySplit: { method: string; amount: number; count: number }[];
  levelDist: { levelName: string; count: number }[];
  topEquipment: { name: string; quantity: number; amount: number }[];
  /** 帖子打赏（储值银币，平台不抽成） */
  tips: { totalAmount: number; count: number; tippers: number; receivers: number; todayAmount: number };
  /** 榜单 Top10：储值榜 / 消费榜 / 打赏榜（打出去）/ 被打赏榜（收到）/ 推广榜 */
  topRecharge: { name: string; amount: number }[];
  topConsume: { name: string; amount: number }[];
  topTipper: { name: string; amount: number }[];
  topTipped: { name: string; amount: number }[];
  /** 推广榜：按累计推广奖励（已完成交付消费的 3%）排名，附邀请人数 */
  topPromoter: { name: string; amount: number; invited: number }[];
  /** 拉新榜：按累计邀请人数排名（谁拉新最多），附对应推广奖励 */
  topRecruiter: { name: string; invited: number; reward: number }[];
}

/** 经营趋势（独立于数据看板的时间维度可配置）：返回近 N 天的指标序列。 */
export async function getDashboardTrend(
  dim: "sales" | "recycle" | "recharge" | "tips" = "sales",
  days = 30,
): Promise<{ trend: { label: string; value: number }[]; labels: Record<string, string> }> {
  const supabase = getSupabase();
  const t0 = startOfDay(days - 1);
  const since = t0;

  if (dim === "recycle") {
    const q = supabase.from("recycle_orders").select("total,status,created_at").neq("status", "cancelled").gte("created_at", since);
    const { data } = await q;
    const map = new Map<string, number>();
    for (const r of data ?? []) {
      const day = String((r as { created_at: string }).created_at).slice(0, 10);
      map.set(day, (map.get(day) ?? 0) + num((r as { total: unknown }).total));
    }
    return { trend: daysFromMap(map, days), labels: { dimLabel: "回收支出", unit: "银币" } };
  }

  if (dim === "recharge") {
    const q = supabase
      .from("member_transactions")
      .select("type,amount,created_at")
      .eq("type", "recharge")
      .gte("created_at", since);
    const { data } = await q;
    const map = new Map<string, number>();
    for (const r of data ?? []) {
      const amount = num((r as { amount: unknown }).amount);
      if (amount <= 0) continue;
      const day = String((r as { created_at: string }).created_at).slice(0, 10);
      map.set(day, (map.get(day) ?? 0) + amount);
    }
    return { trend: daysFromMap(map, days), labels: { dimLabel: "储值", unit: "银币" } };
  }

  if (dim === "tips") {
    const q = supabase.from("loadout_tips").select("amount,created_at").gte("created_at", since);
    const { data } = await q;
    const map = new Map<string, number>();
    for (const r of data ?? []) {
      const day = String((r as { created_at: string }).created_at).slice(0, 10);
      map.set(day, (map.get(day) ?? 0) + num((r as { amount: unknown }).amount));
    }
    return { trend: daysFromMap(map, days), labels: { dimLabel: "打赏", unit: "银币" } };
  }

  // sales（默认）
  const q = supabase.from("orders").select("total_price,status,created_at").neq("status", "cancelled").gte("created_at", since);
  const { data } = await q;
  const map = new Map<string, number>();
  for (const r of data ?? []) {
    const day = String((r as { created_at: string }).created_at).slice(0, 10);
    map.set(day, (map.get(day) ?? 0) + num((r as { total_price: unknown }).total_price));
  }
  return { trend: daysFromMap(map, days), labels: { dimLabel: "销售", unit: "银币" } };
}

/** 将按日期聚合的 Map 补成连续 N 天序列，缺失日置 0。 */
function daysFromMap(map: Map<string, number>, days: number): { label: string; value: number }[] {
  const out: { label: string; value: number }[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date();
    d.setUTCHours(0, 0, 0, 0);
    d.setUTCDate(d.getUTCDate() - i);
    const key = d.toISOString().slice(0, 10);
    out.push({ label: key.slice(5), value: Math.round(map.get(key) ?? 0) });
  }
  return out;
}

function startOfDay(daysAgo: number): string {
  const d = new Date();
  d.setUTCHours(0, 0, 0, 0);
  d.setUTCDate(d.getUTCDate() - daysAgo);
  return d.toISOString();
}

export async function getAdminDashboard(since?: string): Promise<AdminDashboard> {
  const supabase = getSupabase();
  // 时间范围：since 传入 ISO 时间后，订单/流水/回收/打赏/趋势仅统计该时间之后的数据；
  // 会员总数/等级分布/余额等快照型指标不受时间范围影响。不传 = 历史全部。
  const sinceOrders = since
    ? supabase
        .from("orders")
        .select("id,total_price,total_cost,payment_method,status,created_at")
        .neq("status", "cancelled")
        .gte("created_at", since)
    : supabase
        .from("orders")
        .select("id,total_price,total_cost,payment_method,status,created_at")
        .neq("status", "cancelled");
  const sinceTx = since
    ? supabase.from("member_transactions").select("member_id,type,amount,created_at").gte("created_at", since)
    : supabase.from("member_transactions").select("member_id,type,amount,created_at");
  const sinceRecycle = since
    ? supabase.from("recycle_orders").select("total,status,created_at").neq("status", "cancelled").gte("created_at", since)
    : supabase.from("recycle_orders").select("total,status,created_at").neq("status", "cancelled");
  const sinceTopEquip = since
    ? supabase
        .from("order_items")
        .select("equipment_name,quantity,price_total,status,orders!inner(created_at)")
        .eq("status", "active")
        .gte("orders.created_at", since)
        .limit(8000)
    : supabase
        .from("order_items")
        .select("equipment_name,quantity,price_total,status")
        .eq("status", "active")
        .limit(8000);
  const sinceTips = since
    ? supabase
        .from("loadout_tips")
        .select("loadout_id,loadout_title,loadout_author_id,tipper_id,tipper_name,amount,created_at")
        .gte("created_at", since)
    : supabase
        .from("loadout_tips")
        .select("loadout_id,loadout_title,loadout_author_id,tipper_id,tipper_name,amount,created_at");
  const [
    memberCountRes,
    activeMemberRes,
    ordersRes,
    pendingRes,
    txRes,
    balancesRes,
    creditRes,
    recycleRes,
    recyclePendingRes,
    levelRes,
    newTodayRes,
    new7dRes,
    new30dRes,
    topEquipRes,
    tipsRes,
  ] = await Promise.all([
    // 会员总数：除核心超级管理员（店主 id=1）外，普通管理员同样计入会员
    supabase.from("members").select("id", { count: "exact", head: true }).neq("id", 1),
    supabase
      .from("orders")
      .select("member_id")
      .neq("status", "cancelled")
      .not("member_id", "is", null),
    sinceOrders,
    supabase
      .from("orders")
      .select("id", { count: "exact", head: true })
      .in("status", ["pending", "processing"]),
    sinceTx,
    supabase
      .from("members")
      .select("balance")
      .neq("id", 1)
      .eq("active", true),
    supabase
      .from("members")
      .select("member_levels(credit_limit)")
      .neq("id", 1)
      .eq("active", true),
    sinceRecycle,
    supabase
      .from("recycle_orders")
      .select("id", { count: "exact", head: true })
      .eq("status", "pending"),
    supabase
      .from("members")
      .select("member_levels(name)")
      .neq("id", 1)
      .eq("active", true),
    supabase
      .from("members")
      .select("id", { count: "exact", head: true })
      .neq("id", 1)
      .gte("created_at", startOfDay(0)),
    supabase
      .from("members")
      .select("id", { count: "exact", head: true })
      .neq("id", 1)
      .gte("created_at", startOfDay(6)),
    supabase
      .from("members")
      .select("id", { count: "exact", head: true })
      .neq("id", 1)
      .gte("created_at", startOfDay(29)),
    sinceTopEquip,
    sinceTips,
  ]);

  // 会员
  const activeMemberSet = new Set<number>();
  for (const r of activeMemberRes.data ?? []) {
    const mid = (r as { member_id: number | null }).member_id;
    if (mid != null) activeMemberSet.add(mid);
  }

  // 订单
  let gmv = 0;
  let cost = 0;
  let silverAmount = 0;
  let balanceAmount = 0;
  let todaySales = 0;
  let last7 = 0;
  let last30 = 0;
  const t0 = startOfDay(0);
  const t7 = startOfDay(6);
  const t30 = startOfDay(29);
  const payMap = new Map<string, { amount: number; count: number }>();
  const trendMap = new Map<string, { sales: number; orders: number }>();
  for (let i = 13; i >= 0; i--) {
    const d = new Date();
    d.setUTCHours(0, 0, 0, 0);
    d.setUTCDate(d.getUTCDate() - i);
    trendMap.set(d.toISOString().slice(0, 10), { sales: 0, orders: 0 });
  }
  for (const r of ordersRes.data ?? []) {
    const row = r as {
      total_price: unknown;
      total_cost: unknown;
      payment_method: string;
      created_at: string;
    };
    const price = num(row.total_price);
    const c = num(row.total_cost);
    gmv += price;
    cost += c;
    if (row.payment_method === "balance") balanceAmount += price;
    else silverAmount += price;
    const cur = payMap.get(row.payment_method) ?? { amount: 0, count: 0 };
    cur.amount += price;
    cur.count += 1;
    payMap.set(row.payment_method, cur);
    if (row.created_at >= t0) todaySales += price;
    if (row.created_at >= t7) last7 += price;
    if (row.created_at >= t30) last30 += price;
    const day = row.created_at.slice(0, 10);
    const bucket = trendMap.get(day);
    if (bucket) {
      bucket.sales += price;
      bucket.orders += 1;
    }
  }
  const trend = Array.from(trendMap.entries()).map(([label, v]) => ({
    label: label.slice(5),
    sales: Math.round(v.sales),
    orders: v.orders,
  }));

  // 储值流水
  let totalRecharge = 0;
  let totalConsume = 0;
  // 推广奖励：净支出（发放 - 扣回）计入毛利扣除；推广榜按累计奖励收入聚合
  let promoNet = 0;
  const rechargeMap = new Map<number, number>();
  const consumeMap = new Map<number, number>();
  const promoMap = new Map<number, number>();
  for (const r of txRes.data ?? []) {
    const row = r as { member_id?: unknown; type: string; amount: unknown };
    const amount = num(row.amount);
    const mid = Number(row.member_id ?? 0);
    if (row.type === "recharge" && amount > 0) {
      totalRecharge += amount;
      if (mid > 0) rechargeMap.set(mid, (rechargeMap.get(mid) ?? 0) + amount);
    }
    if (row.type === "consume" && amount < 0) {
      totalConsume += Math.abs(amount);
      if (mid > 0) consumeMap.set(mid, (consumeMap.get(mid) ?? 0) + Math.abs(amount));
    }
    if (row.type === "promo") {
      promoNet += amount;
      if (amount > 0 && mid > 0) promoMap.set(mid, (promoMap.get(mid) ?? 0) + amount);
    }
  }

  // 打赏统计与榜单（loadout_tips：tipper 打出去 / author 收到）
  let tipTotalAmount = 0;
  let tipTodayAmount = 0;
  const tipperMap = new Map<number, number>();
  const tippedMap = new Map<number, number>();
  const tipperNames = new Map<number, string>();
  const tippedNames = new Map<number, string>();
  const t0ISO = startOfDay(0);
  for (const r of tipsRes.data ?? []) {
    const row = r as {
      loadout_author_id: unknown;
      tipper_id: unknown;
      tipper_name: unknown;
      amount: unknown;
      created_at: string;
    };
    const amt = num(row.amount);
    const tipperId = Number(row.tipper_id ?? 0);
    const authorId = Number(row.loadout_author_id ?? 0);
    tipTotalAmount += amt;
    if (row.created_at >= t0ISO) tipTodayAmount += amt;
    if (tipperId > 0) {
      tipperMap.set(tipperId, (tipperMap.get(tipperId) ?? 0) + amt);
      tipperNames.set(tipperId, String(row.tipper_name ?? ""));
    }
    if (authorId > 0) tippedMap.set(authorId, (tippedMap.get(authorId) ?? 0) + amt);
  }
  const tips = {
    totalAmount: Math.round(tipTotalAmount),
    count: tipsRes.data?.length ?? 0,
    tippers: tipperMap.size,
    receivers: tippedMap.size,
    todayAmount: Math.round(tipTodayAmount),
  };

  async function rankTop(map: Map<number, number>, presetNames?: Map<number, string>): Promise<{ name: string; amount: number }[]> {
    const ids = Array.from(map.keys()).filter((id) => id !== 1); // 核心超管 id=1 不参与榜单
    if (ids.length === 0) return [];
    const names = new Map<number, string>(presetNames ?? []);
    const missing = ids.filter((id) => !names.has(id));
    if (missing.length > 0) {
      const { data } = await supabase.from("members").select("id, name").in("id", missing);
      for (const m of data ?? []) names.set(m.id as number, m.name as string);
    }
    return ids
      .map((id) => ({ name: names.get(id) || "会员", amount: Math.round(map.get(id) ?? 0) }))
      .sort((a, b) => b.amount - a.amount)
      .slice(0, 10);
  }

  const [topRecharge, topConsume, topTipper, topTipped] = await Promise.all([
    rankTop(rechargeMap),
    rankTop(consumeMap),
    rankTop(tipperMap, tipperNames),
    rankTop(tippedMap),
  ]);

  // 推广榜：累计奖励收入 Top10 + 邀请人数（累计口径，不随时间窗变化）
  const invitedCountMap = new Map<number, number>();
  {
    const { data: invRows } = await supabase
      .from("members")
      .select("invited_by")
      .not("invited_by", "is", null);
    for (const r of invRows ?? []) {
      const inv = Number((r as { invited_by: unknown }).invited_by ?? 0);
      if (inv > 0) invitedCountMap.set(inv, (invitedCountMap.get(inv) ?? 0) + 1);
    }
  }
  async function topPromoters(): Promise<{ name: string; amount: number; invited: number }[]> {
    const ids = Array.from(promoMap.keys()).filter((id) => id !== 1); // 核心超管不参与榜单
    if (ids.length === 0) return [];
    const names = new Map<number, string>();
    const { data } = await supabase.from("members").select("id, name").in("id", ids);
    for (const m of data ?? []) names.set(m.id as number, m.name as string);
    return ids
      .map((id) => ({
        name: names.get(id) || "会员",
        amount: Math.round(promoMap.get(id) ?? 0),
        invited: invitedCountMap.get(id) ?? 0,
      }))
      .sort((a, b) => b.amount - a.amount)
      .slice(0, 10);
  }
  const topPromoter = await topPromoters();

  // 拉新榜：按累计邀请人数最多排名（谁拉新最多）；附推广奖励收入
  async function topRecruiters(): Promise<{ name: string; invited: number; reward: number }[]> {
    const ids = Array.from(invitedCountMap.keys()).filter((id) => id !== 1); // 核心超管不参与榜单
    if (ids.length === 0) return [];
    const names = new Map<number, string>();
    const { data } = await supabase.from("members").select("id, name").in("id", ids);
    for (const m of data ?? []) names.set(m.id as number, m.name as string);
    return ids
      .map((id) => ({
        name: names.get(id) || "会员",
        invited: invitedCountMap.get(id) ?? 0,
        reward: Math.round(promoMap.get(id) ?? 0),
      }))
      .sort((a, b) => b.invited - a.invited)
      .slice(0, 10);
  }
  const topRecruiter = await topRecruiters();

  // 余额与授信
  let totalBalance = 0;
  for (const r of balancesRes.data ?? []) totalBalance += num((r as { balance: unknown }).balance);
  let totalCreditLimit = 0;
  for (const r of creditRes.data ?? []) {
    const lv = r.member_levels as { credit_limit?: unknown } | null;
    if (lv) totalCreditLimit += num(lv.credit_limit);
  }

  // 回收
  let recycleTotal = 0;
  let recycleDoneTotal = 0;
  let recyclePendingTotal = 0;
  let recycleConfirmedCount = 0;
  let recycleDoneCount = 0;
  for (const r of recycleRes.data ?? []) {
    const row = r as { total: unknown; status: unknown };
    const t = num(row.total);
    recycleTotal += t;
    if (row.status === "done") {
      recycleDoneCount += 1;
      recycleDoneTotal += t;
    } else if (row.status === "confirmed") {
      recycleConfirmedCount += 1;
    } else if (row.status === "pending") {
      recyclePendingTotal += t;
    }
  }

  // 等级分布
  const levelMap = new Map<string, number>();
  for (const r of levelRes.data ?? []) {
    const lv = r.member_levels as { name?: string } | null;
    const name = lv?.name ?? "未分级";
    levelMap.set(name, (levelMap.get(name) ?? 0) + 1);
  }
  const levelDist = Array.from(levelMap.entries())
    .map(([levelName, count]) => ({ levelName, count }))
    .sort((a, b) => b.count - a.count);

  // 热销装备
  const equipMap = new Map<string, { quantity: number; amount: number }>();
  for (const r of topEquipRes.data ?? []) {
    const row = r as { equipment_name: string; quantity: unknown; price_total: unknown };
    const cur = equipMap.get(row.equipment_name) ?? { quantity: 0, amount: 0 };
    cur.quantity += num(row.quantity);
    cur.amount += num(row.price_total);
    equipMap.set(row.equipment_name, cur);
  }
  const topEquipment = Array.from(equipMap.entries())
    .map(([name, v]) => ({ name, quantity: Math.round(v.quantity), amount: Math.round(v.amount) }))
    .sort((a, b) => b.quantity - a.quantity)
    .slice(0, 10);

  const PAY_LABEL: Record<string, string> = { silver: "游戏银币", balance: "会员储值" };
  const paySplit = Array.from(payMap.entries())
    .map(([method, v]) => ({
      method: PAY_LABEL[method] ?? method,
      amount: Math.round(v.amount),
      count: v.count,
    }))
    .sort((a, b) => b.amount - a.amount);

  return {
    members: {
      total: memberCountRes.count ?? 0,
      newToday: newTodayRes.count ?? 0,
      new7d: new7dRes.count ?? 0,
      new30d: new30dRes.count ?? 0,
      active: activeMemberSet.size,
    },
    sales: {
      orderCount: ordersRes.data?.length ?? 0,
      gmv: Math.round(gmv),
      cost: Math.round(cost),
      promoCost: Math.round(promoNet),
      profit: Math.round(gmv - cost - promoNet), // 毛利扣除推广奖励支出（3% 推广成本）
      silverAmount: Math.round(silverAmount),
      balanceAmount: Math.round(balanceAmount),
      pendingCount: pendingRes.count ?? 0,
      today: Math.round(todaySales),
      last7d: Math.round(last7),
      last30d: Math.round(last30),
    },
    wallet: {
      totalRecharge: Math.round(totalRecharge),
      totalConsume: Math.round(totalConsume),
      totalBalance: Math.round(totalBalance),
      totalCreditLimit: Math.round(totalCreditLimit),
    },
    recycle: {
      count: recycleRes.data?.length ?? 0,
      total: Math.round(recycleTotal),
      pendingCount: recyclePendingRes.count ?? 0,
      pendingTotal: Math.round(recyclePendingTotal),
      confirmedCount: recycleConfirmedCount,
      doneCount: recycleDoneCount,
      doneTotal: Math.round(recycleDoneTotal),
    },
    trend,
    paySplit,
    levelDist,
    topEquipment,
    tips,
    topRecharge,
    topConsume,
    topTipper,
    topTipped,
    topPromoter,
    topRecruiter,
  };
}

/* ---------------- 热销装备（公开，供配装背包装备推荐） ---------------- */

export interface HotEquipment {
  equipmentId: number;
  name: string;
  quantity: number;
}

/**
 * 热销装备 Top N：按有效订单明细（order_items status=active）聚合 equipment_id 的销量排序。
 * 供配装编辑器背包装备快速推荐区使用（前台可访问，不含任何成本/售价信息）。
 */
export async function getHotEquipment(limit = 10): Promise<HotEquipment[]> {
  const supabase = getSupabase();
  const { data, error } = await supabase
    .from("order_items")
    .select("equipment_id, equipment_name, quantity")
    .eq("status", "active")
    .limit(10000);
  if (error) throw new Error(`读取热销装备失败: ${error.message}`);

  const map = new Map<number, { name: string; quantity: number }>();
  for (const r of data ?? []) {
    const row = r as { equipment_id: number; equipment_name: string; quantity: unknown };
    const cur = map.get(row.equipment_id) ?? { name: row.equipment_name, quantity: 0 };
    cur.quantity += num(row.quantity);
    map.set(row.equipment_id, cur);
  }
  return Array.from(map.entries())
    .map(([equipmentId, v]) => ({ equipmentId, name: v.name, quantity: Math.round(v.quantity) }))
    .filter((e) => e.equipmentId > 0)
    .sort((a, b) => b.quantity - a.quantity)
    .slice(0, limit);
}
