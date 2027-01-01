import { NextRequest, NextResponse } from "next/server";
import { findMembersByName } from "@/lib/data/shop";
import { requireLogin } from "@/lib/auth/admin";

export const dynamic = "force-dynamic";

// 按姓名/登录名模糊查询会员（仅返回结算识别所需字段）——需登录，避免匿名枚举会员
export async function GET(request: NextRequest) {
  try {
    await requireLogin();
  } catch {
    return NextResponse.json({ error: "请先登录" }, { status: 401 });
  }
  try {
    const name = request.nextUrl.searchParams.get("name")?.trim() ?? "";
    if (!name) return NextResponse.json({ data: [] });
    const members = await findMembersByName(name);
    return NextResponse.json({
      data: members.map((m) => ({
        id: m.id,
        name: m.name,
        balance: m.balance,
        levelName: m.levelName,
        creditLimit: m.creditLimit,
        markup: m.markup,
      })),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "查询会员失败";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
