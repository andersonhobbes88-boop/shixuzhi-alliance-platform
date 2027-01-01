import { searchNames } from "@/lib/catalog/lookup";
// 口语化采购文本的确定性匹配（LLM 失败时的兜底，也是解析结果校验的依据）
import type { Equipment, EquipmentLevel } from "@/lib/calc/types";
import { EQUIPMENT_LEVELS } from "@/lib/calc/types";

export interface ParsedOrderItem {
  equipmentId?: number;
  equipmentName: string;
  /** 明确说出的具体档位（如 T5.1）；与 pLevel 同时存在时以 level 为准 */
  level?: EquipmentLevel;
  /** P 级（平级）说法，如 P6/平6/6级装备，尚未落到具体 T 档 */
  pLevel?: number;
  /** level 是否为用户明确指定（P 级自动匹配得到的档位不算显式） */
  levelExplicit?: boolean;
  /** 自动配档/待确认的说明，供前端展示 */
  note?: string;
  quantity: number;
  confidence: "high" | "low";
  candidates?: number[];
}

const CN_P_NUM: Record<string, number> = {
  四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10,
};

function parsePNum(token: string): number | null {
  if (/^(10|[4-9])$/.test(token)) return Number(token);
  return CN_P_NUM[token] ?? null;
}

/**
 * P 级（同档等级）候选档位：Pn = 主档+小档，覆盖装备表 T4 至 T8 的合法档位（小档 0~4）。
 * 例：P6 → T4.2/T5.1/T6.0；P7 → T4.3/T5.2/T6.1。
 * 自动匹配时需再排除 .0（不销售）与 notReady，并取价格最低档。
 */
export function pLevelCandidates(pLevel: number): EquipmentLevel[] {
  return EQUIPMENT_LEVELS.filter(level => {
    const [major, minor] = level.slice(1).split(".").map(Number);
    return major >= 4 && major + minor === pLevel;
  });
}

/**
 * 提取 P 级说法：P6 / p6 / 平6 / 平六 / 6级装备 / 六级装备。
 * 必须先于 extractLevel 调用，避免「6级」里的 6 被误抓成 T6.0。
 */
export function extractPLevel(text: string): { pLevel?: number; rest: string } {
  const re = /(?:p\s*|平\s*)(10|[4-9]|十|[四五六七八九])(?![\d.])|(?<![\d.tTpP平])(10|[4-9]|十|[四五六七八九])\s*级/i;
  const m = text.match(re);
  if (!m) return { rest: text };
  const token = m[1] ?? m[2] ?? "";
  const p = parsePNum(token);
  if (p === null) return { rest: text };
  return {
    pLevel: p,
    rest: (text.slice(0, m.index) + " " + text.slice((m.index ?? 0) + m[0].length)).trim(),
  };
}

const TIER_ALIASES: Record<string, EquipmentLevel> = (() => {
  const m: Record<string, EquipmentLevel> = {};
  for (const lvl of EQUIPMENT_LEVELS) m[lvl.toLowerCase()] = lvl;
  // 常见口语写法
  Object.assign(m, {
    t4: "T4.0", t5: "T5.0", t6: "T6.0", t7: "T7.0", t8: "T8.0",
    "4t": "T4.0", "5t": "T5.0", "6t": "T6.0", "7t": "T7.0", "8t": "T8.0",
    t40: "T4.0", t50: "T5.0", t60: "T6.0", t70: "T7.0", t80: "T8.0",
    4.0: "T4.0", 5.0: "T5.0", 6.0: "T6.0", 7.0: "T7.0", 8.0: "T8.0",
    "4.1": "T4.1", "4.2": "T4.2", "4.3": "T4.3", "4.4": "T4.4",
    "5.1": "T5.1", "5.2": "T5.2", "5.3": "T5.3", "5.4": "T5.4",
    "6.1": "T6.1", "6.2": "T6.2", "6.3": "T6.3", "6.4": "T6.4",
    "7.1": "T7.1", "7.2": "T7.2", "7.3": "T7.3", "7.4": "T7.4",
    "8.1": "T8.1", "8.2": "T8.2", "8.3": "T8.3", "8.4": "T8.4",
  });
  return m;
})();

/** 从一段文本中提取第一个出现的具体档位（如「t6.2」「6.2」「T6」），返回等级与移除等级后的文本。
 *  「6级装备」属 P 级说法，由 extractPLevel 先处理；此处排除数字后紧跟「级」的情况。 */
export function extractLevel(text: string): { level?: EquipmentLevel; rest: string } {
  // 件数不能被当作 T 档。保留原有 T6、6.1、T6.1 写法。
  const re = /(?<![\d.])(?:t\s*([2-8](?:\.[0-4])?)|([2-8]\.[0-4]))(?![\d.])/i;
  const m = text.match(re);
  if (!m) return { rest: text };
  const key = (m[1] ?? m[2] ?? "").toLowerCase();
  const withT = `t${key}`;
  const level = TIER_ALIASES[withT] ?? TIER_ALIASES[key];
  if (!level) return { rest: text };
  return { level, rest: (text.slice(0, m.index) + " " + text.slice((m.index ?? 0) + m[0].length)).trim() };
}

const CN_NUM: Record<string, number> = {
  一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10,
};

