import "server-only";
import { getSupabase } from "@/storage/database/supabase-client";

export type MemberLevel = {
  id: number;
  name: string;
  markup: number;
  creditLimit: number;
  sortOrder: number;
  active: boolean;
  rechargeThreshold: number;
  consumeThreshold: number;
  inPromotion: boolean;
};

function num(v: unknown): number {
  return typeof v === "number" ? v : Number(v ?? 0) || 0;
}

/**
 * 级别度量：加成率越低 = 售价越优惠 = 级别越高（定价事实，业务单调）。
 * 刻意不用 sort_order 判断级别——它仅是后台列表显示顺序，可被拖拽成「高级在前」，
 * 按它比较会把低级档当成「晋升目标」，导致手动设置的高档在下次登录时被打回；
 * 也不用阈值和推导——product 手填的「或」阈值可能交叉（如铜牌储值阈值很低拉高总分）。
 * markup 相同的平级档 rank 相同、严格大于不覆盖 → 候选间互不顶替。
 */
function levelRank(l: MemberLevel): number {
  return -l.markup;
}

async function listActiveLevels(): Promise<MemberLevel[]> {
  const { data } = await getSupabase()
    .from("member_levels")
    .select("id,name,markup,credit_limit,sort_order,active,recharge_threshold,consume_threshold,in_promotion")
    .eq("active", true)
    .order("sort_order", { ascending: true });
  return (data ?? []).map((r) => ({
    id: r.id,
    name: r.name,
    markup: num(r.markup),
    creditLimit: num(r.credit_limit),
    sortOrder: num(r.sort_order),
    active: !!r.active,
    rechargeThreshold: num(r.recharge_threshold),
    consumeThreshold: num(r.consume_threshold),
    inPromotion: !!r.in_promotion,
  }));
}

async function resolveEffectiveLevel(
  levels: MemberLevel[],
  memberId: number
): Promise<MemberLevel> {
  // 标签已剥离等级联动：等级 = 「当前等级（手动指定档或历史档）为种子，只升不降」+「阈值达标自动晋升」
  // 手动指定仅设定基准档，不阻断自动晋升（达标更高档依旧向上顶）
  const base = levels[0];
  const { data: m } = await getSupabase()
    .from("members")
    .select("level_id,level_manual")
    .eq("id", memberId)
    .maybeSingle();

  const current = levels.find((l) => l.id === (m?.level_id as number | null));
  // 始终以当前等级为种子（保留手动档/已晋升档，不降级），只靠阈值向上晋升
  let best: MemberLevel | undefined = m?.level_manual || current ? current : undefined;

  // 自动晋升只看「纳入晋升体系」的档位（in_promotion），核心管理员等不参与自动晋升
  const { data: tx } = await getSupabase().from("member_transactions").select("type,amount").eq("member_id", memberId);
  let cumRecharge = 0;
  let cumConsume = 0;
  for (const t of tx ?? []) {
    const amt = num(t.amount);
    if (t.type === "recharge" && amt > 0) cumRecharge += amt;
    else if (t.type === "consume") cumConsume += Math.abs(amt);
  }
  for (const lv of levels) {
    if (!lv.inPromotion) continue; // 未纳入晋升体系的档位（如核心管理员）不参与自动晋升
    const hit = (lv.rechargeThreshold > 0 && cumRecharge >= lv.rechargeThreshold) || (lv.consumeThreshold > 0 && cumConsume >= lv.consumeThreshold);
    // 命中的候选档中取级别最高者。级别度量=阈值和（越高越难达到=越高），
    // 不用 sort_order——它只是后台列表显示顺序，可被拖成「高级在前」导致级别比较反向
    if (hit && (!best || levelRank(lv) > levelRank(best))) best = lv;
  }
  return best ?? base;
}

/**
 * 同步会员当前生效等级：按累计储值/消费阈值自动晋升，只升不降。
 * 管理员手动指定（level_manual=true）= 设置当前基准档：不触发降级（与普通档一致只升不降），
 * 但储值/消费达标更高档时依旧自动晋升——手动指定不阻断晋升体系。
 */
export async function syncMemberLevel(memberId: number): Promise<void> {
  const levels = await listActiveLevels();
  if (!levels.length) return;
  const eff = await resolveEffectiveLevel(levels, memberId);
  const { data: m } = await getSupabase().from("members").select("level_id,level_manual").eq("id", memberId).maybeSingle();
  if (!m) return;
  const current = levels.find((l) => l.id === (m.level_id as number | null));
  // 只升不降：按级别度量（阈值和）比较，而非 sort_order（显示顺序与级别无关）
  if (current && levelRank(eff) < levelRank(current)) return;
  if ((m.level_id as number | null) !== eff.id) {
    await getSupabase().from("members").update({ level_id: eff.id, updated_at: new Date().toISOString() }).eq("id", memberId);
  }
}