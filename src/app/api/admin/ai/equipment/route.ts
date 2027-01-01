import "server-only";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requirePermission, gateByPolicy } from "@/lib/auth/permissions";
import { listEquipment } from "@/lib/data/pricing";
import { matchEquipment } from "@/lib/parse/fuzzy-match";
import { runVisionJson, extractJson, isImageDataUri, type ContentPart } from "@/lib/ai/vision";
import { parseBox, cropSquare, imageSize, type ParsedBox } from "@/lib/ai/item-crop";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

// 按需求：该功能不限制图片大小（仅数量上限 20），文字与图片至少其一
const schema = z
  .object({
    images: z.array(z.string()).max(20).optional(),
    text: z.string().trim().max(8000).optional(),
  })
  .refine((d) => (d.images && d.images.length > 0) || (d.text && d.text.length > 0), {
    message: "请上传图片或填写文字描述",
  });

const MATERIALS = ["木", "铁", "石", "棉", "皮"];

function cleanStr(v: unknown, max: number): string {
  return String(v ?? "").trim().slice(0, max);
}
function toInt(v: unknown, min: number, max: number, fallback: number): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}
function normMaterial(v: unknown): string {
  const s = cleanStr(v, 6);
  return MATERIALS.find((m) => s.includes(m)) ?? "";
}

