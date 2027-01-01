import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { listAgreements, publishAgreement, type AgreementKind } from "@/lib/data/agreements";
import { notifyAgreementUpdate } from "@/lib/data/agreement-notify";
import { requireAdmin } from "@/lib/auth/admin";
import { writeAuditLog, PermissionError } from "@/lib/auth/permissions";
import { AdminAuthError } from "@/lib/auth/admin";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** 后台「协议管理」：GET 全部版本（两个协议各自倒序）；POST 发布新版本（可选立即通知全员） */

export async function GET() {
  try {
    await requireAdmin();
    const [register, loadoutShare,privacy,third_party,about] = await Promise.all([
      listAgreements("register"),
      listAgreements("loadout_share"),listAgreements("privacy"),listAgreements("third_party"),listAgreements("about"),
    ]);
    return NextResponse.json({ data: { register, loadoutShare,privacy,third_party,about } });
  } catch (err) {
    if (err instanceof AdminAuthError) {
      return NextResponse.json({ error: "未登录或无权限" }, { status: 401 });
    }
    if (err instanceof PermissionError) {
      return NextResponse.json({ error: err.message || "无权限" }, { status: err.status });
    }
    console.error("[admin/agreements GET]", err);
    return NextResponse.json({ error: err instanceof Error ? err.message : "加载失败" }, { status: 500 });
  }
}

const publishSchema = z.object({
  kind: z.enum(["register", "loadout_share","privacy","third_party","about"]),
  title: z.string().trim().max(60).optional(),
  content: z.string().trim().min(50, "协议内容太短").max(20000, "协议内容过长"),
  summary: z.string().trim().max(300).optional().nullable(),
  /** 发布后立即通知所有用户更新要点（也可之后在历史版本里补发通知） */
  notifyAll: z.boolean().optional(),
});

export async function POST(request: NextRequest) {
  try {
    const operator = await requireAdmin();
    const parsed = publishSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "参数不合法" }, { status: 400 });
    }
    const { kind, title, content, summary, notifyAll } = parsed.data;

    const published = await publishAgreement({
      kind: kind as AgreementKind,
      title,
      content,
      summary: summary ?? null,
      operator: { id: operator.id, name: operator.name },
    });
    await writeAuditLog({
      admin: operator,
      action: "agreement.publish",
      targetType: "agreement",
      targetId: published.id,
      detail: { title: published.title, version: published.version, kind, notified: Boolean(notifyAll) },
      req: request,
    });

    let notified = 0;
    if (notifyAll) {
      notified = await notifyAgreementUpdate({
        kind,
        version: published.version,
        title: published.title,
        summary: published.summary,
        operator: { id: operator.id, name: operator.name },
      });
    }

    return NextResponse.json({
      data: published,
      notified,
      notice: notifyAll
        ? `已发布 v${published.version} 并通知 ${notified} 位用户`
        : `已发布 v${published.version}，可稍后在历史版本中通知用户`,
    });
  } catch (err) {
    if (err instanceof AdminAuthError) {
      return NextResponse.json({ error: "未登录或无权限" }, { status: 401 });
    }
    if (err instanceof PermissionError) {
      return NextResponse.json({ error: err.message || "无权限" }, { status: err.status });
    }
    console.error("[admin/agreements POST]", err);
    return NextResponse.json({ error: err instanceof Error ? err.message : "发布失败" }, { status: 500 });
  }
}
