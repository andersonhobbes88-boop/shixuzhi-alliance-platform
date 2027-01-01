// 通知推送全局设置：GET 读全部（全局+接收人+管理员列表），PUT 保存全局
import "server-only";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getAdminSession } from "@/lib/auth/permissions";
import { rejectCrossOriginRequest } from "@/lib/auth/request-security";
import {
  DEFAULT_GLOBAL_SETTINGS,
  getNotifyGlobalSettings,
  listNotifyAdmins,
  listNotifySubscribers,
  saveNotifyGlobalSettings,
} from "@/lib/data/notify";

const globalSchema = z.object({
  ntfyEnabled: z.boolean(),
  ntfyServer: z
    .string()
    .trim()
    .regex(/^https?:\/\//i, "服务器地址必须是 http(s) 链接")
    .max(200)
    .optional()
    .default(DEFAULT_GLOBAL_SETTINGS.ntfyServer),
});

function errorResponse(err: unknown): NextResponse {
  const message = err instanceof Error ? err.message : "未知错误";
  if (message.includes("未登录") || message.includes("无权限")) {
    return NextResponse.json({ error: message }, { status: 401 });
  }
  console.error("[notify-api] 处理失败:", err);
  return NextResponse.json({ error: message || "服务器繁忙，请稍后再试" }, { status: 500 });
}

export async function GET() {
  try {
    const admin = await getAdminSession();
    if (!admin) {
      return NextResponse.json({ error: "未登录或无权限" }, { status: 401 });
    }
    if (!admin.isSuperAdmin) {
      return NextResponse.json({ error: "通知推送仅核心管理员可管理" }, { status: 403 });
    }
    const [global, subscribers, admins] = await Promise.all([
      getNotifyGlobalSettings(),
      listNotifySubscribers(),
      listNotifyAdmins(),
    ]);
    return NextResponse.json({ data: { global, subscribers, admins } });
  } catch (err) {
    return errorResponse(err);
  }
}

export async function PUT(request: NextRequest) {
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
    const parsed = globalSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "参数不合法" }, { status: 400 });
    }
    await saveNotifyGlobalSettings(parsed.data);
    return NextResponse.json({ data: { ok: true } });
  } catch (err) {
    return errorResponse(err);
  }
}
