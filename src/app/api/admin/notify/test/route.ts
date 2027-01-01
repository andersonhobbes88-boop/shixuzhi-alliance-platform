// 通知推送测试发送：可选指定接收人 id（body.subscriberId），未指定发给全部启用接收人
import "server-only";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getAdminSession } from "@/lib/auth/permissions";
import { sendNtfyTestMessage } from "@/lib/data/notify";
import { rejectCrossOriginRequest } from "@/lib/auth/request-security";

const testSchema = z.object({ subscriberId: z.number().int().positive().optional() });

function errorResponse(err: unknown): NextResponse {
  const message = err instanceof Error ? err.message : "未知错误";
  if (message.includes("未登录") || message.includes("无权限")) {
    return NextResponse.json({ error: message }, { status: 401 });
  }
  console.error("[notify-test] 处理失败:", err);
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
    const parsed = testSchema.safeParse(await request.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json({ error: "参数不合法" }, { status: 400 });
    }
    const result = await sendNtfyTestMessage(parsed.data.subscriberId);
    return NextResponse.json({ data: result });
  } catch (err) {
    return errorResponse(err);
  }
}
