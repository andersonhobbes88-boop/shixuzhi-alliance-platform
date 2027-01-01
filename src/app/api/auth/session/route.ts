import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/admin";
import { getLevel } from "@/lib/data/shop";
import { getSupabase } from "@/storage/database/supabase-client";
import { isAllianceIsolatedMode } from "@/lib/auth/db-mode";

export const dynamic = "force-dynamic";

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ data: { user: null, admin: false } });
  let creditLimit = isAllianceIsolatedMode() ? session.creditLimit : 0;
  let levelName: string | null = session.levelName;
  let levelSortOrder: number | null = session.levelSortOrder;
  let levelIconUrl: string | null = session.levelIconUrl;
  if (session.levelId && !isAllianceIsolatedMode()) {
    const lv = await getLevel(session.levelId);
    creditLimit = lv?.creditLimit ?? 0;
    levelName = lv?.name ?? levelName;
    levelSortOrder = lv?.sortOrder ?? levelSortOrder;
    levelIconUrl = lv?.iconUrl ?? levelIconUrl;
  }
  let isSuperAdmin = false;
  let adminPermissions: string[] = [];
  if (session.role === "admin") {
    const { data } = await getSupabase()
      .from(isAllianceIsolatedMode() ? "alliance_members" : "members")
      .select("is_super_admin,admin_permissions")
      .eq("id", session.id)
      .maybeSingle();
    isSuperAdmin = session.id === 1 || Boolean((data as { is_super_admin?: boolean } | null)?.is_super_admin);
    const raw = (data as { admin_permissions?: string[] | null } | null)?.admin_permissions;
    adminPermissions = Array.isArray(raw) ? raw : [];
  }
  return NextResponse.json({
    data: {
      user: {
        id: session.id,
        name: session.name,
        loginName: session.loginName,
        role: session.role,
        levelId: session.levelId,
        levelName,
        levelSortOrder,
        levelIconUrl,
        balance: session.balance,
        creditLimit,
        canRecycle: session.canRecycle,
        mustChangePassword: session.mustChangePassword,
        isSuperAdmin: session.role === "admin" ? isSuperAdmin : false,
        adminPermissions: session.role === "admin" ? (isSuperAdmin ? ["*"] : adminPermissions) : [],
      },
      admin: session.admin,
      isSuperAdmin: session.role === "admin" ? isSuperAdmin : false,
    },
  });
}

