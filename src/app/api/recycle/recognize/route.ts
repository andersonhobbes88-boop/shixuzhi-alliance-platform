import "server-only";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { LLMClient, Config, HeaderUtils } from "coze-coding-dev-sdk";
import { requireLogin } from "@/lib/auth/admin";
import { buildRecyclePrompt, readMaterialFrame, recognizeImageText, MODEL_MAX_STACK_QTY } from "@/lib/ai/recycle-vision";
import { getRecycleScope } from "@/lib/data/pricing";
import {
  fingerprintDataUri,
  getRecognitionCache,
  setRecognitionCache,
} from "@/lib/ai/recognition-cache";
import {
  clearRecycleSequence,
  getRecycleSequence,
  removeOverlappedPrefix,
  setRecycleSequence,
} from "@/lib/ai/recycle-sequence-dedup";
import { clearRecognitionCacheByMember } from "@/lib/ai/recognition-cache";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const NON_ADMIN_MAX_B64 = Math.ceil((2 * 1024 * 1024 * 4) / 3) + 64; // 单张 2MB
const ADMIN_MAX_B64 = 20_000_000;
const MAX_IMAGES = 3; // 同一批最多 3 张

const schema = z.object({
  // 兼容单图 image 与多图 images（MIME 白名单与 parse-order 同口径）
  image: z.string().regex(/^data:image\/(png|jpe?g|webp|gif);base64,/i, "仅支持 png/jpg/webp/gif 图片").optional(),
  images: z.array(z.string().regex(/^data:image\/(png|jpe?g|webp|gif);base64,/i, "仅支持 png/jpg/webp/gif 图片")).max(MAX_IMAGES).optional(),
});

export interface RecognizedItem {
  kind: "raw" | "semi";
  material: string;
  tier: string | null;
  quantity: number;
  matched: boolean;
  candidates: { material: string; tier: string | null }[];
}

// 游戏内材料单组堆叠上限 999。AI 把 944 误读成 9440 这类「多读一位」的数字是
// OCR 最高频错误，且方向必然是多算（直接造成多付银币）——数量超过单组上限的
// 条目一律不采信，宁少勿多，单独返回给前端提示人工补填。
const MAX_STACK_QTY = MODEL_MAX_STACK_QTY;

function sanitizeItems(items: RecognizedItem[]): {
  valid: RecognizedItem[];
  anomalies: { material: string; quantity: number }[];
} {
  const valid: RecognizedItem[] = [];
  const anomalies: { material: string; quantity: number }[] = [];
  for (const it of items) {
    if (it.quantity > MAX_STACK_QTY) {
      anomalies.push({ material: it.material || "未知材料", quantity: it.quantity });
      continue;
    }
    valid.push(it);
  }
  return { valid, anomalies };
}

// 服务端按「品类 + 材料 + 档位」聚合：跨格子/跨多张图相同档位数量累加；无档位的丢弃（前端提示手选）。
function aggregateByTier(items: RecognizedItem[]): {
  items: RecognizedItem[];
  skipped: { kind: "raw" | "semi"; material: string; quantity: number }[];
} {
  const map = new Map<string, RecognizedItem>();
  const skipped: { kind: "raw" | "semi"; material: string; quantity: number }[] = [];
  for (const it of items) {
    if (!it.material || it.quantity <= 0) continue;
    if (!it.tier) {
      const last = skipped.find((s) => s.kind === it.kind && s.material === it.material);
      if (last) last.quantity += it.quantity;
      else skipped.push({ kind: it.kind, material: it.material, quantity: it.quantity });
      continue;
    }
    const key = `${it.kind}|${it.material}|${it.tier}`;
    const exist = map.get(key);
    if (exist) exist.quantity += it.quantity;
    else
      map.set(key, {
        kind: it.kind,
        material: it.material,
        tier: it.tier,
        quantity: it.quantity,
        matched: true,
        candidates: [{ material: it.material, tier: it.tier }],
      });
  }
  return { items: Array.from(map.values()), skipped };
}

