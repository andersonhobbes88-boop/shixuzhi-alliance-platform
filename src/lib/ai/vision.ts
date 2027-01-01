import "server-only";
import { LLMClient, Config, HeaderUtils } from "coze-coding-dev-sdk";
import type { NextRequest } from "next/server";

export type ContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string; detail?: "high" | "low" } };

export interface VisionMessage {
  role: "system" | "user";
  content: string | ContentPart[];
}

/**
 * 统一的后台多模态 LLM 调用（材料库/装备库 AI 识别补全）。
 * 不流式：识别需要一次性拿到结构化 JSON。
 * 该能力按需求不限制图片数量/大小（仅由调用方保证 MIME 合法）。
 */
export async function runVisionJson(
  req: NextRequest,
  messages: VisionMessage[],
  opts: { temperature?: number; timeout?: number } = {},
): Promise<string> {
  const config = new Config({ timeout: opts.timeout ?? 120000 });
  const forwardHeaders = HeaderUtils.extractForwardHeaders(req.headers);
  const client = new LLMClient(config, forwardHeaders);
  const stream = client.stream(
    messages as Parameters<LLMClient["stream"]>[0],
    { model: "doubao-seed-2-0-pro-260215", thinking: "disabled", temperature: opts.temperature ?? 0.1 },
  );
  let text = "";
  for await (const chunk of stream) {
    if (chunk.content) text += chunk.content.toString();
  }
  return text.trim();
}

/** 从 LLM 输出中提取首个 JSON 数组或对象（容忍 ```json 包裹与前后说明文字） */
export function extractJson(raw: string): unknown {
  const cleaned = raw.replace(/```json/gi, "").replace(/```/g, "").trim();
  // 优先整体解析
  try {
    return JSON.parse(cleaned);
  } catch {
    /* continue */
  }
  // 退化为截取第一个 [ ... ] 或 { ... }
  for (const [open, close] of [
    ["[", "]"],
    ["{", "}"],
  ] as const) {
    const start = cleaned.indexOf(open);
    const end = cleaned.lastIndexOf(close);
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(cleaned.slice(start, end + 1));
      } catch {
        /* continue */
      }
    }
  }
  return null;
}

/** data URI 白名单（png/jpg/webp/gif）；不限制大小 */
export function isImageDataUri(s: unknown): s is string {
  return typeof s === "string" && /^data:image\/(png|jpe?g|webp|gif);base64,/i.test(s);
}
