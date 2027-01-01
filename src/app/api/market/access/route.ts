import "server-only";
import { NextResponse } from "next/server";
import { requireLogin, AdminAuthError } from "@/lib/auth/admin";
import { evaluateMarketAccess } from "@/lib/data/market";


export const dynamic = "force-dynamic";

/** 黑市计算访问状态：登录后调用，返回是否可用 / 付费价格 / 免费等级名单（前端展示开通卡片用） */
export async function GET() {
  try {
    const session = await requireLogin();
    const access = await evaluateMarketAccess({ id: session.id, role: session.role, levelId: session.levelId ?? null });

    return NextResponse.json({data:{memberId:session.id,allowed:access.allowed,freeAccess:access.freeAccess,reason:access.reason,reasonText:access.allowed?access.reasonText:"请联系游戏网站管理员开通",expiresAt:access.expiresAt}}, {headers:{"Cache-Control":"private, no-store"}})
  } catch (err) {
    if (err instanceof AdminAuthError) {
      return NextResponse.json({ error: "请先登录" }, { status: 401 });
    }
    console.error("[market/access GET]", err);
    return NextResponse.json({ error: err instanceof Error ? err.message : "加载失败" }, { status: 500 });
  }
}
