import "server-only";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin, AdminAuthError } from "@/lib/auth/admin";
import { getAdminSession } from "@/lib/auth/permissions";
import { writeAuditLog } from "@/lib/auth/permissions";
import {
  getMarketSettings,
  setMarketSettings,
  getMarketGrants,
  revokeMarketGrant,
  DEFAULT_MARKET_SETTINGS,
  type MarketSettings,
} from "@/lib/data/market";
import { getSupabaseClient } from "@/storage/database/supabase-client";

export const dynamic = "force-dynamic";

/** 后台「黑市权限」：GET 配置+开通记录+等级名单；PUT 保存配置；DELETE 撤销开通（仅超管） */

async function requireSuperAdmin() {
  const session = await requireAdmin();
  const admin = await getAdminSession();
  if (!admin?.isSuperAdmin) throw new AdminAuthError("仅超级管理员可管理黑市权限");
  return session;
}

async function loadGrantsWithNames() {
  const grants = await getMarketGrants();
  const ids = Object.keys(grants).map(Number).filter((x) => Number.isFinite(x));
  const nameMap = new Map<number, string>();
  if (ids.length > 0) {
    const client = getSupabaseClient();
    const { data } = await client.from("members").select("id, name").in("id", ids);
    for (const r of (data ?? []) as { id: number; name: string }[]) nameMap.set(r.id, r.name);
  }
  return Object.entries(grants)
    .map(([id, g]) => ({ memberId: Number(id), memberName: nameMap.get(Number(id)) ?? `#${id}`, ...g }))
    .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
}

export async function GET() {
  try {
    await requireSuperAdmin();
    const { settings, exists } = await getMarketSettings();
    const client = getSupabaseClient();
    const { data: levels } = await client.from("member_levels").select("id, name, markup, active").order("markup", { ascending: false });
    const levelList = (levels ?? []).map((r: { id: number; name: string; markup: number; active: boolean }) => r);

    // 首次打开（key 未配置）时，默认勾选「黄金及以上」= 加成率 ≤ 金牌档（markup 存小数，0.3 = +30%）的启用等级
    let effective = settings;
    if (!exists) {
      const fallbackIds = levelList.filter((l) => l.active && l.markup <= 0.3).map((l) => l.id);
      effective = {
        ...DEFAULT_MARKET_SETTINGS,
        allowedLevelIds: fallbackIds.length ? fallbackIds : [],
      };
    }

    return NextResponse.json({
      data: {
        settings: effective,
        exists,
        levels: levelList,
        grants: await loadGrantsWithNames(),
      },
    });
  } catch (err) {
    if (err instanceof AdminAuthError) {
      return NextResponse.json({ error: "未登录或无权限" }, { status: err.message.includes("超级") ? 403 : 401 });
    }
    console.error("[admin/market-access GET]", err);
    return NextResponse.json({ error: err instanceof Error ? err.message : "加载失败" }, { status: 500 });
  }
}

const putSchema = z.object({
  settings: z.object({
    enabled: z.boolean(),
    allowedLevelIds: z.array(z.number().int().positive()).max(50),
    monthlyPrice: z.number().min(0).max(9_999_999_999),
    hourlyPrice: z.number().min(0).max(9_999_999_999),
    hourlyMinutes: z.number().int().min(1).max(60 * 24 * 30),
  }),
});

export async function PUT(req: NextRequest) {
  try {
    const session = await requireSuperAdmin();
    const parsed = putSchema.safeParse(await req.json());
    if (!parsed.success) return NextResponse.json({ error: "参数不合法" }, { status: 400 });
    const next: MarketSettings = parsed.data.settings;
    await setMarketSettings(next);
    await writeAuditLog({
      admin: { id: session.id, name: session.name },
      action: "marketAccess.update",
      targetType: "app_settings",
      detail: { settings: next },
    });
    return NextResponse.json({ data: { ok: true } });
  } catch (err) {
    if (err instanceof AdminAuthError) {
      return NextResponse.json({ error: err.message }, { status: err.message.includes("超级") ? 403 : 401 });
    }
    console.error("[admin/market-access PUT]", err);
    return NextResponse.json({ error: err instanceof Error ? err.message : "保存失败" }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const session = await requireSuperAdmin();
    const memberId = Number(new URL(req.url).searchParams.get("memberId"));
    if (!Number.isFinite(memberId) || memberId <= 0) return NextResponse.json({ error: "参数不合法" }, { status: 400 });
    await revokeMarketGrant(memberId);
    await writeAuditLog({
      admin: { id: session.id, name: session.name },
      action: "marketAccess.revoke",
      targetType: "member",
      targetId: memberId,
      detail: { revoked: true },
    });
    return NextResponse.json({ data: { ok: true } });
  } catch (err) {
    if (err instanceof AdminAuthError) {
      return NextResponse.json({ error: err.message }, { status: err.message.includes("超级") ? 403 : 401 });
    }
    console.error("[admin/market-access DELETE]", err);
    return NextResponse.json({ error: err instanceof Error ? err.message : "撤销失败" }, { status: 500 });
  }
}
