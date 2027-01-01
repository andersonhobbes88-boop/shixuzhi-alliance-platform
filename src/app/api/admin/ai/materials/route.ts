import "server-only";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requirePermission, gateByPolicy } from "@/lib/auth/permissions";
import { MATERIAL_TIERS } from "@/lib/calc/types";
import { isImageDataUri, runVisionJson, extractJson, type ContentPart } from "@/lib/ai/vision";
import { recognizeItemList, cropEntryIcons, splitEnchantPrefix, MATERIAL_TIER_LIST, type ItemListEntry } from "@/lib/ai/item-crop";
import { resolveGameMaterial, gameNameGuide } from "@/lib/ai/game-materials";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const MAT_KEYS = ["木", "铁", "石", "棉", "皮"];

// 按需求：该功能不限制图片数量与大小，仅校验 MIME 合法；图片/文字至少给一种
const schema = z.object({
  images: z.array(z.string()).max(50).optional().default([]),
  text: z.string().trim().max(4000).optional().default(""),
});

export interface MatAiRow {
  index: number;
  sourceIndex: number;
  imageUrl: string;
  name: string;
  material: string;
  tier: string | null;
  kind: "raw" | "semi";
  confidence: "high" | "low";
  note: string;
}

function normalizeMaterial(name: string): string {
  const s = (name || "").trim();
  if (!s) return "";
  const map: Record<string, string> = {
    木材: "木", 木头: "木", 木料: "木",
    铁矿: "铁", 铁块: "铁", 铁锭: "铁",
    石头: "石", 石材: "石", 石料: "石",
    棉花: "棉", 棉料: "棉", 棉线: "棉",
    牛皮: "皮", 皮革: "皮", 兽皮: "皮",
  };
  let hit = map[s];
  if (hit) return hit;
  for (const m of MAT_KEYS) if (s.includes(m)) return m;
  Object.entries(map).forEach(([k, v]) => {
    if (!hit && s.includes(k)) hit = v;
  });
  return hit ?? "";
}

function parseTier(raw: unknown): string | null {
  if (raw == null) return null;
  const t = String(raw).trim().toUpperCase().replace(/\s/g, "");
  if ((MATERIAL_TIERS as readonly string[]).includes(t)) return t;
  const hit = (MATERIAL_TIERS as readonly string[]).find((x) => x.replace(/\s/g, "") === t);
  return hit ?? null;
}

function parseKind(raw: unknown): "raw" | "semi" {
  const s = String(raw ?? "").trim().toLowerCase();
  if (s === "semi" || s.includes("半成品") || s.includes("加工")) return "semi";
  return "raw";
}

