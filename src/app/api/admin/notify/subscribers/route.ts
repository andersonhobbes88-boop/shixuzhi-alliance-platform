// 通知推送接收人管理：POST 新建/更新（按管理员唯一），DELETE 删除
import "server-only";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getAdminSession } from "@/lib/auth/permissions";
import { removeNotifySubscriber, upsertNotifySubscriber } from "@/lib/data/notify";
import { rejectCrossOriginRequest } from "@/lib/auth/request-security";

const eventsSchema = z.object({
  newOrder: z.boolean(),
  newRecycle: z.boolean(),
  newTicket: z.boolean(),
  ticketReply: z.boolean(),
  newUser: z.boolean(),
});

const saveSchema = z.object({
  memberId: z.number().int().positive(),
  topic: z.string().trim().regex(/^[A-Za-z0-9_-]{1,64}$/, "Topic 只能是 1~64 位字母/数字/_/-"),
  events: eventsSchema,
  enabled: z.boolean(),
});

function errorResponse(err: unknown): NextResponse {
  const message = err instanceof Error ? err.message : "未知错误";
  if (message.includes("未登录") || message.includes("无权限")) {
    return NextResponse.json({ error: message }, { status: 401 });
  }
  console.error("[notify-subscribers] 处理失败:", err);
  return NextResponse.json({ error: message || "服务器繁忙，请稍后再试" }, { status: 500 });
}

export async function POST(request: NextRequest) {
  const originError = rejectCrossOriginRequest(request);
  if (originError) return originError;
  try {
    const admin = await getAdminSession();
    if (!admin) {
      return NextResponse.json({ error: "未登录或无权限" }, { status: 401 });
    }
    if (!admin.isSuperAdmin) {
      return NextResponse.json({ error: "通知推送仅核心管理员可管理" }, { status: 403 });
    }
    const parsed = saveSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "参数不合法" }, { status: 400 });
    }
    await upsertNotifySubscriber(parsed.data);
    return NextResponse.json({ data: { ok: true } });
  } catch (err) {
    return errorResponse(err);
  }
}

export async function DELETE(request: NextRequest) {
  const originError = rejectCrossOriginRequest(request);
  if (originError) return originError;
  try {
    const admin = await getAdminSession();
    if (!admin) {
      return NextResponse.json({ error: "未登录或无权限" }, { status: 401 });
    }
    if (!admin.isSuperAdmin) {
      return NextResponse.json({ error: "通知推送仅核心管理员可管理" }, { status: 403 });
    }
    const id = Number(new URL(request.url).searchParams.get("id"));
    if (!Number.isInteger(id) || id <= 0) {
      return NextResponse.json({ error: "缺少有效的接收人 id" }, { status: 400 });
    }
    await removeNotifySubscriber(id);
    return NextResponse.json({ data: { ok: true } });
  } catch (err) {
    return errorResponse(err);
  }
}
