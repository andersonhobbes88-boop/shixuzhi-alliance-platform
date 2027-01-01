import "server-only";

import { getSupabase } from "@/storage/database/supabase-client";
import { BANNED_WORD_SEEDS } from "@/lib/content/banned-words-seed";
import {
  getCurrentAgreement,
  signAgreement,
  getMemberSignature,
} from "@/lib/data/agreements";

export interface BannedWordRow {
  id: number;
  word: string;
  category: string;
  enabled: boolean;
  createdAt: string;
}

function shape(r: Record<string, unknown>): BannedWordRow {
  return {
    id: Number(r.id),
    word: String(r.word ?? ""),
    category: String(r.category ?? "其他"),
    enabled: Boolean(r.enabled),
    createdAt: String(r.created_at ?? ""),
  };
}

/** 幂等补齐种子词库：缺失的种子词自动补插（新版本新增词可自动生效） */
async function ensureSeeded(): Promise<void> {
  const db = getSupabase();
  const { data } = await db.from("banned_words").select("word");
  const existing = new Set((data ?? []).map((r) => String((r as { word?: unknown }).word ?? "")));
  const missing = BANNED_WORD_SEEDS.filter((s) => !existing.has(s.word)).map((s) => ({ word: s.word, category: s.category }));
  if (missing.length === 0) return;
  const { error } = await db.from("banned_words").upsert(missing, { onConflict: "word", ignoreDuplicates: true });
  if (!error) auditCache = null;
}

/** 审核用词库缓存（30s TTL，后台增删改后立即失效） */
let auditCache: { at: number; rows: BannedWordRow[] } | null = null;
const AUDIT_CACHE_TTL = 30_000;

export function invalidateBannedWordsCache(): void {
  auditCache = null;
}

/** 生效中的违禁词（内容审核用）：词库不再区分启停，全部词一律生效 */
export async function listEnabledBannedWords(): Promise<BannedWordRow[]> {
  if (auditCache && Date.now() - auditCache.at < AUDIT_CACHE_TTL) return auditCache.rows;
  await ensureSeeded();
  const db = getSupabase();
  const { data, error } = await db.from("banned_words").select("*");
  if (error) return [];
  const rows = (data ?? []).map((r) => shape(r as Record<string, unknown>));
  auditCache = { at: Date.now(), rows };
  return rows;
}

/** 全量词库（后台管理用）；表为空时回填种子词 */
export async function listBannedWords(): Promise<BannedWordRow[]> {
  const db = getSupabase();
  const { data, error } = await db.from("banned_words").select("*").order("category").order("id");
  if (error) return [];
  const rows = (data ?? []) as Record<string, unknown>[];
  if (rows.length === 0) {
    // 首次访问：回填种子词库
    const seeds = BANNED_WORD_SEEDS.map((s) => ({ word: s.word, category: s.category }));
    const inserted = await db.from("banned_words").insert(seeds).select("*").order("category").order("id");
    if (!inserted.error) {
      auditCache = null;
      return (inserted.data ?? []).map((r) => shape(r as Record<string, unknown>));
    }
    return [];
  }
  return rows.map(shape);
}

export async function addBannedWords(items: { word: string; category: string }[]): Promise<{ added: number; skipped: number }> {
  if (items.length === 0) return { added: 0, skipped: 0 };
  const db = getSupabase();
  const rows = items
    .map((i) => ({ word: i.word.trim(), category: i.category.trim() || "其他" }))
    .filter((i) => i.word.length > 0);
  const { data } = await db.from("banned_words").insert(rows).select("id");
  auditCache = null;
  return { added: data?.length ?? 0, skipped: rows.length - (data?.length ?? 0) };
}

export async function updateBannedWord(id: number, patch: { word?: string; category?: string; enabled?: boolean }): Promise<void> {
  const db = getSupabase();
  const upd: Record<string, unknown> = {};
  if (patch.word !== undefined) upd.word = patch.word.trim();
  if (patch.category !== undefined) upd.category = patch.category.trim() || "其他";
  if (patch.enabled !== undefined) upd.enabled = patch.enabled;
  if (Object.keys(upd).length === 0) return;
  await db.from("banned_words").update(upd).eq("id", id);
  auditCache = null;
}

export async function deleteBannedWord(id: number): Promise<void> {
  const db = getSupabase();
  await db.from("banned_words").delete().eq("id", id);
  auditCache = null;
}

export async function setBannedWordEnabled(id: number, enabled: boolean): Promise<void> {
  const db = getSupabase();
  await db.from("banned_words").update({ enabled }).eq("id", id);
}

/**
 * 记录会员同意配装方案共享须知（电子签章：版本 + 协议原文快照，不可修改/撤销）。
 * 同意即签署当前生效版本；协议更新后再次共享会要求重新同意新版本。
 */
export async function markLoadoutAgreed(memberId: number): Promise<void> {
  const current = await getCurrentAgreement("loadout_share");
  await signAgreement(memberId, "loadout_share", current.version, current.content);
}

/** 查询会员是否已同意共享须知的当前生效版本（供 GET mine 下发 agreed） */
export async function hasLoadoutAgreed(memberId: number): Promise<boolean> {
  const current = await getCurrentAgreement("loadout_share");
  if (current.isSeed) return true; // 协议未初始化时不阻塞共享流程
  const signed = await getMemberSignature(memberId, "loadout_share");
  return Boolean(signed && signed.version >= current.version);
}
