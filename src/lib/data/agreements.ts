import "server-only";
import docs from "@/lib/content/policies.json";
import { getSupabase } from "@/storage/database/supabase-client";
import {
  LOADOUT_AGREEMENT_TEXT,
  REGISTER_AGREEMENT_TEXT,
  REGISTER_AGREEMENT_TITLE,
} from "@/lib/content/agreement";

export type AgreementKind = keyof typeof docs | "register" | "loadout_share";

export const AGREEMENT_KIND_LABELS: Record<AgreementKind, string> = {
  register: "用户协议", privacy:"隐私政策",third_party:"第三方信息处理",about:"关于本站",
  loadout_share: "配装方案共享上传须知",
};

export interface AgreementView {
  id: number | null;
  kind: AgreementKind;
  version: number;
  title: string;
  content: string;
  summary: string | null;
  active: boolean;
  publishedBy: number | null;
  publishedByName: string | null;
  publishedAt: string | null;
  /** 库中暂无该协议（使用内置种子文案兜底） */
  isSeed?: boolean;
}

interface AgreementRow {
  id: number;
  kind: string;
  version: number;
  title: string;
  content: string;
  summary: string | null;
  active: boolean;
  published_by: number | null;
  published_by_name: string | null;
  published_at: string;
}

function seedAgreement(kind: AgreementKind): AgreementView {
  if(kind!=="register"&&kind!=="loadout_share")return {...seedAgreement("register"),kind,...docs[kind]}
  return kind === "register"
    ? {
        id: null,
        kind,
        version: 1,
        title: REGISTER_AGREEMENT_TITLE,
        content: REGISTER_AGREEMENT_TEXT,
        summary: null,
        active: true,
        publishedBy: null,
        publishedByName: null,
        publishedAt: null,
        isSeed: true,
      }
    : {
        id: null,
        kind,
        version: 1,
        title: "《配装方案共享上传须知》",
        content: LOADOUT_AGREEMENT_TEXT,
        summary: null,
        active: true,
        publishedBy: null,
        publishedByName: null,
        publishedAt: null,
        isSeed: true,
      };
}

function shapeAgreement(row: AgreementRow): AgreementView {
  return {
    id: row.id,
    kind: row.kind as AgreementKind,
    version: row.version,
    title: row.title,
    content: row.content,
    summary: row.summary,
    active: row.active,
    publishedBy: row.published_by,
    publishedByName: row.published_by_name,
    publishedAt: row.published_at,
  };
}

/** 当前生效版本的协议；库中未初始化时回退内置种子文案（保证注册/共享流程可用） */
export async function getCurrentAgreement(kind: AgreementKind): Promise<AgreementView> {
  // 注册页必须在数据库首次迁移前也能打开。数据库不可用或协议表尚未创建时，
  // 使用随站内置的当前版本文案，后端恢复后再读取已发布版本。
  try {
    const db = getSupabase();
    const { data, error } = await db
      .from("agreements")
      .select("*")
      .eq("kind", kind)
      .eq("active", true)
      .order("version", { ascending: false })
      .limit(1);
    if (error) return seedAgreement(kind);
    const row = (data as AgreementRow[] | null)?.[0];
    return row ? shapeAgreement(row) : seedAgreement(kind);
  } catch {
    return seedAgreement(kind);
  }
}

/** 协议全部历史版本（后台管理用，版本倒序） */
export async function listAgreements(kind: AgreementKind): Promise<AgreementView[]> {
  const db = getSupabase();
  const { data, error } = await db
    .from("agreements")
    .select("*")
    .eq("kind", kind)
    .order("version", { ascending: false });
  if (error) return [seedAgreement(kind)];
  const rows = (data as AgreementRow[] | null) ?? [];
  return rows.length > 0 ? rows.map(shapeAgreement) : [seedAgreement(kind)];
}

/**
 * 发布协议新版本：该 kind 下旧版本全部置 active=false，新版本置 active=true。
 * 版本号 = 历史最大版本 + 1（版本只增不减，历史不可修改）。
 */
export async function publishAgreement(input: {
  kind: AgreementKind;
  title?: string;
  content: string;
  summary?: string | null;
  operator: { id: number; name: string };
}): Promise<AgreementView> {
  const db = getSupabase();
  const { data: maxRow } = await db
    .from("agreements")
    .select("version")
    .eq("kind", input.kind)
    .order("version", { ascending: false })
    .limit(1);
  const nextVersion = ((maxRow as { version: number }[] | null)?.[0]?.version ?? 1) + 1;
  const current = await getCurrentAgreement(input.kind);

  const { data: inserted, error } = await db
    .from("agreements")
    .insert({
      kind: input.kind,
      version: nextVersion,
      title: input.title?.trim() || current.title,
      content: input.content,
      summary: input.summary?.trim() || null,
      active: true,
      published_by: input.operator.id,
      published_by_name: input.operator.name,
      published_at: new Date().toISOString(),
    })
    .select("*")
    .single();
  if (error) throw error;
  // 新版本生效后，旧版本全部退役（不影响已有签署记录）
  await db
    .from("agreements")
    .update({ active: false })
    .eq("kind", input.kind)
    .neq("version", nextVersion);
  return shapeAgreement(inserted as AgreementRow);
}

/**
 * 电子签章：记录用户同意协议时的版本与协议原文快照。
 * append-only——同人同协议同版本仅一条，落库后不可修改、不可撤销。
 */
export async function signAgreement(
  memberId: number,
  kind: AgreementKind,
  version: number,
  contentSnapshot: string
): Promise<void> {
  const db = getSupabase();
  const { error } = await db.from("agreement_signatures").upsert(
    {
      member_id: memberId,
      kind,
      version,
      content_snapshot: contentSnapshot,
      agreed_at: new Date().toISOString(),
    },
    { onConflict: "member_id,kind,version", ignoreDuplicates: true }
  );
  if (error) throw error;
}

interface SignatureRow {
  id: number;
  member_id: number;
  kind: string;
  version: number;
  content_snapshot: string;
  agreed_at: string;
}

export interface AgreementSignatureView {
  id: number;
  kind: AgreementKind;
  kindLabel: string;
  version: number;
  contentSnapshot: string;
  agreedAt: string;
}

function shapeSignature(row: SignatureRow): AgreementSignatureView {
  const kind = row.kind as AgreementKind;
  return {
    id: row.id,
    kind,
    kindLabel: AGREEMENT_KIND_LABELS[kind] ?? row.kind,
    version: row.version,
    contentSnapshot: row.content_snapshot,
    agreedAt: row.agreed_at,
  };
}

/** 会员最新一次签署的协议（按版本倒序取第一条） */
export async function getMemberSignature(
  memberId: number,
  kind: AgreementKind
): Promise<AgreementSignatureView | null> {
  const db = getSupabase();
  const { data, error } = await db
    .from("agreement_signatures")
    .select("*")
    .eq("member_id", memberId)
    .eq("kind", kind)
    .order("version", { ascending: false })
    .limit(1);
  if (error) return null;
  const row = (data as SignatureRow[] | null)?.[0];
  return row ? shapeSignature(row) : null;
}

/** 会员全部签署记录（个人中心「我的协议」，倒序） */
export async function getMemberSignatures(memberId: number): Promise<AgreementSignatureView[]> {
  const db = getSupabase();
  const { data, error } = await db
    .from("agreement_signatures")
    .select("*")
    .eq("member_id", memberId)
    .order("agreed_at", { ascending: false });
  if (error) return [];
  return ((data as SignatureRow[] | null) ?? []).map(shapeSignature);
}
