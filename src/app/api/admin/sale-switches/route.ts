import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth/admin";
import { AdminAuthError } from "@/lib/auth/admin";
import { listSaleSwitches, setSaleSwitch } from "@/lib/data/sale-admin";
import { EQUIPMENT_LEVELS } from "@/lib/calc/types";
import { writeAuditLog } from "@/lib/auth/permissions";

export const dynamic = "force-dynamic";

/** 后台「售卖管理-出售开关」：GET 全部档位开关；POST 设置单档开/关（前台即时联动） */

export async function GET() {
  try {
    await requireAdmin();
    const switches = await listSaleSwitches();
    return NextResponse.json({ data: switches });
  } catch (err) {
    if (err instanceof AdminAuthError) {
      return NextResponse.json({ error: "未登录或无权限" }, { status: 401 });
    }
    console.error("[admin/sale-switches GET]", err);
    return NextResponse.json({ error: err instanceof Error ? err.message : "加载失败" }, { status: 500 });
  }
}

const postSchema = z.object({
  level: z.enum(EQUIPMENT_LEVELS),
  onSale: z.boolean(),
});

export async function POST(req: NextRequest) {
  try {
    const session = await requireAdmin();
    const parsed = postSchema.safeParse(await req.json());
    if (!parsed.success) return NextResponse.json({ error: "参数不合法" }, { status: 400 });
    const { level, onSale } = parsed.data;
    await setSaleSwitch(level, onSale);
    await writeAuditLog({
      admin: { id: session.id, name: session.name },
      action: onSale ? "saleSwitch.enable" : "saleSwitch.disable",
      detail: { info: `档位 ${level} ${onSale ? "恢复出售" : "关闭出售"}` },
    });
    return NextResponse.json({ data: { ok: true } });
  } catch (err) {
    if (err instanceof AdminAuthError) {
      return NextResponse.json({ error: "未登录或无权限" }, { status: 401 });
    }
    console.error("[admin/sale-switches POST]", err);
    return NextResponse.json({ error: err instanceof Error ? err.message : "保存失败" }, { status: 500 });
  }
}
