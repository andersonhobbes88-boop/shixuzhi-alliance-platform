import { NextRequest, NextResponse } from "next/server";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { requirePermission } from "@/lib/auth/permissions";
import { rejectCrossOriginRequest } from "@/lib/auth/request-security";
import { checkRateLimit, getClientIp } from "@/lib/auth/rate-limit";

export const dynamic = "force-dynamic";

// 临时图片落盘接口（品货补图专用）：把上传的图片写入 assets/（失败回退 /tmp/goods-uploads）
// 支持两种来源：fetch JSON（返回 JSON）与纯 HTML 表单提交（Accept 含 text/html，303 重定向回上传页带结果参数）。
export async function POST(request: NextRequest) {
  const originError = rejectCrossOriginRequest(request);
  if (originError) return originError;
  const rate = checkRateLimit(`tmp-upload-goods:${getClientIp(request)}`, { windowMs: 10 * 60_000, max: 10, blockMs: 10 * 60_000 });
  if (!rate.allowed) return NextResponse.json({ ok: false, error: "上传过于频繁，请稍后再试" }, { status: 429, headers: { "Retry-After": String(rate.retryAfterSec) } });
  try {
    await requirePermission("equipment");
  } catch {
    return NextResponse.json({ ok: false, error: "未登录或无权限" }, { status: 401 });
  }
  const saved: string[] = [];
  const failed: string[] = [];
  try {
    const form = await request.formData();
    const files = form.getAll("files").filter((f): f is File => f instanceof File);
    if (!files.length) {
      return NextResponse.json({ ok: false, error: "未收到文件" }, { status: 400 });
    }
    const dirs = [
      path.join(process.cwd(), "assets"),
      "/tmp/goods-uploads",
    ];
    for (const dir of dirs) await mkdir(dir, { recursive: true });

    for (const f of files) {
      if (f.size > 25 * 1024 * 1024) { failed.push(`${f.name}: 超过25MB`); continue; }
      if (!/\.(png|jpe?g|webp)$/i.test(f.name)) { failed.push(`${f.name}: 仅支持 png/jpg/webp`); continue; }
      const ext = path.extname(f.name) || ".png";
      const base = path.basename(f.name, ext).replace(/[^\w\u4e00-\u9fa5-]+/g, "_").slice(0, 60) || "img";
      const buf = Buffer.from(await f.arrayBuffer());
      const isPng = buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
      const isJpeg = buf.length >= 3 && buf.subarray(0, 3).equals(Buffer.from([255, 216, 255]));
      const isWebp = buf.length >= 12 && buf.subarray(0, 4).toString("ascii") === "RIFF" && buf.subarray(8, 12).toString("ascii") === "WEBP";
      if ((ext.toLowerCase() === ".png" && !isPng) || (/^\.jpe?g$/i.test(ext) && !isJpeg) || (ext.toLowerCase() === ".webp" && !isWebp)) {
        failed.push(`${f.name}: 文件内容与扩展名不匹配`);
        continue;
      }
      let ok = false;
      for (const dir of dirs) {
        try {
          const fp = path.join(dir, `${base}-${randomUUID().slice(0, 6)}${ext}`);
          await writeFile(fp, buf);
          // 只返回文件名，不能把服务器绝对路径暴露给浏览器。
          saved.push(path.basename(fp));
          ok = true;
          break;
        } catch { /* 尝试下一个目录 */ }
      }
      if (!ok) failed.push(`${f.name}: 写入失败`);
    }
  } catch (e) {
    failed.push(String(e));
  }
  // 纯表单提交（浏览器原生跳转）：303 回上传页，用 URL 参数带结果。
  // Location 必须用相对路径——request.url 的 host 在代理链路下可能是 0.0.0.0:5000（服务端监听地址），拼绝对地址浏览器会 502。
  const accept = request.headers.get("accept") || "";
  if (accept.includes("text/html") && !accept.includes("application/json")) {
    const qs = new URLSearchParams({ ok: String(saved.length) });
    if (failed.length) qs.set("fail", String(failed.length));
    return new NextResponse(null, { status: 303, headers: { Location: `/goods-upload-v2?${qs.toString()}` } });
  }
  return NextResponse.json({ ok: saved.length > 0, saved, failed });
}
