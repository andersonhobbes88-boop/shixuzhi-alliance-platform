import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin, AdminAuthError } from "@/lib/auth/admin";
import { writeAuditLog } from "@/lib/auth/permissions";
import {
  INVENTORY_CITIES,
  CITY_LABELS,
  isInventoryCity,
  listCityInventory,
  replaceCityInventory,
  setInventoryQuantity,
  clearCityInventory,
  getInventoryUnitPrices,
  type InventoryCity,
} from "@/lib/data/sale-admin";

export const dynamic = "force-dynamic";

/** 后台「售卖管理-库存管理」：四城（黄/红/绿/白）半成品/原材料仓库，AI 识别快照覆盖入库、手动修正、清空 */

const rowSchema = z.object({
  kind: z.enum(["raw", "semi"]),
  material: z.enum(["木", "铁", "石", "棉", "皮"]),
  tier: z.string().regex(/^T[2-8]\.[0-4]$/, "档位格式为 TX.y"),
  quantity: z.number().int().min(0).max(9_999_999),
});

function cityOf(req: NextRequest): InventoryCity | null {
  const c = req.nextUrl.searchParams.get("city") ?? "";
  return isInventoryCity(c) ? c : null;
}

async function guard() {
  const session = await requireAdmin();
  return session;
}

function authError(err: unknown) {
  if (err instanceof AdminAuthError) {
    return NextResponse.json({ error: "未登录或无权限" }, { status: 401 });
  }
  return null;
}

export async function GET(req: NextRequest) {
  try {
    await guard();
    const city = cityOf(req);
    if (!city) return NextResponse.json({ error: "缺少有效的 city 参数（yellow/red/green/white）" }, { status: 400 });
    const [rows, prices] = await Promise.all([listCityInventory(city), getInventoryUnitPrices()]);
    return NextResponse.json({ data: { city, cityLabel: CITY_LABELS[city], rows, prices } });
  } catch (err) {
    const e = authError(err);
    if (e) return e;
    console.error("[admin/inventory GET]", err);
    return NextResponse.json({ error: err instanceof Error ? err.message : "加载失败" }, { status: 500 });
  }
}

const postSchema = z.object({
  city: z.enum(INVENTORY_CITIES),
  /** AI 识别的最新仓库状态（快照）：按出现的品类整仓覆盖，非累加 */
  items: z.array(rowSchema).min(1).max(200),
});

export async function POST(req: NextRequest) {
  try {
    const session = await guard();
    const parsed = postSchema.safeParse(await req.json());
    if (!parsed.success) return NextResponse.json({ error: "参数不合法" }, { status: 400 });
    const { city, items } = parsed.data;
    const result = await replaceCityInventory(city, items);
    const kindText = result.replacedKinds.map((k) => (k === "raw" ? "原材料" : "半成品")).join("、");
    await writeAuditLog({
      admin: { id: session.id, name: session.name },
      action: "inventory.replace",
      detail: { info: `${CITY_LABELS[city as InventoryCity]}仓库快照覆盖入库 ${result.totalRows} 项（${kindText}）` },
    });
    return NextResponse.json({ data: { ok: true, replaced: result.totalRows, replacedKinds: result.replacedKinds } });
  } catch (err) {
    const e = authError(err);
    if (e) return e;
    console.error("[admin/inventory POST]", err);
    return NextResponse.json({ error: err instanceof Error ? err.message : "入库失败" }, { status: 500 });
  }
}

const putSchema = rowSchema.extend({ city: z.enum(INVENTORY_CITIES) });

/** 手动修正某行数量（quantity=0 即删除该行） */
export async function PUT(req: NextRequest) {
  try {
    const session = await guard();
    const parsed = putSchema.safeParse(await req.json());
    if (!parsed.success) return NextResponse.json({ error: "参数不合法" }, { status: 400 });
    const { city, kind, material, tier, quantity } = parsed.data;
    await setInventoryQuantity(city, kind, material, tier, quantity);
    await writeAuditLog({
      admin: { id: session.id, name: session.name },
      action: "inventory.update",
      detail: { info: `${CITY_LABELS[city as InventoryCity]}仓库 ${kind === "raw" ? "原材料" : "半成品"} ${material}${tier} 数量改为 ${quantity}` },
    });
    return NextResponse.json({ data: { ok: true } });
  } catch (err) {
    const e = authError(err);
    if (e) return e;
    console.error("[admin/inventory PUT]", err);
    return NextResponse.json({ error: err instanceof Error ? err.message : "更新失败" }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const session = await guard();
    const city = cityOf(req);
    if (!city) return NextResponse.json({ error: "缺少有效的 city 参数（yellow/red/green/white）" }, { status: 400 });
    await clearCityInventory(city);
    await writeAuditLog({
      admin: { id: session.id, name: session.name },
      action: "inventory.clear",
      detail: { info: `清空${CITY_LABELS[city as InventoryCity]}仓库全部库存` },
    });
    return NextResponse.json({ data: { ok: true } });
  } catch (err) {
    const e = authError(err);
    if (e) return e;
    console.error("[admin/inventory DELETE]", err);
    return NextResponse.json({ error: err instanceof Error ? err.message : "清空失败" }, { status: 500 });
  }
}
