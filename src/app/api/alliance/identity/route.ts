import { NextRequest, NextResponse } from "next/server";
import { createHash } from "node:crypto";
import { z } from "zod";
import { getSession } from "@/lib/auth/admin";
import { encryptField } from "@/lib/auth/crypto";
import { getSupabase } from "@/storage/database/supabase-client";
import { checkRateLimit, getClientIp } from "@/lib/auth/rate-limit";
import { rejectCrossOriginRequest } from "@/lib/auth/request-security";
import { readAllianceMember, isAllianceIsolationMissingError } from "@/lib/alliance-domain/alliance-account-store";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  gameId: z.string().trim().min(2).max(64),
  currentGuild: z.string().trim().max(64).default(""),
  guildVisible: z.boolean().default(false),
  evidenceDataUrl: z.string().trim().max(8_000_000).optional(),
});

function isSupportedEvidence(dataUrl: string): boolean {
  const match = /^data:image\/(png|jpe?g|webp);base64,([A-Za-z0-9+/=_-]+)$/i.exec(dataUrl);
  if (!match) return false;
  const raw = match[2].replace(/-/g, "+").replace(/_/g, "/");
  let bytes: Buffer;
  try { bytes = Buffer.from(raw, "base64"); } catch { return false; }
  if (!bytes.length || bytes.length > 2 * 1024 * 1024) return false;
  const kind = match[1].toLowerCase();
  if (kind === "png") return bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  if (kind === "jpg" || kind === "jpeg") return bytes.length >= 3 && bytes.subarray(0, 3).equals(Buffer.from([255, 216, 255]));
  return bytes.length >= 12 && bytes.subarray(0, 4).toString("ascii") === "RIFF" && bytes.subarray(8, 12).toString("ascii") === "WEBP";
}


async function requireAllianceIdentityMember(memberId: number): Promise<NextResponse | null> {
  const result = await readAllianceMember(getSupabase(), memberId);
  if (result.error) {
    const detail = isAllianceIsolationMissingError(result.error)
      ? "联盟身份迁移尚未执行"
      : "联盟身份成员读取失败";
    return NextResponse.json({ error: detail }, { status: 503 });
  }
  if (!result.data || !result.data.active) {
    return NextResponse.json({ error: "联盟成员不存在或已停用" }, { status: 403 });
  }
  return null;
}

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "请先登录联盟平台" }, { status: 401 });
  const memberError = await requireAllianceIdentityMember(session.id);
  if (memberError) return memberError;
  const { data, error } = await getSupabase().from("alliance_identity_verifications").select(
    "member_id,game_id,current_guild,guild_visible,status,verified_at,updated_at",
  ).eq("member_id", session.id).maybeSingle();
  if (error) return NextResponse.json({ error: "读取游戏身份失败" }, { status: 500 });
  return NextResponse.json({ data: data ?? null });
}

export async function POST(request: NextRequest) {
  const originError = rejectCrossOriginRequest(request);
  if (originError) return originError;
  const rate = checkRateLimit(`alliance-identity:${getClientIp(request)}`, { windowMs: 10 * 60_000, max: 5, blockMs: 10 * 60_000 });
  if (!rate.allowed) return NextResponse.json({ error: "身份提交过于频繁，请稍后再试" }, { status: 429, headers: { "Retry-After": String(rate.retryAfterSec) } });
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "请先登录联盟平台" }, { status: 401 });
  const memberError = await requireAllianceIdentityMember(session.id);
  if (memberError) return memberError;
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message || "身份信息不完整" }, { status: 400 });
  const { gameId, currentGuild, guildVisible, evidenceDataUrl } = parsed.data;
  if (evidenceDataUrl && !isSupportedEvidence(evidenceDataUrl)) return NextResponse.json({ error: "身份截图只允许真实的 PNG、JPEG 或 WebP，且解码后不超过 2 MB" }, { status: 400 });
  const now = new Date().toISOString();
  const evidenceCiphertext = evidenceDataUrl ? encryptField(evidenceDataUrl) : "";
  const evidenceSha256 = evidenceDataUrl ? createHash("sha256").update(evidenceDataUrl).digest("hex") : "";
  const { data, error } = await getSupabase().from("alliance_identity_verifications").upsert({
    member_id: session.id,
    game_id: gameId,
    current_guild: currentGuild,
    guild_visible: guildVisible,
    evidence_ciphertext: evidenceCiphertext,
    evidence_sha256: evidenceSha256,
    status: "pending",
    verified_by: null,
    verified_at: null,
    updated_at: now,
  }, { onConflict: "member_id" }).select("member_id,game_id,current_guild,guild_visible,status,verified_at,updated_at").single();
  if (error) return NextResponse.json({ error: "保存游戏身份失败" }, { status: 500 });
  return NextResponse.json({ data }, { status: 201 });
}