// 逐格、原序对照，不能因不同组别合计相同就认作重复截屏。
function contentFingerprint(items: RecognizedItem[]) {
  return JSON.stringify(items.map(it => [it.kind, it.material, it.tier, it.quantity]));
}

export async function POST(request: NextRequest) {
  if(request.headers.get("x-recognition-consent")!=="once")return NextResponse.json({error:"请先确认本次识别授权"},{status:403})
  let session: Awaited<ReturnType<typeof requireLogin>>;
  try {
    session = await requireLogin();
  } catch {
    return NextResponse.json({ error: "请先登录后再使用材料回收" }, { status: 401 });
  }

  const parsed = schema.safeParse(await request.json());
  if (!parsed.success) return NextResponse.json({ error: "参数不合法" }, { status: 400 });

  const images = parsed.data.images?.length ? parsed.data.images : parsed.data.image ? [parsed.data.image] : [];
  if (images.length === 0) return NextResponse.json({ error: "请至少上传一张截图" }, { status: 400 });
  if (images.length > MAX_IMAGES) {
    return NextResponse.json({ error: `一次最多上传 ${MAX_IMAGES} 张截图` }, { status: 400 });
  }

  const isAdmin = session.role === "admin";
  const limit = isAdmin ? ADMIN_MAX_B64 : NON_ADMIN_MAX_B64;
  for (const img of images) {
    const b64 = img.split(",")[1] ?? "";
    if (b64.length > limit) {
      return NextResponse.json(
        { error: "单张截图不能超过 2MB，请压缩后再上传（如需更大额度请联系铁铁）" },
        { status: 413 },
      );
    }
  }

  // 收购范围开关：决定识别 prompt 的品类规则（原材料/半成品，可同时收购）
  const scope = await getRecycleScope();
  const promptScope = { raw: scope.acceptRaw, semi: scope.acceptSemi };
  if (!scope.acceptRaw && !scope.acceptSemi) {
    return NextResponse.json(
      { error: "收购范围未开启任何品类，请联系管理员在后台「材料库」勾选收购范围" },
      { status: 403 }
    );
  }
  const review: string[] = [];
  const version = "v2-" + Number(promptScope.raw) + Number(promptScope.semi) + "-";
  const recyclePrompt = buildRecyclePrompt(promptScope);

  const config = new Config({ timeout: 45000 });
  const forwardHeaders = HeaderUtils.extractForwardHeaders(request.headers);
  const client = new LLMClient(config, forwardHeaders);

  const raw: RecognizedItem[] = [];
  const duplicatedHashes: string[] = [];
  // 本批内「识别内容完全重复」的图张数（不同文件但识别出的材料/档位/数量完全一致）
  let batchContentDup = 0;
  // 本批已见过的内容指纹（含缓存命中图的内容），同批内内容重复的图不重复计算
  const seenContent = new Set<string>();
  // 每张图独立识别结果（含重复图占位），供前端「删除图片时精确回退对应等级数量」
  const perImage: {
    index: number;
    items: RecognizedItem[];
    skipped: { kind: "raw" | "semi"; material: string; quantity: number }[];
    duplicated: boolean;
    dedupedCount?: number;
    anomalies?: { material: string; quantity: number }[];
  }[] = [];
  let usedAi = false;
  let totalAnomalies = 0;

  // —— 条目级序列重叠去重（滚动截屏相邻图部分重叠 / 分两次上传与上次重叠）——
  // base：30 分钟内该会员上次识别的累计序列（尾部）；本批新接受条目追加在其后作为匹配基准。
  const saved = getRecycleSequence(session.id);
  const baseSeq = saved[0] === version ? saved.slice(1) : [];
  const acceptedKeys: string[] = [];
  let overlapDeduped = 0;

  for (let idx = 0; idx < images.length; idx++) {
    const img = images[idx];
    const hash = version + fingerprintDataUri(img);
    const cached = getRecognitionCache(session.id, hash);
    if (cached) {
      // 30 分钟内该会员上传过完全相同的截图：直接复用结果，不再调用 AI。
      // 已计入过的重复数据不得再次返回（否则前端 mergeRecognized 会重复累加），
      // 因此本图 items 置空、标记 duplicated，仅用于提示去重。
      // 同时把其内容指纹加入本批集合，后续内容相同但文件不同的图同样去重。
      duplicatedHashes.push(hash);
      const cachedItems = (cached.items ?? []) as RecognizedItem[];
      if (cachedItems.length) seenContent.add(contentFingerprint(cachedItems));
      perImage.push({ index: idx, items: [], skipped: [], duplicated: true });
      continue;
    }
    usedAi = true;
    const text = await recognizeImageText(client, img, recyclePrompt);
    const frame = readMaterialFrame(text, promptScope);
    review.push(...frame.review.map(msg => "图" + (idx + 1) + " " + msg));
    const recognized: RecognizedItem[] = frame.items.map(({ rawKind: kind, material, tier, quantity }) => ({
      kind, material, tier, quantity, matched: !!tier, candidates: [{ material, tier }],
    }));
    // 数量异常硬校验：超单组上限的格不采信（防 OCR 多读一位导致多算），缓存同样只存净化后的条目
    const { valid: items, anomalies } = sanitizeItems(recognized);
    totalAnomalies += anomalies.length;
    // 空结果和全异常可直接重试。仅有效结果参与缓存。
    const hasContent = items.some(it => !!it.tier);
    if (hasContent) setRecognitionCache(session.id, hash, items);
    if (!items.length && !anomalies.length && !frame.review.length) review.push("图" + (idx + 1) + " 未读到材料");
    // 本批内内容去重：识别出的材料/档位/数量与之前的图完全一致 → 视为重复拍摄，不计入
    if (hasContent && seenContent.has(contentFingerprint(items))) {
      batchContentDup++;
      perImage.push({ index: idx, items: [], skipped: [], duplicated: true });
      continue;
    }
    if (hasContent) seenContent.add(contentFingerprint(items));

    // 有疑问或跳格时不凭剩余条目自动判断部分重叠。
    const validItems = items.filter((it) => it.material && it.tier && it.quantity > 0);
    const matchSeq = frame.review.length || anomalies.length || validItems.length !== items.length ? [] : [...baseSeq, ...acceptedKeys];
    const { kept, removed, keys } = removeOverlappedPrefix(matchSeq, validItems);
    if (removed > 0) overlapDeduped += removed;
    acceptedKeys.push(...keys);

    // 无档位条目不参与序列匹配，原样保留（前端提示手动补选）
    const skippedOnly = items.filter((it) => it.material && it.quantity > 0 && !it.tier);
    const keptSingle = aggregateByTier([...kept, ...skippedOnly]);

    raw.push(...kept);
    perImage.push({
      index: idx,
      items: keptSingle.items,
      skipped: keptSingle.skipped,
      duplicated: false,
      dedupedCount: removed,
      anomalies: anomalies.length > 0 ? anomalies : undefined,
    });
  }

  // 本批累计序列写回（含上次基准尾部，截取最近若干条），供下次上传做跨次重叠去重
  setRecycleSequence(session.id, [version, ...[...baseSeq, ...acceptedKeys].slice(-79)]);

  const { items, skipped } = aggregateByTier(raw);

  return NextResponse.json({
    data: {
      usedAi,
      items,
      skipped,
      perImage,
      duplicated: duplicatedHashes.length + batchContentDup,
      batchDuplicated: batchContentDup,
      overlapDeduped,
      anomalyCount: totalAnomalies,
      review,
      totalImages: images.length,
    },
  });
}

// 清除当前登录会员的「最近识别序列」与「同图识别缓存」：用户主动清空识别结果 /
// 新开一批时调用。缓存必须同步清除——否则清空后重传同样的截图会被 30 分钟缓存
// 判定为重复图而整体跳过，网格空白且不重新识别。
export async function DELETE() {
  let session: Awaited<ReturnType<typeof requireLogin>>;
  try {
    session = await requireLogin();
  } catch {
    return NextResponse.json({ error: "请先登录后再使用材料回收" }, { status: 401 });
  }
  clearRecycleSequence(session.id);
  clearRecognitionCacheByMember(session.id);
  return NextResponse.json({ data: { ok: true } });
}
