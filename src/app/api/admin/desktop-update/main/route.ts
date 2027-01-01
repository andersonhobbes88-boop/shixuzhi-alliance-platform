import { NextRequest, NextResponse } from "next/server";
import { getAdminSession } from "@/lib/auth/permissions";
import { uploadMain } from "@/lib/data/desktop-update";
import { writeAuditLog } from "@/lib/auth/permissions";
import { rejectCrossOriginRequest } from "@/lib/auth/request-security";
import { checkRateLimit, getClientIp } from "@/lib/auth/rate-limit";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// 上传主进程 main.js（自动 Ed25519 签名 + 写索引 + GC）。仅超管。
export async function POST(req: NextRequest) {
  const originError = rejectCrossOriginRequest(req);
  if (originError) return originError;
  const rate = checkRateLimit(`desktop-update-main:${getClientIp(req)}`, { windowMs: 10 * 60_000, max: 10, blockMs: 10 * 60_000 });
  if (!rate.allowed) return NextResponse.json({ error: "更新发布过于频繁，请稍后再试" }, { status: 429, headers: { "Retry-After": String(rate.retryAfterSec) } });
  try {
    const admin = await getAdminSession();
    if (!admin) return NextResponse.json({ error: "未登录或非管理员" }, { status: 401 });
    if (!admin.isSuperAdmin) {
      return NextResponse.json({ error: "仅超级管理员可发布桌面更新" }, { status: 403 });
    }
    const body = await req.json().catch(() => null);
    if (!body || typeof body.mainJs !== "string") {
      return NextResponse.json({ error: "缺少 mainJs" }, { status: 400 });
    }
    const version = String(body.version || "").trim();
    if (!/^\d+\.\d+\.\d+$/.test(version)) {
      return NextResponse.json({ error: "version 需为 x.y.z" }, { status: 400 });
    }
    if (Buffer.byteLength(body.mainJs, "utf8") > 2 * 1024 * 1024) {
      return NextResponse.json({ error: "main.js 过大(>2MB)" }, { status: 400 });
    }
    const notes = typeof body.notes === "string" ? body.notes.slice(0, 500) : "";
    const result = await uploadMain(body.mainJs, version, notes);
    await writeAuditLog({
      admin: { id: admin.id, name: admin.name },
      action: "desktopUpdate.main",
      detail: { msg: `发布桌面主进程 v${version}` },
    });
    return NextResponse.json(result);
  } catch (err) {
    console.error("[admin/desktop-update/main POST]", err);
    return NextResponse.json({ error: err instanceof Error ? err.message : "发布失败" }, { status: 500 });
  }
}
