import { NextRequest, NextResponse } from "next/server";
import { prepareScreenshot } from "@/lib/ai/image-slice";
import { z } from "zod";
import { LLMClient, ASRClient, FetchClient, S3Storage, Config, HeaderUtils } from "coze-coding-dev-sdk";
import {
  getMarkupSettings,
  getMaterialMarkupMap,
  listArtifactPrices,
  listEquipment,
  listMaterialPrices,
} from "@/lib/data/pricing";
import {resolveDraft} from "@/lib/parse/supply";
import {ability,canMake} from "@/lib/house/mastery";
import {getLevel} from "@/lib/data/shop";
import { getClosedLevels, getRuleSwitches,getSemiStockTotals } from "@/lib/data/sale-admin";
import { EQUIPMENT_LEVELS, type Equipment, type EquipmentLevel } from "@/lib/calc/types";
import {
  extractPLevel,
  matchEquipment,
  ruleBasedParse,
  type ParsedOrderItem,
} from "@/lib/parse/fuzzy-match";
import { getSession } from "@/lib/auth/admin";
import { checkRateLimit, getClientIp } from "@/lib/auth/rate-limit";

export const dynamic = "force-dynamic";
export const maxDuration = 45;

// 非管理员上传文件大小上限 2MB（base64 编码后约 1.37 倍，给足余量）
const NON_ADMIN_MAX_BYTES = 2 * 1024 * 1024;
const NON_ADMIN_MAX_B64 = Math.ceil((NON_ADMIN_MAX_BYTES * 4) / 3) + 64;
// 管理员上限（截图/语音/文档）
const ADMIN_MAX_B64 = 20_000_000;

const schema = z.object({
  text: z.string().trim().max(4000).optional(),
  // 截图：data:image/...;base64,xxx（仅允许 png/jpeg/webp/gif）
  image: z
    .string()
    .startsWith("data:image/")
    .regex(/^data:image\/(png|jpe?g|webp|gif);base64,/i, "仅支持 png/jpg/webp/gif 图片")
    .optional(),
  // 语音：纯 base64（不含 data: 前缀）
  audio: z.string().max(20_000_000).optional(),
  // 文档（excel/word/pdf 等）：纯 base64（不含 data: 前缀）
  fileBase64: z.string().max(20_000_000).optional(),
  fileMime: z.string().max(200).optional(),
  fileName: z.string().max(255).optional(),
});

interface AiItem {
  name: string;
  level?: string;
  quantity?: number;
}

type ContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string; detail?: "high" | "low" } };

function buildSystemPrompt(equipment: Equipment[]): string {
  // 装备目录以「ID 全称（套装名/部位）」形式给出，控制长度
  const catalog = equipment
    .map(
      (e) =>
        `${e.id}|${e.display_name || e.name}${e.display_name && e.display_name !== e.name ? `(${e.name})` : ""}|${e.category}${e.part ? `/${e.part}` : ""}`,
    )
    .join("\n");
  return `你是游戏工会的采购录单助手。把用户提供的采购描述（文字或游戏内截图）解析成装备打造清单。

可用装备等级（level 字段只能取这些值，未带小数的如 T6 一律取 X.0）：${EQUIPMENT_LEVELS.join(", ")}
装备目录（格式：ID|全称|类别/部位）：
${catalog}

等级说法（重要）：
- 用户说「P6」「平6」「6级装备」时，指同一个装备等级 P6，候选档位是 T4.2 / T5.1 / T6.0。
- P7=T4.3/T5.2/T6.1；一般规律：Pn 对应 T4.(n-4)、T5.(n-5)、T6.(n-6) 中合法档位（P4~P10）。
- 用户只说 P 级（如「P7 的远征甲」）、没有明确说具体 T 档时，level 一律保留用户原词（如 "P7"），由系统自动比价选档，不要自己猜成某个 T 档。
- 只有用户明确说出具体档位（如 T5.1、4.3）时，level 才填该具体档位。
- 转转斧是长斧的昵称。未明示具体 T 档时只返回原有平级词。

规则：
1. 只输出 JSON，不要输出任何解释或 markdown 代码块。
2. 输出结构：{"buyerName":string|null,"items":[{"equipmentId":number|null,"name":string,"level":string|null,"quantity":number}]}
3. equipmentId 必须是目录中真实存在的 ID；防具要按部位区分（远征甲/远征鞋/远征头）。无法确定时填 null 并在 name 里写用户原词。
4. 用户没说数量时 quantity=1；没说等级时 level=null。
5. buyerName 仅在文本/截图中明确出现“给xxx/xxx要/记在xxx名下”等申请人信息时填写，否则 null。
6. 每种装备一条，不要合并。截图中若有多行装备，逐行解析，数字列要结合表头（数量/等级 T 开头）判断，不要把价格当成数量。`;
}

