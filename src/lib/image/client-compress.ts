"use client";

/**
 * 客户端图片压缩：工单截图等上传前先在浏览器内用 canvas 缩放/重编码，
 * 控制请求体体积（≤1600px 宽、JPEG q0.85，超 maxBytes 时逐级降质量），
 * 失败时回退原图。
 */
export async function compressImageFile(
  file: File,
  maxW = 1600,
  quality = 0.85,
  maxBytes = 1_500_000
): Promise<string> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("读取文件失败"));
    reader.readAsDataURL(file);
  });

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("图片解码失败"));
      el.src = dataUrl;
    });

    // GIF 直接回传原图（canvas 会丢帧）
    if (file.type === "image/gif") return dataUrl;

    const approxBytes = (s: string) => Math.round((s.length - 22) * 0.75);
    if (img.width > maxW) {
      const scale = maxW / img.width;
      const canvas = document.createElement("canvas");
      canvas.width = maxW;
      canvas.height = Math.round(img.height * scale);
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        let q = quality;
        let out = canvas.toDataURL("image/jpeg", q);
        while (approxBytes(out) > maxBytes && q > 0.4) {
          q -= 0.15;
          out = canvas.toDataURL("image/jpeg", q);
        }
        // 逐级降质量后仍超限：进一步降分辨率
        if (approxBytes(out) > maxBytes) {
          const w2 = Math.round(maxW * 0.7);
          canvas.width = w2;
          canvas.height = Math.round(img.height * (w2 / img.width));
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          out = canvas.toDataURL("image/jpeg", 0.6);
        }
        return approxBytes(out) < approxBytes(dataUrl) ? out : dataUrl;
      }
    }

    // 小图不缩放，但超限时重编码
    if (approxBytes(dataUrl) > maxBytes) {
      const canvas = document.createElement("canvas");
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        return canvas.toDataURL("image/jpeg", quality);
      }
    }
    return dataUrl;
  } catch {
    return dataUrl;
  }
}