/** 提取数量：阿拉伯数字或「十/两」等中文数；未识别时默认 1 */
export function extractQuantity(text: string): { quantity: number; rest: string } {
  let rest = text;
  const ar = rest.match(/(\d{1,4})\s*(?:件|个|套|把|顶|双|只)?/);
  if (ar) {
    rest = (rest.slice(0, ar.index) + " " + rest.slice((ar.index ?? 0) + ar[0].length)).trim();
    return { quantity: Math.min(9999, Number(ar[1])), rest };
  }
  const cn = rest.match(/[一二两三四五六七八九十]{1,3}/);
  if (cn) {
    const token = cn[0];
    let n = 0;
    if (token === "十") n = 10;
    else if (token.startsWith("十")) n = 10 + (CN_NUM[token[1]] ?? 0);
    else if (token.endsWith("十")) n = (CN_NUM[token[0]] ?? 1) * 10;
    else if (token.includes("十")) {
      const [a, b] = token.split("十");
      n = (CN_NUM[a] ?? 1) * 10 + (CN_NUM[b] ?? 0);
    } else n = CN_NUM[token[0]] ?? 1;
    rest = (rest.slice(0, cn.index) + " " + rest.slice((cn.index ?? 0) + token.length)).trim();
    return { quantity: n, rest };
  }
  return { quantity: 1, rest };
}

function normalize(s: string): string {
  return s.replace(/[\s,，。、（）()【】\[\]"'‘’“”]/g, "").toLowerCase();
}

/** 两个字符串的编辑距离（Levenshtein，用于近似匹配 / 近音字纠偏） */
function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const prev = new Array(b.length + 1).fill(0).map((_, i) => i);
  const curr = new Array(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= b.length; j++) prev[j] = curr[j];
  }
  return prev[b.length];
}

/** 常见的同音/近音字替换，用于修正语音识别夹杂的近音错字 */
const PHONETIC_ALIASES: Record<string, string[]> = {
  鹰: ["影", "应", "英", "映", "硬"],
  影: ["鹰", "应", "英", "映"],
};
function phoneticSubstitutions(q: string): string[] {
  const out: string[] = [q];
  for (let i = 0; i < q.length; i++) {
    const variants = PHONETIC_ALIASES[q[i]];
    if (!variants) continue;
    for (const v of variants) {
      out.push(q.slice(0, i) + v + q.slice(i + 1));
    }
  }
  return out;
}

/** 装备名匹配评分：display_name / name / alias 子串包含 */
export function matchEquipment(
  query: string,
  equipment: Equipment[],
): { equipment?: Equipment; candidates: Equipment[]; confidence: "high" | "low" } {
  const q = normalize(query);
  if (!q) return { candidates: [], confidence: "low" };
  // 生成近音替换后的候选查询，补足语音识别夹杂的近音错字
  const qVariants = phoneticSubstitutions(q);
  const scored: { e: Equipment; score: number }[] = [];
  for (const e of equipment) {
    const names = searchNames(e).map(normalize);
    let best = 0;
    for (const n of names) {
      if (!n) continue;
      for (const cand of qVariants) {
        if (n === cand) best = Math.max(best, 100);
        else if (n.includes(cand)) best = Math.max(best, 60 + Math.max(2, Math.min(8, cand.length)));
        else if (cand.includes(n)) best = Math.max(best, 60 + Math.max(2, Math.min(8, n.length)));
        else {
          // 编辑距离近似（近音/漏字纠偏）：少数字符不同也算命中
          const dist = levenshtein(n, cand);
          const len = Math.max(n.length, cand.length);
          if (len >= 3 && dist <= 1) {
            best = Math.max(best, 70 + Math.round((1 - dist / len) * 20));
          } else if (len >= 4 && dist <= 2) {
            best = Math.max(best, 55 + Math.round((1 - dist / len) * 10));
          } else {
            // 简单字符重合度
            const setQ = new Set(cand);
            let common = 0;
            for (const ch of n) if (setQ.has(ch)) common += 1;
            const ratio = common / len;
            if (ratio >= 0.6) best = Math.max(best, Math.round(ratio * 40));
          }
        }
      }
    }
    if (best > 0) scored.push({ e, score: best });
  }
  scored.sort((a, b) => b.score - a.score);
  const top = scored.slice(0, 6).map((s) => s.e);
  if (scored[0] && scored[0].score >= 60 && scored[0].score !== scored[1]?.score) {
    return { equipment: scored[0].e, candidates: top, confidence: scored[0].score === 100 ? "high" : "low" };
  }
  return { candidates: top, confidence: "low" };
}

const STOPWORDS = new Set([
  "采买","打造","来","我要", "需要", "帮我", "给我", "做", "制作", "造", "买", "采购", "预定", "预订",
  "装备", "的", "和", "与", "各", "一共", "总共", "件", "个", "套", "把", "顶", "双", "只",
]);

/** 把一整段口语切成候选条目（按分隔符/行/逗号），再逐条做规则解析 */
export function ruleBasedParse(text: string, equipment: Equipment[]): ParsedOrderItem[] {
  const segments = text
    .split(/[\n;；。]|(?:\s*[,，、]\s*)|\s+和\s+|\s*与\s*|\s*还有\s*|\s*以及\s*/)
    .map((s) => s.trim())
    .filter(Boolean);
  const items: ParsedOrderItem[] = [];
  for (let seg of segments) {

    // 先抽 P 级（P6/平6/6级），避免数字被具体档位/数量误捕
    const { pLevel, rest: r0 } = extractPLevel(seg);
    const { level, rest: r1 } = extractLevel(r0);
    const { quantity, rest: r2 } = extractQuantity(r1);
    let clean = r2;
    for (const w of STOPWORDS) clean=clean.split(w).join(" ");
    const nameText = clean.replace(/\s+/g, " ").trim();
    if (!nameText) continue;
    const m = matchEquipment(nameText, equipment);
    items.push({
      equipmentId: m.equipment?.id,
      equipmentName: m.equipment?.display_name ?? nameText,
      level,
      levelExplicit: Boolean(level),
      pLevel: level ? undefined : pLevel,
      quantity,
      confidence: m.equipment ? m.confidence : "low",
      candidates: m.candidates.map((e) => e.id),
    });
  }
  return items;
}
