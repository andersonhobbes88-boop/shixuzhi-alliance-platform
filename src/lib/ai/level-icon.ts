import "server-only";
import { ImageGenerationClient, Config, HeaderUtils } from "coze-coding-dev-sdk";
import type { NextRequest } from "next/server";

/**
 * 会员等级图标自动生成。
 * 按等级名称映射徽章中心图案（锻造/商贸/管理/贵金属等意象自适应），
 * 统一圆形公会徽章风格，生图后 sharp 压缩为 256×256 WebP data URI 落库 member_levels.icon_url。
 */

// 等级名 → 徽章中心图案（按关键字匹配，未命中走兜底星徽）
const MOTIFS: Array<[RegExp, string]> = [
  [/制造|锻造|铁匠|工坊|盟/, "交叉的锻造锤与扳手，辅以小齿轮点缀"],
  [/供|商|贸|货|集市|交易/, "鼓胀的麻布货袋与黄铜天平，缀有少量金币"],
  [/核心|管理|会长|总管|执政/, "厚重盾牌中央镶嵌发光的齿轮核心"],
  [/钻石|钻/, "多切面璀璨钻石"],
  [/至尊|至高|王|皇|帝/, "鎏金王冠与交叉权杖"],
  [/金|金牌/, "金色王冠"],
  [/银/, "银质奖章环绕月桂枝"],
  [/铜/, "铜质圆形奖章垂挂缎带"],
  [/入门|新|见习|学徒|青/, "嫩绿新芽与初升朝阳"],
];

export function buildLevelIconPrompt(name: string): string {
  const motif = MOTIFS.find(([re]) => re.test(name))?.[1] ?? "金色五角星徽记";
  return [
    `游戏公会会员等级徽章图标，徽章主题：「${name}」。`,
    `圆形徽章，扁平矢量插画风格，厚实金属描边圆环，中心图案为${motif}。`,
    "深蓝黑色纯色背景，金属质感高光，配色沉稳大气，构图居中饱满，无任何文字，无水印，适合小尺寸图标显示。",
  ].join("");
}

/** 生成等级图标 data URI（256×256 WebP，约 10~30KB）；失败抛错，由调用方决定是否降级 */
export async function generateLevelIconDataUri(req: NextRequest, name: string): Promise<string> {
  const client = new ImageGenerationClient(
    new Config({ timeout: 120000 }),
    HeaderUtils.extractForwardHeaders(req.headers),
  );
  const resp = await client.generate({
    prompt: buildLevelIconPrompt(name),
    size: "2K",
    responseFormat: "b64_json",
    watermark: false,
  });
  const helper = client.getResponseHelper(resp);
  if (!helper.success || !helper.imageB64List.length) {
    throw new Error(helper.errorMessages[0] || "等级图标生成失败");
  }
  const sharp = (await import("sharp")).default;
  const webp = await sharp(Buffer.from(helper.imageB64List[0], "base64"))
    .resize(256, 256, { fit: "cover", position: "centre" })
    .webp({ quality: 82 })
    .toBuffer();
  return `data:image/webp;base64,${webp.toString("base64")}`;
}
