import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { listAgreements, type AgreementKind } from "@/lib/data/agreements";
import { notifyAgreementUpdate } from "@/lib/data/agreement-notify";
import { requireAdmin } from "@/lib/auth/admin";
import { writeAuditLog, PermissionError } from "@/lib/auth/permissions";
import { AdminAuthError } from "@/lib/auth/admin";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

// 历史版本补发通知：管理员可对某个已发布版本稍后再通知全体用户更新要点
const notifySchema = z.object({
  kind: z.enum(["register", "loadout_share","privacy","third_party","about"]),
  version: z.number().int().positive(),
  summary: z.string().trim().max(300).optional().nullable(),
});

export async function POST(request: NextRequest) {
  try {
    const operator = await requireAdmin();
    const parsed = notifySchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "参数不合法" }, { status: 400 });
    }
    const { kind, version, summary } = parsed.data;

    // 校验该版本存在（从历史版本中找）
    const versions = await listAgreements(kind as AgreementKind);
    const target = versions.find((a) => a.version === version);
    if (!target) {
      return NextResponse.json({ error: "该协议版本不存在" }, { status: 404 });
    }

    const notified = await notifyAgreementUpdate({
      kind,
      version,
      title: target.title,
      summary: summary ?? target.summary,
      operator: { id: operator.id, name: operator.name },
    });
    await writeAuditLog({
      admin: operator,
      action: "agreement.notify",
      targetType: "agreement",
      targetId: target.id,
      detail: { title: target.title, version, notified },
      req: request,
    });

    return NextResponse.json({ data: { notified }, notice: `已通知 ${notified} 位用户` });
  } catch (err) {
    if (err instanceof AdminAuthError) {
      return NextResponse.json({ error: "未登录或无权限" }, { status: 401 });
    }
    if (err instanceof PermissionError) {
      return NextResponse.json({ error: err.message || "无权限" }, { status: err.status });
    }
    console.error("[admin/agreements/notify POST]", err);
    return NextResponse.json({ error: err instanceof Error ? err.message : "发送失败" }, { status: 500 });
  }
}
