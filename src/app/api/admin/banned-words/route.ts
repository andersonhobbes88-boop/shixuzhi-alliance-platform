import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireSuperAdmin, writeAuditLog } from "@/lib/auth/permissions";
import { listBannedWords, addBannedWords, updateBannedWord, deleteBannedWord } from "@/lib/data/content";

export const dynamic = "force-dynamic";

/** 违禁词库管理（仅核心超级管理员） */
export async function GET() {
  try {
    const admin = await requireSuperAdmin();
    const words = await listBannedWords();
    return NextResponse.json({ data: words, adminId: admin.id });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "无权限";
    return NextResponse.json({ error: msg }, { status: 403 });
  }
}

const addSchema = z.object({
  words: z
    .array(z.object({ word: z.string().trim().min(1).max(64), category: z.string().trim().max(20).default("其他") }))
    .min(1)
    .max(200),
});

const patchSchema = z.object({
  id: z.number().int().positive(),
  word: z.string().trim().min(1).max(64).optional(),
  category: z.string().trim().max(20).optional(),
});

const deleteSchema = z.object({ id: z.number().int().positive() });

export async function POST(request: NextRequest) {
  try {
    const admin = await requireSuperAdmin();
    const body = await request.json().catch(() => null);
    const parsed = addSchema.safeParse(body);
    if (!parsed.success) return NextResponse.json({ error: "参数不合法" }, { status: 400 });
    const result = await addBannedWords(parsed.data.words);
    await writeAuditLog({
      admin: { id: admin.id, name: admin.name },
      action: "banned_words.add",
      detail: { words: parsed.data.words.map((w) => w.word), added: result.added, skipped: result.skipped },
    });
    const words = await listBannedWords();
    return NextResponse.json({ data: words, result });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "无权限";
    return NextResponse.json({ error: msg }, { status: 403 });
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const admin = await requireSuperAdmin();
    const body = await request.json().catch(() => null);
    const parsed = patchSchema.safeParse(body);
    if (!parsed.success) return NextResponse.json({ error: "参数不合法" }, { status: 400 });
    const { id, ...patch } = parsed.data;
    await updateBannedWord(id, patch);
    await writeAuditLog({
      admin: { id: admin.id, name: admin.name },
      action: "banned_words.update",
      targetId: id,
      detail: patch,
    });
    const words = await listBannedWords();
    return NextResponse.json({ data: words });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "无权限";
    return NextResponse.json({ error: msg }, { status: 403 });
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const admin = await requireSuperAdmin();
    const body = await request.json().catch(() => null);
    const parsed = deleteSchema.safeParse(body);
    if (!parsed.success) return NextResponse.json({ error: "参数不合法" }, { status: 400 });
    await deleteBannedWord(parsed.data.id);
    await writeAuditLog({
      admin: { id: admin.id, name: admin.name },
      action: "banned_words.delete",
      targetId: parsed.data.id,
    });
    const words = await listBannedWords();
    return NextResponse.json({ data: words });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "无权限";
    return NextResponse.json({ error: msg }, { status: 403 });
  }
}