export async function POST(request: NextRequest) {
  let operator;
  try {
    operator = await requirePermission("aiLib");
    await gateByPolicy(request, "aiLib.recognize");
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message || "无权限，如需请联系铁铁" }, { status: /敏感|SENSITIVE/i.test((e as Error).message || "") ? 400 : 403 });
  }

  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "参数不合法：请至少上传 1 张图片或填写文字说明" }, { status: 400 });
  }
  const images = parsed.data.images ?? [];
  const text = parsed.data.text ?? "";
  if (!images.length && !text) {
    return NextResponse.json({ error: "请上传图片或填写需要归类的材料档位文字" }, { status: 400 });
  }
  if (images.length && !images.every(isImageDataUri)) {
    return NextResponse.json({ error: "仅支持 png/jpg/webp/gif 图片" }, { status: 400 });
  }

  // 归位建议说明：OCR 名称 + 材料库体系归位（材料/库别/档位）
  const extraGuide = `3. 归位建议（用于本店材料库，管理员会核对修正）：
   - material：木/铁/石/棉/皮 之一。按名称关键字与图标判断：木/木板/木料→木；铁/铁锭/铁矿→铁；石/石料→石；棉/棉线→棉；皮/皮革→皮。游戏内其他金属名（铜/锡/铅/锰/铂/琉璃等）若无法确定归属可留空字符串，由管理员人工选择。
   - kind：raw=原材料（未加工自然形态：原木段、不规则矿石堆、杂乱聚生的晶石簇、棉花团、毛糙生皮/兽皮）；semi=半成品（加工后的规整成品形态：木=木板/木块/方木、铁=铁锭/金属锭、石=切割规整的晶石/宝石块（带钻石式切面，非杂乱晶簇）、棉=棉布/布卷/麻布、皮=皮革卷/皮料，以及一切锭/板/块/卷/绳形态）。游戏背包物品格（带数量角标、品质边框、档位角标的条目）里的铁锭、木板、布卷、皮革卷、规整宝石基本都是 semi。拿不准默认 raw。
   - 【木材专项·最容易混淆，务必先看图形态再定 kind】游戏图标上木半成品看起来也常是「木料」，且物品名可能不带「板」字后缀——所以**只看图标形态，不看名称**：
     · 木·原材料=成捆的圆木段/原木柱：多根圆柱形原木横竖堆叠，能看到圆形横截面与树皮，表面粗糙、深棕褐色，保持树木自然形态，未切割成板材。
     · 木·半成品=规整的方形木板/方木：被切割成统一厚度的长方形板材，边缘平直、表面均匀平滑、浅棕褐色，整齐堆叠，有明显人工切割加工感。
   判定 kind 一律以图标形态为唯一可靠依据，绝不要根据物品名称是否带「板/锭/卷/布」等后缀来归类。
   - tier：档位格式 Tx.y。按命名规则从前缀判断小档：无前缀=普通 x.0、稀有=x.1、罕见=x.2、史诗=x.3、传说=x.4（如「史诗锡锭」小档为 .3）；大等级需结合截图或补充文字线索。档位仅能取：${MATERIAL_TIER_LIST}；无明确线索填 null。
${gameNameGuide()}
   名称命中上表时：material 按表归属、tier 按大档+前缀小档精确确定、kind 按所属小节（原材料=raw、半成品=semi）。`;

  let entries: ItemListEntry[];
  try {
    const result = await recognizeItemList(request, images, {
      extraGuide,
      userText: text || undefined,
      timeout: 240000,
    });
    entries = result.entries;
    // 纯文字（无图）时模型可能不返回条目，尝试按文字解析
    if (!entries.length && text) {
      entries = parseTextOnlyEntries(text);
    }
  } catch {
    // 视觉调用失败：纯文字仍可解析
    if (!images.length && text) {
      entries = parseTextOnlyEntries(text);
    } else {
      return NextResponse.json({ error: "AI 识别服务暂不可用，请稍后重试或手动归类" }, { status: 502 });
    }
  }

  // 归位：模型按 extraGuide 给出 material/tier/kind 建议（entry.extra），本地规则与补充文字线索兜底
  const textHints = parseTextHints(text);

  // 逐条裁切图标
  const icons = await cropEntryIcons(images, entries);

  // 第一遍：按整图识别结果初步归位（material/tier/初步 kind 线索）
  const prelim = entries.map((e, i) => {
    const name = e.name;
    // 命名规则：附魔前缀 → 小档（「史诗锡锭」→ 锡锭 + x.3；无前缀 = 普通 x.0）
    const { base, minor } = splitEnchantPrefix(name);
    const hint = textHints.get(normalizeKey(name)) ?? textHints.get(normalizeKey(base));
    // 游戏内材料名称映射精确命中（如「稀有锡矿」→铁 T4.1 raw、「稀有锡锭」→铁 T4.1 semi）
    const gameRef = resolveGameMaterial(name);
    const material = gameRef
      ? gameRef.material
      : normalizeMaterial(String(e.extra.material ?? "")) ||
        normalizeMaterial(name) ||
        normalizeMaterial(base) ||
        hint?.material ||
        "";
    // tier：游戏名映射完整档 > 模型完整档 > 管理员文字完整档 > 管理员文字大等级 + 前缀小档（无前缀=.0）
    let tier: string | null = gameRef?.tier ?? parseTier(e.extra.tier);
    if (!tier && hint?.tier) {
      if (parseTier(hint.tier)) {
        tier = hint.tier;
      } else {
        const big = hint.tier.split(".")[0];
        if (/^T\d$/.test(big)) tier = `${big}.${minor ?? "0"}`;
      }
    }
    const modelKind = e.extra.kind != null ? parseKind(e.extra.kind) : null;
    return { e, i, name, base, hint, gameRef, material, tier, modelKind, cropped: icons[i] };
  });

  // 二次复核：对存在「原材料判错风险」的条目（木材且名称表未确认为半成品、其他材料名称未命中表）
  // 且已裁出图标的，把 200×200 裁剪小图分批发给视觉模型专项复核 kind——整图里单格太小，
  // 小图形态更清晰，一次批量调用成本远低于整图识别。复核失败保留原 kind，不阻塞主流程。
  const refineTargets = prelim.filter(
    (p) =>
      p.cropped.cropped &&
      p.cropped.iconUri &&
      (p.material === "木" ? p.gameRef?.kind !== "semi" : !p.gameRef),
  );
  const iconKinds = await refineKindsByIcons(
    request,
    refineTargets.map((p) => ({ row: p.i, iconUri: p.cropped.iconUri })),
  );

  const rows: MatAiRow[] = [];
  let rowIndex = 0;
  prelim.forEach((p) => {
    const { e, name, base, hint, gameRef, material, tier, modelKind, cropped } = p;
    // kind 判定：木材以视觉图标形态为准（图标上木板常不带「板」字后缀，名称表会误判成 raw，
    // 而形态——成捆圆木=原料 vs 规整方木板=半成品——才是可靠依据）；其余材料名称表优先。
    // 裁剪图标专项复核（iconKind）比整图识别的 modelKind 更可靠，木材/未命中表条目优先采用。
    const iconKind = iconKinds.get(p.i) ?? null;
    let kind: "raw" | "semi";
    if (material === "木") {
      kind = hint?.kind ?? iconKind ?? modelKind ?? gameRef?.kind ?? guessKindFromName(base || name);
    } else if (gameRef) {
      kind = gameRef.kind;
    } else {
      kind = hint?.kind ?? iconKind ?? modelKind ?? guessKindFromName(base || name);
    }
    const locatable = Boolean(cropped.cropped);
    rows.push({
      index: rowIndex++,
      sourceIndex: e.imageIndex,
      imageUrl: cropped.iconUri,
      name,
      material,
      tier,
      kind,
      confidence: gameRef ? "high" : material && tier ? e.confidence : "low",
      note: [
        locatable ? "已自动裁取图标" : "AI 未定位到图标框，已保留整图",
        gameRef ? `按游戏材料名映射归位「${name}」` : "",
        iconKind ? `图标专项复核：判为${iconKind === "semi" ? "半成品" : "原材料"}` : "",
        name ? `识别名「${name}」` : "未读到名称",
        e.note,
      ]
        .filter(Boolean)
        .join("；"),
    });
  });

  // 无任何条目（如仅文字且未解析出）：补空行兜底
  if (!rows.length && images.length) {
    images.forEach((imageUrl, i) => {
      rows.push({
        index: rowIndex++,
        sourceIndex: i,
        imageUrl,
        name: "",
        material: "",
        tier: null,
        kind: "raw",
        confidence: "low",
        note: "未识别，请人工选择材料、档位与库别",
      });
    });
  }

  const ready = rows.filter((r) => r.imageUrl && r.material && r.tier).length;
  return NextResponse.json({
    data: {
      rows,
      ready,
      total: rows.length,
      operator: { id: operator.id, name: operator.name },
    },
  });
}

