import "server-only";

import { listEnabledBannedWords, BannedWordRow } from "@/lib/data/content";
import { CONTENT_RULES } from "./banned-words-seed";

export { LOADOUT_AGREEMENT_TEXT } from "./agreement";

export interface ContentViolation {
  /** rule=结构化规则 / word=词库命中 */
  type: "rule" | "word";
  /** 规则 key 或命中的词 */
  value: string;
  label: string;
  hint: string;
}

export interface ContentCheckResult {
  ok: boolean;
  violations: ContentViolation[];
}

/** 归一化：小写 + 全角转半角 + 去零宽字符与不可见空白（绕过检测的常用手法一并抵消） */
export function normalizeText(text: string): string {
  return text
    .toLowerCase()
    .replace(/[\u200b-\u200f\u2060\ufeff]/g, "")
    .replace(/[\uff01-\uff5e]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/[\s\u3000]+/g, "");
}

/** 句子切分：以中英文标点/换行收尾（保留分隔符），用于「整句屏蔽」 */
const SENTENCE_SPLIT = /(?<=[，。！？；：、,.!?;:\n\r])/u;
const TRAILING_SEP = /[，。！？；：、,.!?;:\n\r\s]+$/u;

async function loadMatcher() {
  const words = await listEnabledBannedWords();
  const wordRows = words
    .map((row) => ({ row, norm: normalizeText(row.word) }))
    .filter((w) => w.norm.length > 0)
    // 长词优先，避免短词先命中导致屏蔽信息不准确
    .sort((a, b) => b.norm.length - a.norm.length);

  /** 在归一化文本里找首个命中（结构化规则 → 词库） */
  const match = (norm: string): ContentViolation | null => {
    for (const rule of CONTENT_RULES) {
      const m = norm.match(rule.pattern);
      if (m) return { type: "rule", value: m[0].slice(0, 32), label: rule.label, hint: rule.hint };
    }
    for (const w of wordRows) {
      if (norm.includes(w.norm)) {
        return { type: "word", value: w.row.word, label: `${w.row.category}违禁词`, hint: `包含违禁词「${w.row.word}」` };
      }
    }
    return null;
  };

  return { match, wordCount: words.length };
}

/**
 * 内容审核（只读判定）：名称与简介中的违规项清单。
 * 用于后台 AI 巡查与人工复核展示；前台保存走 maskContent（整句屏蔽后放行）。
 */
export async function checkContent(fields: { name: string; description?: string }): Promise<ContentCheckResult> {
  const { match } = await loadMatcher();
  const violations: ContentViolation[] = [];
  const seen = new Set<string>();
  for (const text of [fields.name || "", fields.description || ""]) {
    for (const seg of text.split(SENTENCE_SPLIT)) {
      const body = seg.replace(TRAILING_SEP, "");
      if (!body) continue;
      const hit = match(normalizeText(body));
      if (hit && !seen.has(hit.value)) {
        seen.add(hit.value);
        violations.push(hit);
      }
    }
  }
  return { ok: violations.length === 0, violations };
}

export interface MaskHit {
  type: "rule" | "word";
  /** 规则 key 或命中的词（用于后台留痕与提示归因，不在前台回显明文） */
  value: string;
  label: string;
}

export interface MaskResult {
  name: string;
  description: string;
  hits: MaskHit[];
}

/**
 * 内容脱敏：命中违禁词/违规规则时，「包含该词的一整句话」整体替换为等长 * 号，
 * 其余内容保留 —— 保存放行（不再阻断），由调用方提示「已屏蔽相关词汇」。
 */
/**
 * 删除命中违禁规则的整句（以 。！？\n 为界），返回清洗后正文 + 命中记录。
 * 用于 AI 润色输出后处理：命中句直接删除而非替换为 *，保持文案可读性。
 */
export async function removeViolationSentences(input: {
  description?: string | null;
  name?: string | null;
  tags?: string[];
  equipmentNames?: string[];
}): Promise<{ description: string; name: string; tags: string[]; equipmentNames: string[]; hits: MaskHit[] }> {
  const { match } = await loadMatcher();
  const desc = String(input.description ?? "");
  const name = String(input.name ?? "");
  const tags = Array.isArray(input.tags) ? input.tags : [];
  const equipmentNames = Array.isArray(input.equipmentNames) ? input.equipmentNames : [];
  const hits: MaskHit[] = [];
  const splitSentences = (t: string) => t.split(SENTENCE_SPLIT);
  const filterSentences = (t: string): string => {
    if (!t) return t;
    const kept: string[] = [];
    for (const seg of splitSentences(t)) {
      const body = seg.replace(TRAILING_SEP, "");
      if (!body) { kept.push(seg); continue; }
      const hit = match(normalizeText(body));
      if (hit) {
        hits.push({ type: hit.type, value: hit.value, label: hit.label });
      } else {
        kept.push(seg);
      }
    }
    return kept.join("");
  };
  const cleanedDesc = filterSentences(desc);
  const cleanedName = filterSentences(name);
  const cleanedTags = tags.filter((t) => {
    const hit = match(normalizeText(t));
    if (hit) { hits.push({ type: hit.type, value: hit.value, label: hit.label }); return false; }
    return true;
  });
  const cleanedEquip = equipmentNames.filter((n) => {
    const hit = match(normalizeText(n));
    if (hit) { hits.push({ type: hit.type, value: hit.value, label: hit.label }); return false; }
    return true;
  });
  return { description: cleanedDesc, name: cleanedName, tags: cleanedTags, equipmentNames: cleanedEquip, hits };
}

export async function maskContent(fields: { name?: string; description?: string }): Promise<MaskResult> {
  const { match } = await loadMatcher();
  const hits: MaskHit[] = [];

  const maskField = (text: string): string => {
    if (!text) return text;
    let out = "";
    for (const seg of text.split(SENTENCE_SPLIT)) {
      const body = seg.replace(TRAILING_SEP, "");
      if (!body) {
        out += seg;
        continue;
      }
      const hit = match(normalizeText(body));
      if (hit) {
        hits.push({ type: hit.type, value: hit.value, label: hit.label });
        out += "*".repeat(body.length) + seg.slice(body.length);
      } else {
        out += seg;
      }
    }
    return out;
  };

  return {
    name: maskField(fields.name ?? ""),
    description: maskField(fields.description ?? ""),
    hits,
  };
}
