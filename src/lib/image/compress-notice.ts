import { centerNotify } from "@/components/notify/center-notify";

/**
 * 读取上传接口响应中的 compressNotice（TinyPNG 压缩失败/额度耗尽提示）并弹窗告知。
 * 压缩成功不打扰用户；仅当无法自动压缩时提示。
 */
export function notifyCompress(json: unknown): void {
  const notice = (json as { compressNotice?: unknown } | null)?.compressNotice;
  if (typeof notice === "string" && notice.trim()) {
    centerNotify({ kind: "warn", title: "图片压缩提示", message: notice, duration: 5000 });
  }
}