function normalizeKey(name: string): string {
  return name.replace(/\s+/g, "");
}

/** 图标二次 kind 复核：把裁剪出的 200×200 小图分批发给视觉模型专项判 raw/semi
 * （整图里单格图标太小形态难辨，小图更清晰；一次批量调用成本远低于整图识别）。
 * 单批失败仅该批保留原 kind，整个复核不阻塞主流程。 */
const KIND_REFINE_BATCH = 16;

async function refineKindsByIcons(
  request: NextRequest,
  items: { row: number; iconUri: string }[],
): Promise<Map<number, "raw" | "semi">> {
  const result = new Map<number, "raw" | "semi">();
  if (!items.length) return result;
  const batches: { row: number; iconUri: string }[][] = [];
  for (let i = 0; i < items.length; i += KIND_REFINE_BATCH) {
    batches.push(items.slice(i, i + KIND_REFINE_BATCH));
  }
  const system = `你是游戏材料图标判别专家。输入是从游戏背包截图裁出的材料图标（200×200，按「第 i 张」标注序号）。对每张图标只判断一件事：它是原材料（raw）还是半成品（semi）。只看图标本体形态：
- raw=未加工自然形态：成捆圆木段/原木柱（圆柱横截面、树皮、粗糙深棕）、棱角不规则矿石散堆、杂乱聚生晶簇、蓬松棉花团、毛糙生皮碎皮。
- semi=加工后规整形态：被切割成规整长方形的木板堆叠（边缘平直、浅棕、切割感；斜叠或横平、无捆扎带都是）、规整金属锭、切割规整切面宝石块、有织物纹理的布卷/麻布、边缘顺直的皮卷。
【木材专项·最易混淆】圆木段（圆柱、树皮、粗糙）=raw；规整长方形木板（平直、均匀、浅棕、整齐堆叠）=semi。关键看是否被切割成规整板材并整齐码放，不看名称与颜色。
只输出 JSON 数组，不要任何解释：[{"i":0,"kind":"raw"},{"i":1,"kind":"semi"}]（i 为标注序号，kind 只能是 raw 或 semi；拿不准按形态接近者判，禁止跳过）。`;
  await Promise.all(
    batches.map(async (batch) => {
      const content: ContentPart[] = [{ type: "text", text: `共 ${batch.length} 张图标：` }];
      batch.forEach((it, j) => {
        content.push({ type: "text", text: `第 ${j} 张：` });
        content.push({ type: "image_url", image_url: { url: it.iconUri, detail: "high" } });
      });
      try {
        const raw = await runVisionJson(
          request,
          [
            { role: "system", content: system },
            { role: "user", content },
          ],
          { temperature: 0, timeout: 180000 },
        );
        const json = extractJson(raw);
        const list = Array.isArray(json) ? json : [];
        for (const r of list) {
          if (!r || typeof r !== "object") continue;
          const rec = r as Record<string, unknown>;
          const idx = Number(rec.i);
          const kind = String(rec.kind ?? "").trim().toLowerCase();
          if (!Number.isInteger(idx) || idx < 0 || idx >= batch.length) continue;
          if (kind === "raw" || kind === "semi") result.set(batch[idx].row, kind);
        }
      } catch {
        // 单批复核失败：该批条目保留原 kind
      }
    }),
  );
  return result;
}

