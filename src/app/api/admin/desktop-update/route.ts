import { NextRequest, NextResponse } from "next/server";
import { getAdminSession, writeAuditLog } from "@/lib/auth/permissions";
import {
  getAdminState,
  uploadZipChunk,
  rollback as doRollback,
  removeVersion,
} from "@/lib/data/desktop-update";
import { rejectCrossOriginRequest } from "@/lib/auth/request-security";
import { checkRateLimit, getClientIp } from "@/lib/auth/rate-limit";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const MAX_CHUNK = 14 * 1024 * 1024; // ≤14MB（生产网关约 16MB 上限）

async function adminCtx() {
  const admin = await getAdminSession();
  if (!admin) return { error: NextResponse.json({ error: "未登录或非管理员" }, { status: 401 }) };
  if (!admin.isSuperAdmin) return { error: NextResponse.json({ error: "仅超级管理员可操作桌面更新" }, { status: 403 }) };
  return { admin };
}

// 状态：当前版 / 历史 / 公钥 / 保留策略
export async function GET() {
  try {
    const ctx = await adminCtx();
    if (ctx.error) return ctx.error;
    return NextResponse.json(await getAdminState());
  } catch (err) {
    console.error("[admin/desktop-update GET]", err);
    return NextResponse.json({ error: err instanceof Error ? err.message : "加载失败" }, { status: 500 });
  }
}

// 分片上传整包 zip（严格按序，首片覆写、续片追加；收齐合并入库）
export async function PUT(req: NextRequest) {
  const originError = rejectCrossOriginRequest(req);
  if (originError) return originError;
  const rate = checkRateLimit(`desktop-update:${getClientIp(req)}`, { windowMs: 10 * 60_000, max: 120, blockMs: 10 * 60_000 });
  if (!rate.allowed) return NextResponse.json({ error: "更新上传过于频繁，请稍后再试" }, { status: 429, headers: { "Retry-After": String(rate.retryAfterSec) } });
  try {
    const ctx = await adminCtx();
    if (ctx.error) return ctx.error;
    const sp = req.nextUrl.searchParams;
    const version = sp.get("version") || "";
    const uploadId = sp.get("uploadId") || "";
    const index = Number(sp.get("index") || "0");
    const total = Number(sp.get("total") || "0");
    const totalSize = Number(sp.get("totalSize") || "0");
    if (!/^\d+\.\d+\.\d+$/.test(version)) return NextResponse.json({ error: "version 非法" }, { status: 400 });
    if (!uploadId || !Number.isInteger(index) || index < 0 || total <= 0) {
      return NextResponse.json({ error: "分片参数不合法" }, { status: 400 });
    }
    const buf = Buffer.from(await req.arrayBuffer());
    if (buf.length > MAX_CHUNK) return NextResponse.json({ error: "单片过大" }, { status: 413 });
    if (index >= total) return NextResponse.json({ error: "index 越界" }, { status: 400 });

    const r = await uploadZipChunk({ version, uploadId, index, total, totalSize, body: buf });
    if (index === total - 1) {
      await writeAuditLog({
        admin: { id: ctx.admin!.id, name: ctx.admin!.name },
        action: "desktopUpdate.zip",
        detail: { msg: `上传桌面整包 v${version}（${total} 片）` },
      });
    }
    return NextResponse.json({ done: r.done, index });
  } catch (err) {
    console.error("[admin/desktop-update PUT zip]", err);
    return NextResponse.json({ error: err instanceof Error ? err.message : "上传失败" }, { status: 409 });
  }
}

// 回滚：指定历史版提升为当前版（旧当前版回填历史，按版本去重）
export async function POST(req: NextRequest) {
  const originError = rejectCrossOriginRequest(req);
  if (originError) return originError;
  const rate = checkRateLimit(`desktop-update:${getClientIp(req)}`, { windowMs: 10 * 60_000, max: 20, blockMs: 10 * 60_000 });
  if (!rate.allowed) return NextResponse.json({ error: "更新操作过于频繁，请稍后再试" }, { status: 429, headers: { "Retry-After": String(rate.retryAfterSec) } });
  try {
    const ctx = await adminCtx();
    if (ctx.error) return ctx.error;
    const body = await req.json().catch(() => null);
    const version = body?.version;
    if (!version || typeof version !== "string") {
      return NextResponse.json({ error: "缺少 version" }, { status: 400 });
    }
    const state = await doRollback(version);
    await writeAuditLog({
      admin: { id: ctx.admin!.id, name: ctx.admin!.name },
      action: "desktopUpdate.rollback",
      detail: { msg: `回滚桌面版本到 v${version}` },
    });
    return NextResponse.json(state);
  } catch (err) {
    console.error("[admin/desktop-update ROLLBACK]", err);
    return NextResponse.json({ error: err instanceof Error ? err.message : "回滚失败" }, { status: 500 });
  }
}

// 删除指定历史版本（对象 + 索引），当前版禁删
export async function DELETE(req: NextRequest) {
  const originError = rejectCrossOriginRequest(req);
  if (originError) return originError;
  const rate = checkRateLimit(`desktop-update:${getClientIp(req)}`, { windowMs: 10 * 60_000, max: 20, blockMs: 10 * 60_000 });
  if (!rate.allowed) return NextResponse.json({ error: "更新操作过于频繁，请稍后再试" }, { status: 429, headers: { "Retry-After": String(rate.retryAfterSec) } });
  try {
    const ctx = await adminCtx();
    if (ctx.error) return ctx.error;
    const version = req.nextUrl.searchParams.get("version") || "";
    if (!version) return NextResponse.json({ error: "缺少 version" }, { status: 400 });
    const state = await removeVersion(version);
    await writeAuditLog({
      admin: { id: ctx.admin!.id, name: ctx.admin!.name },
      action: "desktopUpdate.delete",
      detail: { msg: `删除桌面版本 v${version}` },
    });
    return NextResponse.json(state);
  } catch (err) {
    console.error("[admin/desktop-update DELETE]", err);
    return NextResponse.json({ error: err instanceof Error ? err.message : "删除失败" }, { status: 500 });
  }
}
