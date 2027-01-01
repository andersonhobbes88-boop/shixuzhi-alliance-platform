import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireSuperAdmin, writeAuditLog } from "@/lib/auth/permissions";
import { listBannedWords } from "@/lib/data/content";
import { suggestBannedWords } from "@/lib/ai/banned-words-assist";

export const dynamic = "force-dynamic";
export const maxDuration = 180;

/** AI 辅助补全违禁词候选（仅核心超级管理员；候选由管理员确认后再入库） */

const bodySchema = z.object({
  category: z.string().trim().max(20).default(""),
  keywords: z.string().trim().max(200).optional(),
});

export async function POST(request: NextRequest) {
  let admin;
  try {
    admin = await requireSuperAdmin();
  } catch (err) {
    const msg = err instanceof Error ? err.message : "无权限";
    return NextResponse.json({ error: msg }, { status: 403 });
  }

  const body = await request.json().catch(() => ({}));
  const parsed = bodySchema.safeParse(body ?? {});
  if (!parsed.success) return NextResponse.json({ error: "参数不合法" }, { status: 400 });

  try {
    const words = await listBannedWords();
    const suggestions = await suggestBannedWords(request, {
      category: parsed.data.category,
      keywords: parsed.data.keywords,
      existing: words.map((w) => w.word),
    });
    await writeAuditLog({
      admin: { id: admin.id, name: admin.name },
      action: "banned_words.ai_suggest",
      detail: { category: parsed.data.category, keywords: parsed.data.keywords ?? "", count: suggestions.length },
    });
    return NextResponse.json({ data: { suggestions, category: parsed.data.category || "AI 补全" } });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "AI 补全失败" }, { status: 500 });
  }
}