function pickAiItems(raw: string): { buyerName: string | null; items: AiItem[] } | null {
  try {
    const cleaned = raw.replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
    const obj = JSON.parse(cleaned) as { buyerName?: string | null; items?: AiItem[] };
    if (!Array.isArray(obj.items)) return null;
    return {
      buyerName: typeof obj.buyerName === "string" ? obj.buyerName : null,
      items: obj.items
        .filter((it) => it && typeof it.name === "string")
        .map((it) => ({
          name: String(it.name),
          level: typeof it.level === "string" ? it.level : undefined,
          quantity: Number.isFinite(Number(it.quantity)) ? Number(it.quantity) : 1,
        })),
    };
  } catch {
    return null;
  }
}

const LEVEL_SET = new Set<string>(EQUIPMENT_LEVELS);

/** 扫描整段文本中的 P 级说法及其位置（LLM 可能丢掉 level，P 级只在原文里） */
function scanPLevels(text: string): { pLevel: number; index: number }[] {
  const re = /(?:p\s*|平\s*)(10|[4-9]|十|[四五六七八九])(?![\d.])|(?<![\d.tTpP平])(10|[4-9]|十|[四五六七八九])\s*级/gi;
  const out: { pLevel: number; index: number }[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const token = m[1] ?? m[2] ?? "";
    // 「N级」分支捕获的 token 只是数字，直接映射中文/数字
    const cnMap: Record<string, number> = { 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
    const p = cnMap[token] ?? Number(token);
    if (p >= 4 && p <= 10) out.push({ pLevel: p, index: m.index });
  }
  return out;
}

/** 找装备名（原词/全称）在原文中最接近的 P 级说法；全文只有一个 P 级时直接采用 */
function nearestPLevel(text: string, nameHints: string[], all: { pLevel: number; index: number }[]): number | undefined {
  if (all.length === 0) return undefined;
  let nameIdx = -1;
  for (const hint of nameHints) {
    if (!hint) continue;
    const idx = text.indexOf(hint);
    if (idx >= 0 && (nameIdx === -1 || idx < nameIdx)) nameIdx = idx;
  }
  if (nameIdx === -1) return all.length === 1 ? all[0].pLevel : undefined;
  let best = all[0];
  let bestDist = Infinity;
  for (const p of all) {
    const d = Math.abs(p.index - nameIdx);
    if (d < bestDist) {
      bestDist = d;
      best = p;
    }
  }
  return bestDist < 12 ? best.pLevel : all.length === 1 ? all[0].pLevel : undefined;
}

/** LLM 可能把 P 级原词放进 level（如 "P7"/"平6"/"6级"）；识别后转为 pLevel 而非具体档 */
function normalizeAiLevel(raw: string): { level?: EquipmentLevel; pLevel?: number } {
  const up = raw.trim().toUpperCase();
  if (LEVEL_SET.has(up)) return { level: up as EquipmentLevel };
  const { pLevel } = extractPLevel(raw);
  if (pLevel) return { pLevel };
  return {};
}

function shapeItems(parsedItems: ParsedOrderItem[], byId: Map<number, Equipment>) {
  return parsedItems.map((it) => {
    const e = it.equipmentId ? byId.get(it.equipmentId) : undefined;
    return {
      equipmentId: it.equipmentId ?? null,
      equipmentName: it.equipmentName,
      category: e?.category ?? null,
      part: e?.part ?? null,
      level: it.level ?? null,
      pLevel: it.pLevel ?? null,
      autoMatched: it.levelExplicit === false && Boolean(it.level),
      note: it.note ?? null,
      quantity: it.quantity,
      matched: Boolean(e),
      candidates: (it.candidates ?? []).map((id) => {
        const c = byId.get(id);
        return c ? { id: c.id, name: c.display_name || c.name, category: c.category } : null;
      }).filter(Boolean),
    };
  });
}

export async function POST(request: NextRequest) {
  try {
    // AI 录单含 LLM/ASR 成本：匿名按 IP 限流（每分钟 8 次），登录用户放宽（每分钟 30 次）
    const preSession = await getSession().catch(() => null);
    const ip = getClientIp(request);
    const rl = checkRateLimit(
      preSession ? `parse:user:${preSession.id}` : `parse:ip:${ip}`,
      preSession
        ? { windowMs: 60_000, max: 30, blockMs: 30_000 }
        : { windowMs: 60_000, max: 8, blockMs: 60_000 },
    );
    if (!rl.allowed) {
      return NextResponse.json(
        { error: `操作过于频繁，请 ${rl.retryAfterSec} 秒后再试` },
        { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } },
      );
    }

    const parsed = schema.safeParse(await request.json());
    if (!parsed.success) return NextResponse.json({ error: "请输入采购内容、截图或语音" }, { status: 400 });
    let { text } = parsed.data;
    const { image, audio, fileBase64, fileMime, fileName } = parsed.data;
    if (!text && !image && !audio && !fileBase64) {
      return NextResponse.json({ error: "请输入采购内容、截图、语音或上传文件" }, { status: 400 });
    }

    // 上传大小限制：非管理员统一 2MB（按解码后字节计），管理员放宽
    const session = await getSession();
    const isAdmin = session?.role === "admin";
    // 未登录（匿名散客）仅允许文字识别；截图/语音/文档需登录后使用
    if (!session && (image || audio || fileBase64)) {
      return NextResponse.json(
        { error: "上传截图、文件与语音录入需先登录会员账号，未登录仅支持文字识别" },
        { status: 401 },
      );
    }
    const capB64 = isAdmin ? ADMIN_MAX_B64 : NON_ADMIN_MAX_B64;
    const payloads: Array<[string, string | undefined]> = [
      ["截图", image],
      ["语音", audio],
      ["文件", fileBase64],
    ];
    for (const [label, b64] of payloads) {
      if (!b64) continue;
      if (b64.length > capB64) {
        return NextResponse.json(
          {
            error: isAdmin
              ? `${label}过大，请压缩到 14MB 以内再上传`
              : `${label}不能超过 2MB，请压缩后再上传（如需更大额度请联系铁铁）`,
          },
          { status: 413 },
        );
      }
    }

    const cloud=request.headers.get("x-recognition-consent")==="once"
    if(!cloud&&(audio||image||fileBase64))return NextResponse.json({error:"请先确认本次识别授权"},{status:403})
    const forwardHeaders = HeaderUtils.extractForwardHeaders(request.headers);
    const config = new Config({ timeout: 30000 });

    // 语音 → 文字
    let asrText = "";
    if (audio) {
      try {
        const asr = new ASRClient(config, forwardHeaders);
        const res = await asr.recognize({ uid: "parse-order", base64Data: audio });
        asrText = res.text?.trim() ?? "";
      } catch {
        return NextResponse.json({ error: "语音识别失败，请重试或改用文字录入" }, { status: 502 });
      }
      text = [text, asrText].filter(Boolean).join("\n");
    }

    // 文档（excel/word/pdf 等）→ 上传对象存储 → 提取文本
    if (fileBase64) {
      try {
        const buf = Buffer.from(fileBase64, "base64");
        const safeName = fileName && fileName.trim() ? fileName.trim() : "打造清单.xlsx";
        const storage = new S3Storage({
          endpointUrl: process.env.COZE_BUCKET_ENDPOINT_URL,
          accessKey: "",
          secretKey: "",
          bucketName: process.env.COZE_BUCKET_NAME,
          region: "cn-beijing",
        });
        const actualKey = await storage.uploadFile({
          fileContent: buf,
          fileName: safeName,
          contentType: fileMime || "application/octet-stream",
        });
        const fileUrl = await storage.generatePresignedUrl({ key: actualKey, expireTime: 600 });
        let res;
        try {
          const fetchClient = new FetchClient(config, forwardHeaders);
          res = await fetchClient.fetch(fileUrl);
        } finally {
          await storage.deleteFile({ fileKey: actualKey }).catch(() => undefined);
        }
        const docText = (res.content ?? [])
          .filter((c) => c.type === "text" && typeof c.text === "string")
          .map((c) => (c as { text: string }).text)
          .join("\n")
          .trim();
        if (!docText) {
          return NextResponse.json({ error: "未能从文档中提取到文字内容" }, { status: 422 });
        }
        text = [text, docText].filter(Boolean).join("\n");
      } catch (err) {
        console.error("[parse-order:doc]", err instanceof Error ? err.message : err);
        const msg = err instanceof Error ? err.message : "unknown";
        return NextResponse.json({ error: `文档识别失败: ${msg}` }, { status: 502 });
      }
    }

    const equipment = await listEquipment();
    const byId = new Map(equipment.map((e) => [e.id, e]));

    let buyerName: string | null = null;
    let parsedItems: ParsedOrderItem[] = [];
    let usedAi = false;

    // 有文本或截图都走多模态 LLM（无截图时 content 仅文本）
    const localItems=text?ruleBasedParse(text,equipment):[]
    if ((image || text) && cloud) {
      try {
        const userParts: ContentPart[] = [];
        if (text) userParts.push({ type: "text", text });
        if (image) {
          const prepared = await prepareScreenshot(image).catch(() => null);
          if (!prepared) return NextResponse.json({ error: "无法读取截图，请裁出清晰的订单内容后重试" }, { status: 422 });
          userParts.push({ type: "image_url", image_url: { url: prepared, detail: "high" } });
        }
        const client = new LLMClient(config, forwardHeaders);
        const stream = client.stream(
          [
            { role: "system", content: buildSystemPrompt(equipment) },
            { role: "user", content: userParts },
          ],
          { model: "doubao-seed-2-0-pro-260215", thinking: "disabled", temperature: 0.1 },
        );
        let acc = "";
        for await (const chunk of stream) {
          if (chunk.content) acc += chunk.content.toString();
        }
        const ai = pickAiItems(acc);
        if (ai) {
          usedAi = true;
          buyerName = ai.buyerName;
          // LLM 常把 P 级说成 level=null，从原始文本按装备名就近补提 P 级
          const pMentions = text ? scanPLevels(text) : [];
          parsedItems = ai.items.map((it) => {
            // level 可能是具体 T 档或 P 级原词（P7/平6/6级），分别归一
            let level: EquipmentLevel | undefined;
            let pLevel: number | undefined;
            if (it.level) {
              const norm = normalizeAiLevel(it.level);
              level = norm.level;
              pLevel = norm.pLevel;
            }
            const qty = Math.max(1, Math.min(9999, Math.floor(Number(it.quantity)) || 1));
            const m = matchEquipment(it.name, equipment);
            // level 文本没体现 P 级时，从装备名原词或整段原文就近补提（如「P7远征甲」「一个P7的远征甲」）
            if (!level && pLevel === undefined) {
              const ext = extractPLevel(it.name);
              if (ext.pLevel) pLevel = ext.pLevel;
              else if (text) {
                const eq = m.equipment;
                pLevel = nearestPLevel(text, [it.name, eq?.display_name, eq?.name].filter(Boolean) as string[], pMentions);
              }
            }
            return {
              equipmentId: m.equipment?.id,
              equipmentName: m.equipment?.display_name ?? it.name,
              level,
              levelExplicit: Boolean(level),
              pLevel: level ? undefined : pLevel,
              quantity: qty,
              confidence: m.equipment ? "high" : "low",
              candidates: m.candidates.map((e) => e.id),
            };
          });
        }
      } catch {
        parsedItems = [];
      }
    }

    if ((!usedAi || parsedItems.length === 0) && text) {
      // LLM 不可用/截图解析为空时降级规则解析
      parsedItems = localItems;
      usedAi = usedAi || false;
    }

    if(text&&!image&&localItems.length===parsedItems.length){
      parsedItems=parsedItems.map((it,i)=>localItems[i].confidence==='high'?localItems[i]:it)
    }
    // P 级说法自动配档：加载价格，对未显式指定档位的 P 级条目逐档比价取最低
    if (parsedItems.some((it) => it.pLevel !== undefined && !it.level)) {
      const [materialPrices, artifactPrices, markups, materialMarkups, closedLevels, rules] = await Promise.all([
        listMaterialPrices(),
        listArtifactPrices(),
        getMarkupSettings(),
        getMaterialMarkupMap(),
        getClosedLevels(),
        getRuleSwitches(),
      ]);
      const [stock,expertise,level]=await Promise.all([getSemiStockTotals(),ability(),session?.levelId?getLevel(session.levelId):null])
      parsedItems=resolveDraft(parsedItems,byId,{materialPrices,artifactPrices,markups,materialMarkups,closedLevels,rules,stock,memberMarkup:level?.markup,canMake:(n,t)=>canMake(expertise,n,t)})
    }

    const resultItems = shapeItems(parsedItems, byId);

    return NextResponse.json({
      data: {
        buyerName,
        usedAi,
        asrText: asrText || null,
        items: resultItems,
        allMatched: resultItems.every((i) => i.matched && i.level),
      },
    });
  } catch (err) {
    // 原始错误仅记录服务端日志，不回传给（可能匿名的）客户端，避免泄露内部结构
    console.error("[parse-order] failed:", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "识别服务暂时不可用，请稍后重试或改用文字描述" }, { status: 500 });
  }
}
