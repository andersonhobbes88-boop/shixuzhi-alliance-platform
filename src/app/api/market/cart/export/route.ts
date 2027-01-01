// 黑市备货单导出 Excel——与全站导出统一（buildStyledWorkbook 鎏金配色）
// 登录 + 黑市权限门禁；数据来自客户端备货单（localStorage），导出时实时计算利润
import { NextResponse } from "next/server";
import { z } from "zod";
import { buildStyledWorkbook } from "@/lib/export-excel";
import { requireLogin, AdminAuthError } from "@/lib/auth/admin";
import { evaluateMarketAccess } from "@/lib/data/market";

const cartSchema = z.object({
  items: z
    .array(
      z.object({
        key: z.string().max(200).optional(),
        name: z.string().min(1).max(120),
        rawName: z.string().max(160).optional(),
        level: z.string().min(1).max(12),
        equipmentId: z.number().int().positive().nullable().optional(),
        equipmentName: z.string().max(120).nullable().optional(),
        quantity: z.number().int().min(1).max(999999),
        unitPrice: z.number().int().min(0).optional(),
        // 各笔军需单价（同装备合并加入时逐笔记录），缺省回退 unitPrice
        prices: z.array(z.number().int().min(0)).max(20).optional(),
        costPerUnit: z.number().min(0).optional(),
      })
    )
    .max(300),
});

export async function POST(request: Request) {
  try {
    const session = await requireLogin();
    const access = await evaluateMarketAccess({ id: session.id, role: session.role, levelId: session.levelId ?? null });
    if (!access.allowed) {
      return NextResponse.json({ error: access.reasonText, access: { allowed: false, reason: access.reason } }, { status: 403 });
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: "请求格式错误" }, { status: 400 });
    }
    const parsed = cartSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "备货单数据格式错误" }, { status: 400 });
    }
    const items = parsed.data.items;
    if (items.length === 0) {
      return NextResponse.json({ error: "备货单为空" }, { status: 400 });
    }

    // 界面口径：同装备在客户端已按「物品+档位」合并（quantity 为合计，prices 为各笔军需单价）
    const headers = ["物品名称", "识别原文名", "档位", "匹配装备", "军需单价", "筹备数量"];
    const rows: (string | number)[][] = items.map((it) => {
      const prices = (it.prices && it.prices.length > 0 ? it.prices : it.unitPrice != null ? [it.unitPrice] : []).map((p) => Math.round(p).toLocaleString("zh-CN"));
      return [
        it.name,
        it.rawName && it.rawName !== it.name ? it.rawName : "",
        it.level,
        it.equipmentName ?? "",
        prices.join(" / "),
        it.quantity,
      ];
    });
    const totalQty = items.reduce((a, x) => a + x.quantity, 0);
    rows.push(["合计", "", "", "", "", totalQty]);

    const buffer = buildStyledWorkbook([{ sheetName: "备货单", title: "黑市备货单", headers, rows }]);

    return new NextResponse(new Uint8Array(buffer), {
      status: 200,
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="market-cart.xlsx"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    if (err instanceof AdminAuthError) {
      return NextResponse.json({ error: "请先登录" }, { status: 401 });
    }
    console.error("[market/cart/export POST]", err);
    return NextResponse.json({ error: "导出失败" }, { status: 500 });
  }
}
