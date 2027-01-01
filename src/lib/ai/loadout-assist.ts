import "server-only";

import type { NextRequest } from "next/server";
import { runVisionJson, extractJson } from "./vision";
import { maskContent, removeViolationSentences } from "@/lib/content/content-filter";

/**
 * 配装方案的 AI 辅助：
 * 1) 简介润色（单方案限次，输出需通过内容规则校验）
 * 2) 后台共享攻略巡查（输出风险等级 + 报告）
 */

export interface PolishResult {
  ok: boolean;
  description?: string;
  reason?: string;
}

const POLISH_SYSTEM = [
  "你是游戏公会装备配装方案的文案编辑。",
  "你的任务是**仅在用户原文基础上做语言润色**——让语句更通顺、表达更清晰，但绝不改变原意、不额外补充内容。",
  "硬性要求：",
  "1) **忠于原文**：只优化措辞和语序，不添加用户没提到的玩法、场景、装备效果、数值等内容；用户没写的东西你不能编造；",
  "2) 只输出润色后的正文，不要标题、不要序号列表、不要引号、不要 markdown 语法；",
  "3) 中文，120~500 字，语气务实，不要夸张营销词；",
  "4) 严禁出现网址、二维码、微信号/QQ/群号/手机号等联系方式；",
  "5) 严禁出现货币与支付信息（人民币/美元/现金/转账/微信支付等）、买卖账号或金币、代练、外挂/脚本、折扣充值等交易与违规内容；",
  "6) 不得编造用户没提到的具体数值价格、游戏玩法、适配场景、装备效果；不确定的内容用『视材料市价』等中性表述。",
].join("\n");

/** 简介润色：返回正文；输出含违规内容时返回失败原因（由调用方提示重试） */
export async function polishDescription(
  req: NextRequest,
  input: { name: string; description: string; items: string[] },
): Promise<PolishResult> {
  const userPayload = [
    `方案名称：${input.name || "（未命名）"}`,
    `装备构成：${input.items.length > 0 ? input.items.join("、") : "（未选择装备）"}`,
    `现有思路：${input.description || "（暂无，请根据装备构成撰写）"}`,
  ].join("\n");

  let raw = "";
  try {
    raw = await runVisionJson(
      req,
      [
        { role: "system", content: POLISH_SYSTEM },
        { role: "user", content: userPayload },
      ],
      { temperature: 0.7, timeout: 90000 },
    );
  } catch {
    return { ok: false, reason: "AI 服务繁忙，请稍后重试" };
  }

  const text = raw.replace(/^["'\u201c\u201d\s]+|["'\u201c\u201d\s]+$/g, "").trim();
  if (!text) return { ok: false, reason: "AI 未返回内容，请重试" };
  // 用「删除命中句」而非整体拒绝：AI 输出里偶有违规句时直接删除该句，保留其余正文
  const cleaned = await removeViolationSentences({ description: text });
  const finalText = cleaned.description.trim();
  if (!finalText) return { ok: false, reason: "AI 生成内容全部为违规句，已清除，请重试" };
  const out = finalText.length > 600 ? finalText.slice(0, 600) : finalText;
  return { ok: true, description: out };
}

export type ReviewLevel = "safe" | "risky" | "violation";

export interface GuideReviewResult {
  result: ReviewLevel;
  summary: string;
  issues: string[];
  advice: string;
}

const REVIEW_SYSTEM = [
  "你是游戏社区内容安全巡查员，负责审核玩家分享的『配装方案』帖子是否违规。",
  "重点排查：广告与站外引流（网址、二维码、群号、联系方式）、游戏外交易（账号/金币买卖、代练代打、代充折扣、RMT）、外挂脚本、辱骂与人身攻击、违法政治与暴恐、色情低俗、赌博毒品、金融诈骗（转账返利、刷单、虚拟币）、各国货币与现金交易表述。",
  "仅讨论游戏配装、装备档位、打法与副本策略，且无任何广告与引流 → safe。",
  "存在轻度可疑表述（如暗示交易、含糊联系方式）→ risky。",
  "明确出现上述违规内容 → violation。",
  '只输出 JSON，不要多余文字，格式：{"result":"safe|risky|violation","summary":"一句话结论","issues":["具体问题点"],"advice":"处理建议"}',
].join("\n");

/** 单帖巡查：返回结构化风险报告 */
export async function reviewLoadoutContent(
  req: NextRequest,
  input: { name: string; description: string; items: string[]; tags: string[] },
): Promise<GuideReviewResult | null> {
  const userPayload = [
    `标题：${input.name}`,
    `用途标签：${input.tags.join("、") || "（无）"}`,
    `装备构成：${input.items.join("、") || "（无）"}`,
    `正文：${input.description || "（无正文）"}`,
  ].join("\n");

  let raw = "";
  try {
    raw = await runVisionJson(
      req,
      [
        { role: "system", content: REVIEW_SYSTEM },
        { role: "user", content: userPayload },
      ],
      { temperature: 0.1, timeout: 90000 },
    );
  } catch {
    return null;
  }

  const parsed = extractJson(raw);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const obj = parsed as Record<string, unknown>;
  const level = obj.result;
  const result: ReviewLevel = level === "violation" ? "violation" : level === "risky" ? "risky" : "safe";
  const issues = Array.isArray(obj.issues) ? (obj.issues as unknown[]).map((i) => String(i)).slice(0, 8) : [];
  return {
    result,
    summary: String(obj.summary ?? "").slice(0, 200),
    issues,
    advice: String(obj.advice ?? "").slice(0, 300),
  };
}
