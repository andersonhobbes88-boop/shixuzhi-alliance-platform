import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth/admin";
import { writeAuditLog } from "@/lib/auth/permissions";
import { getWatermarkEnabled, setWatermarkEnabled } from "@/lib/data/watermark-setting";

export const dynamic = "force-dynamic";

/** 读取后台水印开关（仅管理员） */
export async function GET() {
  try {
    const session = await requireAdmin();
    const enabled = await getWatermarkEnabled();
    void session;
    return NextResponse.json({ data: { enabled } });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message || "无权限" }, { status: 401 });
  }
}

const putSchema = z.object({ enabled: z.boolean() });

/** 修改后台水印开关（仅管理员，落审计） */
export async function PUT(request: NextRequest) {
  let session;
  try {
    session = await requireAdmin();
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message || "无权限" }, { status: 401 });
  }
  const body = await request.json().catch(() => null);
  const parsed = putSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "参数不合法" }, { status: 400 });
  }
  try {
    await setWatermarkEnabled(parsed.data.enabled);
    await writeAuditLog({
      admin: { id: session.id, name: session.name },
      action: "watermark.set",
      targetType: "app_settings",
      targetId: "admin_watermark_enabled",
      detail: { enabled: parsed.data.enabled },
    });
    return NextResponse.json({ data: { enabled: parsed.data.enabled } });
  } catch (err) {
    console.error("[watermark] save failed:", err);
    return NextResponse.json({ error: "保存水印配置失败" }, { status: 500 });
  }
}
