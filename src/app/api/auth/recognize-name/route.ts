import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { checkRateLimit } from "@/lib/auth/rate-limit";
import { LLMClient, Config, HeaderUtils } from "coze-coding-dev-sdk";
import { compressDataUri } from "@/lib/image/tinify";
import { rejectCrossOriginRequest } from "@/lib/auth/request-security";
import {
  NAME_VISION_MODEL,
  buildNamePlatePrompt,
  parseNamePlates,
} from "@/lib/ai/name-vision";

export const runtime = "nodejs";

const bodySchema = z.object({
  image: z.string().min(32).max(2_400_000), // data URI（客户端已压缩）
});

function clientIp(request: NextRequest): string {
  const xf = request.headers.get("x-forwarded-for");
  if (xf) return xf.split(",")[0].trim();
  return request.headers.get("x-real-ip") ?? "unknown";
}

export async function POST(request: NextRequest) {
  const originError = rejectCrossOriginRequest(request);
  if (originError) return originError;
  if(request.headers.get("x-recognition-consent")!=="once")return NextResponse.json({error:"请先确认本次识别授权"},{status:403})
  // 注册前公开接口：按 IP 限流，防刷 AI 额度（10 次 / 10 分钟）
  const ip = clientIp(request);
  const rl = checkRateLimit(`name-recog:${ip}`, {
    windowMs: 10 * 60 * 1000,
    max: 10,
    blockMs: 10 * 60 * 1000,
  });
  if (!rl.allowed) {
    return NextResponse.json(
      {
        error: `识别请求过于频繁，请约 ${Math.ceil(rl.retryAfterSec / 60)} 分钟后再试`,
      },
      { status: 429 },
    );
  }

  const body = await request.json().catch(() => null);
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "参数不合法" }, { status: 400 });
  }

  let dataUri = parsed.data.image;
  if (!/^data:image\/(png|jpe?g|webp);base64,/.test(dataUri)) {
    return NextResponse.json({ error: "仅支持 PNG/JPG/WebP 图片" }, { status: 400 });
  }

  try {
    try {
      const compressed = await compressDataUri(dataUri);
      if (compressed.dataUri) dataUri = compressed.dataUri;
    } catch {
      // 压缩失败不阻塞，直接用原图
    }

    const config = new Config({ timeout: 45000 });
    const forwardHeaders = HeaderUtils.extractForwardHeaders(request.headers);
    const client = new LLMClient(config, forwardHeaders);

    const stream = client.stream(
      [
        { role: "system", content: buildNamePlatePrompt() },
        {
          role: "user",
          content: [
            {
              type: "text",
              text: "识别这张游戏截图中所有玩家名牌，按规则输出 JSON 数组。",
            },
            { type: "image_url", image_url: { url: dataUri } },
          ],
        },
      ],
      { model: NAME_VISION_MODEL, thinking: "disabled", temperature: 0 },
    );

    let text = "";
    for await (const chunk of stream) {
      if (chunk.content) text += chunk.content.toString();
    }

    const candidates = parseNamePlates(text.trim());
    if (candidates.length === 0) {
      return NextResponse.json(
        { error: "未识别到玩家名牌，请换一张能看清名字的截图，或手动输入用户名" },
        { status: 422 },
      );
    }

    return NextResponse.json({ data: { candidates } });
  } catch (err) {
    console.error("[recognize-name] failed:", err);
    return NextResponse.json(
      { error: "识别失败，请稍后重试或手动输入用户名" },
      { status: 500 },
    );
  }
}
