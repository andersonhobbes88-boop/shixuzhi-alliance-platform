import "server-only";

import type { NextRequest } from "next/server";
import { runVisionJson, extractJson } from "./vision";

export interface SuggestedWord {
  word: string;
  reason: string;
}

const SYSTEM = [
  "你是中文互联网内容安全词库运营专家，熟悉各大游戏社区与平台的内容审核实践。",
  "任务：按指定分类补充「违禁词/敏感词」候选，用于游戏公会配装社区的内容过滤词库。",
  "要求：",
  "1) 输出常见写法及其谐音、拼音缩写、全拼、数字/字母替换（如 威信/薇信/v信、沙比/shab、加V/jiav）；",
  "2) 若给出「关注方向」，必须以它为核心展开，围绕该方向穷举写法与变体，不要再泛泛覆盖其他方向；未给出时再覆盖站外引流（群号、公众号、二维码）、游戏外交易（金币/账号买卖、代练、代充折扣）、外挂脚本、各国货币与现金支付表述、辱骂、色情赌博等违规方向；",
  "3) 不输出单个汉字、不要过于宽泛易误伤的普通词；词长 2~12 字；",
  "4) 不要与「已存在词」重复（含大小写与全半角差异）；",
  '5) 只输出 JSON 数组，格式：[{"word":"词","reason":"为什么需要屏蔽"}]，数量 25~40 个。',
].join("\n");

/** AI 辅助补全违禁词候选（不直接入库，由管理员勾选后添加） */
export async function suggestBannedWords(
  req: NextRequest,
  opts: { category: string; keywords?: string; existing: string[] },
): Promise<SuggestedWord[]> {
  const existing = opts.existing.slice(0, 400).join("、");
  const userPayload = [
    `目标分类：${opts.category || "综合（违规引流/交易/辱骂/色情赌博等）"}`,
    opts.keywords ? `关注方向：${opts.keywords}` : "",
    `已存在词（不要重复）：${existing || "（暂无）"}`,
  ]
    .filter(Boolean)
    .join("\n");

  let raw = "";
  try {
    raw = await runVisionJson(
      req,
      [
        { role: "system", content: SYSTEM },
        { role: "user", content: userPayload },
      ],
      { temperature: 0.6, timeout: 120000 },
    );
  } catch {
    return [];
  }

  const parsed = extractJson(raw);
  if (!Array.isArray(parsed)) return [];
  const has = new Set(opts.existing.map((w) => w.trim().toLowerCase()));
  const out: SuggestedWord[] = [];
  const seen = new Set<string>();
  for (const item of parsed) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    const word = String(obj.word ?? "").trim().slice(0, 32);
    if (!word || word.length < 2 || has.has(word.toLowerCase()) || seen.has(word.toLowerCase())) continue;
    seen.add(word.toLowerCase());
    out.push({ word, reason: String(obj.reason ?? "").slice(0, 120) });
  }
  return out.slice(0, 60);
}
