import sharp from "sharp";

// 维持原调用上限。长图达到四段上限后拉长每段，避免中间出现未读取的区间。
const OVERLAP = 160;
const LIMIT = 32_000_000;
export function segments(height: number) {
  if (!Number.isSafeInteger(height) || height < 1) throw Error("图片高度无效");
  const n = height <= 2400 ? 1 : Math.min(4, Math.ceil((height - OVERLAP) / (1900 - OVERLAP)));
  return Array.from({ length: n }, (_, i) => {
    const top = Math.floor(i * (height - OVERLAP) / n);
    const bottom = Math.floor((i + 1) * (height - OVERLAP) / n) + OVERLAP;
    return { top, height: bottom - top };
  });
}

function openImage(dataUri: string) {
  if (!/^data:image\/(?:png|jpe?g|webp|gif);base64,/i.test(dataUri)) throw Error("图片类型不支持");
  const bytes = Buffer.from(dataUri.slice(dataUri.indexOf(",") + 1), "base64");
  return sharp(bytes, { limitInputPixels: LIMIT, pages: 1, failOn: "error" }).rotate();
}
async function encode(img: ReturnType<typeof sharp>, w: number, h: number) {
  // 保留角标颜色，修正旋转，小字最多放大两倍。限制输出体积。
  const scale = Math.min(2, Math.max(1, 1152 / w), 2560 / w, 3200 / h);
  const data = await img.resize({ width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)), fit: "fill" })
    .flatten({ background: "#161615" }).sharpen({ sigma: 0.65 }).png({ compressionLevel: 3 }).toBuffer();
  if (data.length <= 9_000_000) return "data:image/png;base64," + data.toString("base64");
  const jpeg = await sharp(data).jpeg({ quality: 95, chromaSubsampling: "4:4:4" }).toBuffer();
  return "data:image/jpeg;base64," + jpeg.toString("base64");
}

/** 单幅增强。无效数据不交给模型。 */
export async function prepareScreenshot(dataUri: string) {
  const img = openImage(dataUri);
  const { width, height } = (await img.metadata()).autoOrient;
  return encode(img, width, height);
}

export async function sliceTallImage(dataUri: string): Promise<string[]> {
  try {
    const img = openImage(dataUri);
    const { width, height } = (await img.metadata()).autoOrient;
    const slices: string[] = [];
    for (const part of segments(height)) {
      slices.push(await encode(img.clone().extract({ left: 0, width, ...part }), width, part.height));
    }
    return slices;
  } catch {
    return [];
  }
}