/** 从名称猜库别：锭/板/卷/布/切割宝石等加工成品形态 → semi；未加工自然形态 → raw */
function guessKindFromName(name: string): "raw" | "semi" {
  if (/锭|板|块|卷|绳|布|线|成品|晶石|水晶|宝石|麻|砖/.test(name)) return "semi";
  if (/矿|原木|木料|棉絮|生皮|兽皮|碎石|晶簇/.test(name)) return "raw";
  return "raw";
}

interface TextHint {
  material: string;
  tier: string | null;
  kind: "raw" | "semi" | null;
}

/** 管理员补充文字中的映射线索：「铁锭=铁 T4.2 半成品」「木T5」「铁半成品T4.2」 */
function parseTextHints(text: string): Map<string, TextHint> {
  const map = new Map<string, TextHint>();
  if (!text) return map;
  // 名称=材料 档位(完整 Tx.y 或仅大等级 Tx) 库别 的显式映射，如「锡锭=T5」「铁锭=铁 T4.2 半成品」
  const mappingRe = /([\u4e00-\u9fa5A-Za-z0-9]{1,12})\s*[=：:]\s*(木|铁|石|棉|皮)?\s*(T\d(?:\.\d)?)?\s*(半成品|原材料|raw|semi)?/gi;
  let m: RegExpExecArray | null;
  while ((m = mappingRe.exec(text))) {
    const [, name, material, tier, kind] = m;
    if (!name || (!material && !tier && !kind)) continue;
    map.set(normalizeKey(name), {
      material: material ?? "",
      tier: tier ? tier.toUpperCase() : null,
      kind: kind ? parseKind(kind) : null,
    });
  }
  return map;
}

/** 纯文字解析（无图兜底）：「木T5、铁半成品T4.2」 */
function parseTextOnlyEntries(text: string): ItemListEntry[] {
  const entries: ItemListEntry[] = [];
  const re = /(木|铁|石|棉|皮)(?:半成品|原材料)?\s*(T\d\.\d)?/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    entries.push({
      imageIndex: -1,
      name: m[0],
      box: null,
      confidence: m[2] ? "high" : "low",
      note: "纯文字解析",
      extra: {},
    });
  }
  return entries;
}
