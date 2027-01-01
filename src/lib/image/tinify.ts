import "server-only";

/**
 * TinyPNG(tinify.com) 服务端图片压缩。
 * 仅用于「落库保存」的图片（装备图/材料参考图/等级 icon/模板 icon/管理员 icon/广告图）。
 * AI 识别类截图（parse-order / recycle recognize / ai 识别）不压缩，保证识别精度。
 *
 * 密钥读取优先级：环境变量 TINIFY_API_KEY > 内置默认密钥。
 * 当额度耗尽(429)/密钥无效(401/402)时，不阻断上传：返回原图 + notice 提示「无法自动压缩」。
 */

const TINIFY_KEY = process.env.TINIFY_API_KEY || "HrQC9RXq0mnJ4tDhbx2yTyKppN8cnxBZ";
const SHRINK_URL = "https://api.tinify.com/shrink";
// 小于该体积不压缩，节省额度（压缩收益也极小）
const MIN_BYTES = 40 * 1024;
// tinify 支持的输入类型；gif 不支持，直接跳过
const SUPPORTED = /^data:image\/(png|jpe?g|webp);base64,/i;

export type CompressOutcome = {
  /** 最终应保存的 data URI（压缩成功为压缩后，否则为原图） */
  dataUri: string;
  /** 是否真的压缩并替换了 */
  compressed: boolean;
  /** 需要提示给用户的文案（额度耗尽/服务不可用等）；无需提示为 undefined */
  notice?: string;
};

// 额度耗尽后的节流窗口：窗口内不再请求 tinify，直接返回原图+提示，避免每次上传都打失败请求
let quotaBlockedUntil = 0;
const QUOTA_BLOCK_MS = 10 * 60 * 1000;

const NO_GAIN = "图片已足够小或压缩无收益，按原图保存";

function toMime(group: string): string {
  const g = group.toLowerCase();
  if (g === "jpg" || g === "jpeg") return "image/jpeg";
  if (g === "webp") return "image/webp";
  return "image/png";
}

export async function compressDataUri(input: string | null | undefined): Promise<CompressOutcome> {
  if (!input) return { dataUri: input ?? "", compressed: false };
  const m = SUPPORTED.exec(input);
  if (!m) return { dataUri: input, compressed: false }; // gif / 非法格式：跳过，不提示
  const comma = input.indexOf(",");
  if (comma < 0) return { dataUri: input, compressed: false };
  const b64 = input.slice(comma + 1);
  let bytes: Buffer;
  try {
    bytes = Buffer.from(b64, "base64");
  } catch {
    return { dataUri: input, compressed: false };
  }
  if (bytes.byteLength < MIN_BYTES) return { dataUri: input, compressed: false };
  if (Date.now() < quotaBlockedUntil) {
    return { dataUri: input, compressed: false, notice: "TinyPNG 压缩额度暂不可用，无法自动压缩，已按原图保存" };
  }

  const mime = toMime(m[1]);
  const auth = "Basic " + Buffer.from(`${TINIFY_KEY}:`).toString("base64");
  try {
    const up = await fetch(SHRINK_URL, {
      method: "POST",
      headers: { Authorization: auth, "Content-Type": mime },
      body: new Uint8Array(bytes),
    });
    if (up.status === 429 || up.status === 401 || up.status === 402) {
      quotaBlockedUntil = Date.now() + QUOTA_BLOCK_MS;
      return {
        dataUri: input,
        compressed: false,
        notice: "TinyPNG API 额度已用尽或密钥无效，无法自动压缩，已按原图保存",
      };
    }
    if (up.status !== 201) {
      return { dataUri: input, compressed: false, notice: "自动压缩暂不可用，已按原图保存" };
    }
    const loc = up.headers.get("location");
    if (!loc) return { dataUri: input, compressed: false, notice: "自动压缩暂不可用，已按原图保存" };
    const dl = await fetch(loc, { headers: { Authorization: auth } });
    if (!dl.ok) return { dataUri: input, compressed: false, notice: "自动压缩暂不可用，已按原图保存" };
    const out = Buffer.from(await dl.arrayBuffer());
    if (out.byteLength >= bytes.byteLength) {
      return { dataUri: input, compressed: false }; // 无收益，保留原图，不打扰用户
    }
    const outMime = (dl.headers.get("content-type") || mime).split(";")[0].trim() || mime;
    return { dataUri: `data:${outMime};base64,${out.toString("base64")}`, compressed: true };
  } catch {
    return { dataUri: input, compressed: false, notice: "自动压缩服务暂不可达，已按原图保存" };
  }
}

/** 供路由在响应里附带压缩提示（前端读取 compressNotice 展示） */
export function compressNoticeField(outcome: CompressOutcome | null | undefined) {
  return outcome?.notice ? { compressNotice: outcome.notice } : {};
}