/** 判断视觉输出是否为「物品列表」模式（类型A），并解析条目；不是则返回 null 走字段抽取分支 */
async function tryParseListEntries(json: unknown, images: string[]) {
  const obj = json && typeof json === "object" && !Array.isArray(json) ? (json as Record<string, unknown>) : null;
  const items = obj && Array.isArray(obj.items) ? obj.items : null;
  if (!items) return null;
  const looksLikeList =
    obj?.mode === "list" ||
    items.some((it) => it && typeof it === "object" && "box" in (it as Record<string, unknown>));
  if (!looksLikeList) return null;

  const sizes = await Promise.all(images.map((uri) => imageSize(uri)));
  const entries: { imageIndex: number; name: string; box: ParsedBox | null; confidence: "high" | "low"; note: string }[] = [];
  for (const r of items) {
    const row = r && typeof r === "object" ? (r as Record<string, unknown>) : {};
    const idx = Number(row.imageIndex ?? row.index);
    if (!Number.isInteger(idx) || idx < 0 || idx >= images.length) continue;
    const size = sizes[idx];
    entries.push({
      imageIndex: idx,
      name: String(row.name ?? "").trim().slice(0, 60),
      box: parseBox(row.box, size?.width ?? 0, size?.height ?? 0),
      confidence: row.confidence === "high" ? "high" : "low",
      note: typeof row.note === "string" ? row.note.slice(0, 120) : "",
    });
  }
  return entries;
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
    return NextResponse.json({ error: parsed.error.issues?.[0]?.message || "参数不合法" }, { status: 400 });
  }
  const { images = [], text = "" } = parsed.data;
  if (images.length > 0 && !images.every(isImageDataUri)) {
    return NextResponse.json({ error: "仅支持 png/jpg/webp/gif 图片" }, { status: 400 });
  }

  const equipment = await listEquipment();
  // 提供去重后的参考集合，帮助 LLM 归一分类/部位/神器
  const categories = Array.from(new Set(equipment.map((e) => e.category).filter(Boolean)));
  const parts = Array.from(new Set(equipment.map((e) => e.part).filter(Boolean)));
  const artifacts = Array.from(new Set(equipment.map((e) => e.artifact_key).filter(Boolean))).slice(0, 200);

  // 预读每张图原始像素尺寸（列表模式图标框 grounding 用）
  const sizeTexts = await Promise.all(
    images.map(async (uri) => {
      const s = await imageSize(uri);
      return s ? `${s.width}×${s.height}` : "未知";
    }),
  );

  const prompt = `你是游戏装备库资料整理助手。输入可能是两类内容，请先判断类型再按对应格式输出：

【类型A：物品列表截图】游戏内背包/仓库/装备栏等列表截图，每行条目由左侧物品图标（方形小图，可能有品质边框）与右侧物品名称文字组成。此时输出 JSON 对象：
{"mode":"list","items":[{"imageIndex":0,"name":"远征甲","box":{"x":120,"y":80,"w":64,"h":64},"confidence":"high"}]}
- name：OCR 读出右侧物品名称文字（保留原文，含附魔前缀——游戏命名规则：无前缀=普通 x.0、稀有=x.1、罕见=x.2、史诗=x.3、传说=x.4）
- box：左侧物品图标的外接矩形（像素坐标 x,y 为左上角，w,h 为宽高；允许外扩 2~6 像素）
${images.length ? `- 共 ${images.length} 张截图（按输入顺序从 0 开始），每张原始像素尺寸依次为：${sizeTexts.map((s, i) => `第 ${i} 张 ${s}`).join("、")}，请以该坐标系给出 box。` : ""}

【类型B：装备详情截图/文字描述】抽取需要新增或补全的装备信息，可一次识别多件，输出 JSON 数组。
装备字段含义：
- category 分类（参考已有：${categories.join("、")}；识别不到可用最贴近的）
- part 部位（参考已有：${parts.join("、")}；武器可写具体如 斧头/剑/弓箭，防具如 板甲防具/皮甲帽子）
- name 装备名/套装名（必填，如 远征、断罪）
- displayName 装备全称（如 远征甲、断罪斧；不确定可空）
- alias 别称（多个用顿号分隔）
- material1/amount1、material2/amount2：两种材料（仅 木/铁/石/棉/皮）与用量
- artifactKey 神器名（参考已有：${artifacts.slice(0, 80).join("、")} 等；识别不到留空）
- artifactAmount 神器数量，默认 1；明确写「无需神器/无神器/不要神器」时 artifactAmount=0 且 noArtifact=true
- noArtifact 是否无需神器：描述里明确说明该装备不需要神器材料时为 true（此时清空神器名）
- sortOrder 排序（默认 0）
严格要求：只输出 JSON，不要任何多余文字或 markdown。类型B 无法识别的字段留空字符串或 0。字段名固定：
[{"category":"","part":"","name":"","displayName":"","alias":"","material1":"","amount1":0,"material2":"","amount2":0,"artifactKey":"","artifactAmount":1,"noArtifact":false,"sortOrder":0}]
${text ? `管理员补充文字：${text}` : "（无补充文字）"}`;

  const content: ContentPart[] = [];
  if (images.length) {
    images.forEach((url, i) => {
      content.push({ type: "text", text: `第 ${i} 张（原始尺寸 ${sizeTexts[i]}）：` });
      content.push({ type: "image_url", image_url: { url, detail: "high" } });
    });
    content.push({ type: "text", text: "请先判断截图类型（物品列表 or 装备详情），再按对应格式识别。" });
  } else {
    content.push({ type: "text", text: "请根据文字描述整理装备信息。" });
  }

  let raw: string;
  try {
    raw = await runVisionJson(request, [
      { role: "system", content: prompt },
      { role: "user", content },
    ], { temperature: 0.1, timeout: 170000 });
  } catch {
    return NextResponse.json({ error: "AI 识别服务暂不可用，请稍后重试或手动录入" }, { status: 502 });
  }

  const json = extractJson(raw);

  // ── 类型A：物品列表截图 → 按名字归位/新建 + 裁取图标 ─────────────────────
  const listEntries = await tryParseListEntries(json, images);
  if (listEntries) {
    if (!listEntries.length) {
      return NextResponse.json({ error: "未能从列表截图中识别出有效物品，请补充更清晰的截图" }, { status: 422 });
    }
    const rows = await Promise.all(
      listEntries.map(async (e, i) => {
        const name = e.name;
        // 裁取图标：有效框裁 1:1 图块，失败回退整图；无框无名为空
        let iconUri = "";
        if (e.box) {
          iconUri = (await cropSquare(images[e.imageIndex], e.box)) ?? images[e.imageIndex];
        } else {
          iconUri = images[e.imageIndex];
        }
        const m = name ? matchEquipment(name, equipment) : { equipment: undefined, candidates: [], confidence: "low" as const };
        const matched = m.equipment ?? null;
        if (matched) {
          // 命中：仅填充图标，其余字段保留原值（补全模式不覆盖已有值）
          return {
            index: i,
            action: "update" as const,
            matchedId: matched.id,
            matchedName: matched.display_name || matched.name,
            confidence: e.confidence === "high" && m.confidence === "high" ? ("high" as const) : ("low" as const),
            sourceName: name,
            cropped: Boolean(e.box) && Boolean(iconUri),
            form: {
              category: matched.category,
              part: matched.part,
              name: matched.name,
              displayName: matched.display_name,
              alias: matched.alias,
              material1: matched.material1 ?? "",
              amount1: matched.amount1,
              material2: matched.material2 ?? "",
              amount2: matched.amount2,
              artifactKey: matched.artifact_key,
              artifactAmount: matched.artifact_amount,
              sortOrder: matched.sort_order,
              imageUrl: iconUri || matched.image_url || "",
            },
          };
        }
        // 未命中：新建物品（名称取截图 OCR），图标=裁块，其余字段由管理员补全
        return {
          index: i,
          action: "create" as const,
          matchedId: null,
          matchedName: null,
          confidence: name && e.confidence === "high" ? ("high" as const) : ("low" as const),
          sourceName: name,
          cropped: Boolean(e.box) && Boolean(iconUri),
          form: {
            category: "",
            part: "",
            name: name || "",
            displayName: name || "",
            alias: "",
            material1: "",
            amount1: 0,
            material2: "",
            amount2: 0,
            artifactKey: "",
            artifactAmount: 1,
            sortOrder: 0,
            imageUrl: iconUri,
          },
        };
      }),
    );
    const createCount = rows.filter((r) => r.action === "create").length;
    return NextResponse.json({
      data: {
        rows,
        total: rows.length,
        createCount,
        updateCount: rows.length - createCount,
        listMode: true,
        operator: { id: operator.id, name: operator.name },
      },
    });
  }

  // ── 类型B：装备详情/文字描述 → 字段抽取 ─────────────────────────────────
  const list = Array.isArray(json)
    ? json
    : Array.isArray((json as { items?: unknown[] } | null)?.items)
      ? (json as { items: unknown[] }).items
      : [];

  const rows = list
    .map((r, i) => {
      const row = r && typeof r === "object" ? (r as Record<string, unknown>) : {};
      const name = cleanStr(row.name, 60);
      if (!name) return null;
      const displayName = cleanStr(row.displayName, 80);
      const alias = cleanStr(row.alias, 120);
      // 显式声明无需神器：清空神器名、数量 0
      const noArtifact = row.noArtifact === true || /^((true|1|是|yes|y))$/i.test(cleanStr(row.noArtifact, 6));
      const candidateArtKey = noArtifact ? "" : cleanStr(row.artifactKey, 60);
      const candidateArtAmount = noArtifact ? 0 : toInt(row.artifactAmount, 0, 99, 0);
      const candidate: Omit<import("@/lib/calc/types").Equipment, "id"> = {
        category: cleanStr(row.category, 20),
        part: cleanStr(row.part, 30),
        name,
        display_name: displayName,
        alias,
        material1: normMaterial(row.material1) || null,
        amount1: toInt(row.amount1, 0, 9999, 0),
        material2: normMaterial(row.material2) || null,
        amount2: toInt(row.amount2, 0, 9999, 0),
        artifact_key: candidateArtKey,
        artifact_amount: candidateArtAmount,
        sort_order: toInt(row.sortOrder, 0, 99999, 0),
        image_url: "",
      };

      // 用全称优先，其次名称，匹配现有装备
      const query = displayName || name;
      const m = matchEquipment(query, equipment);
      const matched = m.equipment ?? null;
      const action = matched ? "update" : "create";

      // 各字段是否被本次内容显式提供（区分 0 与未提供，0 也可作为有效值覆盖，如神器数量置 0）
      const has = (k: string) => row[k] !== undefined && row[k] !== null && cleanStr(row[k], 120) !== "";
      const pickStr = (cand: string, oldVal: string, key: string) => (has(key) ? cand : oldVal);
      const pickNum = (cand: number, oldVal: number, key: string) => (has(key) ? cand : oldVal);

      // 补全/修改模式：识别到的字段覆盖现有值，未识别的保留原值
      const merged = matched
        ? {
            category: pickStr(candidate.category, matched.category, "category"),
            part: pickStr(candidate.part, matched.part, "part"),
            name: matched.name,
            displayName: pickStr(candidate.display_name, matched.display_name, "displayName"),
            alias: pickStr(candidate.alias, matched.alias, "alias"),
            material1:
              has("material1") ? (candidate.material1 ?? "") : (matched.material1 ?? ""),
            amount1: pickNum(candidate.amount1, matched.amount1, "amount1"),
            material2:
              has("material2") ? (candidate.material2 ?? "") : (matched.material2 ?? ""),
            amount2: pickNum(candidate.amount2, matched.amount2, "amount2"),
            artifactKey: noArtifact ? "" : has("artifactKey") ? candidate.artifact_key : matched.artifact_key,
            artifactAmount: noArtifact
              ? 0
              : has("artifactAmount")
                ? candidate.artifact_amount
                : matched.artifact_amount,
            sortOrder: matched.sort_order,
            imageUrl: matched.image_url ?? "",
          }
        : {
            category: candidate.category,
            part: candidate.part,
            name: candidate.name,
            displayName: candidate.display_name,
            alias: candidate.alias,
            material1: candidate.material1 ?? "",
            amount1: candidate.amount1,
            material2: candidate.material2 ?? "",
            amount2: candidate.amount2,
            artifactKey: candidate.artifact_key,
            // 新增且未提及神器数量：默认 1
            artifactAmount: has("artifactAmount") || noArtifact ? candidate.artifact_amount : 1,
            sortOrder: candidate.sort_order,
            imageUrl: "",
          };

      return {
        index: i,
        action,
        matchedId: matched?.id ?? null,
        matchedName: matched ? matched.display_name || matched.name : null,
        confidence: m.confidence,
        form: merged,
      };
    })
    .filter(Boolean);

  const createCount = rows.filter((r) => r!.action === "create").length;
  const updateCount = rows.length - createCount;
  return NextResponse.json({
    data: { rows, total: rows.length, createCount, updateCount, operator: { id: operator.id, name: operator.name } },
  });
}
