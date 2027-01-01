import "server-only";

import { orderedOverlap } from "./screenshot-reader";

// 回收截图重叠区必须按顺序相接。整页相同的缓存另行处理。

/** 判定重叠所需的最少连续覆盖条数：低于该值的零散相同不算重叠 */
export const MIN_OVERLAP = 3;

/** 允许跳过新图头部最多多少条「全新条目」后再开始重叠消耗（覆盖头部夹少量新格的截屏） */
const MAX_SKIP_LEADING = 2;

/** 每个会员保留的「最近识别序列」最大长度（取尾部即可覆盖常见的截屏重叠区） */
const MAX_SEQ_LEN = 80;

/** 跨次去重的时间窗口（与识别缓存一致）：30 分钟 */
const SEQ_TTL_MS = 30 * 60 * 1000;

/** 序列条目的最小结构（route 中 RecognizedItem 的子集）；kind: raw 原材料 / semi 半成品 */
export interface SeqItem {
  material: string;
  tier: string | null;
  quantity: number;
  kind?: string;
}

/** 无档位/数量非法条目占位 key（不参与匹配，遇到即停止消耗） */
const INVALID_KEY = "\u0000invalid\u0000";

/** 有效条目的序列 key：品类|材料|档位|数量。无档位/数量非法的条目不参与匹配 */
export function sequenceKeyOf(it: SeqItem): string | null {
  if (!it.material || !it.tier || !(it.quantity > 0)) return null;
  const kind = it.kind === "semi" ? "semi" : "raw";
  return `${kind}|${it.material}|${it.tier}|${it.quantity}`;
}

/** 按尾首顺序排查重复，保留真实同品堆叠。 */
export function removeOverlappedPrefix<T extends SeqItem>(
  seq: string[],
  items: T[],
): { kept: T[]; removed: number; keys: string[] } {
  const keys = items.map((it) => sequenceKeyOf(it) ?? INVALID_KEY);

  const { start: bestStart, length: bestLen } = orderedOverlap(seq, keys, MIN_OVERLAP, MAX_SKIP_LEADING);
  if (bestLen >= MIN_OVERLAP && bestStart >= 0) {
    const kept = [...items.slice(0, bestStart), ...items.slice(bestStart + bestLen)];
    const keptKeys = [...keys.slice(0, bestStart), ...keys.slice(bestStart + bestLen)].filter(
      (k) => k !== INVALID_KEY,
    );
    return { kept, removed: bestLen, keys: keptKeys };
  }
  return { kept: items, removed: 0, keys: keys.filter((k) => k !== INVALID_KEY) };
}

// ---------------------------------------------------------------------------
// 会员级「最近识别序列」缓存（跨次上传去重用）
// 与识别缓存同策略：进程内 Map，30 分钟过期，按 memberId 隔离。
// ---------------------------------------------------------------------------

interface SeqEntry {
  seq: string[];
  at: number;
}

const globalStore = globalThis as unknown as {
  __recycleSeqStore?: Map<string, SeqEntry>;
};

function store(): Map<string, SeqEntry> {
  if (!globalStore.__recycleSeqStore) globalStore.__recycleSeqStore = new Map();
  return globalStore.__recycleSeqStore;
}

function prune() {
  const m = store();
  const now = Date.now();
  for (const [k, v] of m) {
    if (now - v.at > SEQ_TTL_MS) m.delete(k);
  }
}

/** 读取该会员最近一次识别的累计序列（尾部，30 分钟内有效） */
export function getRecycleSequence(memberId: number | string): string[] {
  const entry = store().get(String(memberId));
  if (!entry) return [];
  if (Date.now() - entry.at > SEQ_TTL_MS) {
    store().delete(String(memberId));
    return [];
  }
  return entry.seq;
}

/** 写入该会员最近一次识别的累计序列（自动截取尾部） */
export function setRecycleSequence(memberId: number | string, seq: string[]): void {
  prune();
  const trimmed = seq.slice(-MAX_SEQ_LEN);
  if (trimmed.length === 0) {
    store().delete(String(memberId));
    return;
  }
  store().set(String(memberId), { seq: trimmed, at: Date.now() });
}

/** 清除该会员的序列：提交回收单成功 / 用户主动清空识别结果时调用，避免后续新一批被误判重叠 */
export function clearRecycleSequence(memberId: number | string): void {
  store().delete(String(memberId));
}
