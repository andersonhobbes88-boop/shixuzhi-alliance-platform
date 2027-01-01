import "server-only";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireLogin, AdminAuthError } from "@/lib/auth/admin";
import { evaluateMarketAccess, getMarketSettings, upsertMarketGrant } from "@/lib/data/market";
import { changeBalance, InsufficientBalanceError } from "@/lib/data/shop";

export const dynamic = "force-dynamic";

const schema = z.object({
  kind: z.enum(["monthly", "hourly"]),
});

/** 黑市计算付费开通：余额扣款（consume 原子事务）→ 写开通记录 → 返回到期时间 */
export async function POST() {
 return NextResponse.json({error:"请联系游戏网站管理员开通"},{status:410})
}
// 仅保留旧处理代码作迁移参照。未导出，不能由路由调用。
async function retiredPurchase(req: NextRequest) {
  try {
    const session = await requireLogin();
    const parsed = schema.safeParse(await req.json());
    if (!parsed.success) return NextResponse.json({ error: "参数不合法" }, { status: 400 });
    const { kind } = parsed.data;

    const { settings } = await getMarketSettings();
    if (!settings.enabled) {
      return NextResponse.json({ error: "黑市计算暂未开放" }, { status: 400 });
    }

    const access = await evaluateMarketAccess({ id: session.id, role: session.role, levelId: session.levelId ?? null });
    if (access.allowed) {
      return NextResponse.json(
        { error: access.freeAccess ? "您的等级无需付费，已可直接使用" : `已有有效开通，到期时间 ${new Date(access.expiresAt ?? "").toLocaleString("zh-CN")}`, expiresAt: access.expiresAt },
        { status: 409 },
      );
    }

    const price = kind === "monthly" ? settings.monthlyPrice : settings.hourlyPrice;
    if (price <= 0) {
      return NextResponse.json({ error: "价格未配置，请联系管理员" }, { status: 400 });
    }

    const kindText = kind === "monthly" ? "包月（30天）" : `单次（${settings.hourlyMinutes} 分钟）`;
    const now = Date.now();
    const expiresAt = new Date(
      kind === "monthly" ? now + 30 * 24 * 60 * 60 * 1000 : now + settings.hourlyMinutes * 60 * 1000,
    ).toISOString();

    // 余额扣款（原子事务 + 流水）；0 元不扣款
    let balance: number | null = null;
    if (price > 0) {
      try {
        balance = await changeBalance({
          memberId: session.id,
          type: "consume",
          amount: price,
          operator: { id: session.id, name: session.name },
          remark: `黑市计算${kindText}开通`,
          floor: 0,
        });
      } catch (err) {
        if (err instanceof InsufficientBalanceError) {
          return NextResponse.json({ error: `余额不足，需 ${price.toLocaleString("zh-CN")} 游戏币，请先储值` }, { status: 400 });
        }
        throw err;
      }
    }

    await upsertMarketGrant(session.id, {
      kind,
      price,
      startsAt: new Date(now).toISOString(),
      expiresAt,
      updatedAt: new Date().toISOString(),
    });

    return NextResponse.json({ data: { kind, price, expiresAt, balance } });
  } catch (err) {
    if (err instanceof AdminAuthError) {
      return NextResponse.json({ error: "请先登录" }, { status: 401 });
    }
    console.error("[market/purchase POST]", err);
    return NextResponse.json({ error: err instanceof Error ? err.message : "开通失败" }, { status: 500 });
  }
}
