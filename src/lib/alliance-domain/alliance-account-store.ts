import type { SupabaseClient } from "@supabase/supabase-js";

/** 联盟专属成员最小读取模型，不依赖旧交易站 public.members。 */
export interface AllianceMemberRecord {
  id: number;
  display_name: string;
  login_name: string | null;
  role: "admin" | "member";
  active: boolean;
}

export interface AllianceAccountRecord {
  account_id: string;
  member_id: number | null;
  account_kind: "member" | "team" | "service" | "system";
  status: "active" | "frozen" | "closed";
}

export function allianceAccountId(memberId: number, prefixed = false): string {
  if (!Number.isSafeInteger(memberId) || memberId <= 0) {
    throw new Error("联盟成员 ID 无效");
  }
  return prefixed ? `member:${memberId}` : String(memberId);
}

/** 只从联盟专属成员表读取，调用方不应回退到 public.members。 */
export async function readAllianceMember(
  client: SupabaseClient,
  memberId: number,
): Promise<{ data: AllianceMemberRecord | null; error: unknown }> {
  if (!Number.isSafeInteger(memberId) || memberId <= 0) {
    return { data: null, error: new Error("联盟成员 ID 无效") };
  }
  const result = await client
    .from("alliance_members")
    .select("id,display_name,login_name,role,active")
    .eq("id", memberId)
    .maybeSingle();
  return { data: (result.data as AllianceMemberRecord | null) ?? null, error: result.error };
}

/** 只从联盟专属账户表读取，积分台账账户不得直接解析为旧会员表。 */
export async function readAllianceAccount(
  client: SupabaseClient,
  accountId: string,
): Promise<{ data: AllianceAccountRecord | null; error: unknown }> {
  const normalized = accountId.trim();
  if (!normalized || normalized.length > 160) {
    return { data: null, error: new Error("联盟账户键无效") };
  }
  const result = await client
    .from("alliance_accounts")
    .select("account_id,member_id,account_kind,status")
    .eq("account_id", normalized)
    .maybeSingle();
  return { data: (result.data as AllianceAccountRecord | null) ?? null, error: result.error };
}

/** 供身份、订单和台账读取层共用的迁移缺失判断。 */
export function isAllianceIsolationMissingError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? "");
  return /alliance_(members|accounts)|relation .* does not exist|迁移尚未执行/i.test(message);
}
