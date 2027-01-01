import "server-only";
import { getSupabaseClient } from "@/storage/database/supabase-client";

export type MaterialImageKind = "raw" | "semi";

export type MaterialImage = { material: string; tier: string; kind: MaterialImageKind; imageUrl: string };

export type RecycleLine = {
  material: string;
  tier: string | null;
  quantity: number;
  recycleUnitPrice: number;
  recycleTotal: number;
};
export type RecycleQuote = {
  lines: RecycleLine[];
  total: number;
};

/** 材料回收单价的折扣系数：按原材料市场价 8 折算。 */
export const RECYCLE_RATE = 0.8;

/** 读取全部材料参考截图（raw 原材料库 / semi 半成品库，用于后续 AI 识别材料/数量）。 */
export async function listMaterialImages(kind?: MaterialImageKind): Promise<MaterialImage[]> {
  const client = getSupabaseClient();
  let q = client.from("material_images").select("material, tier, kind, image_url").order("material", { ascending: true }).order("tier", { ascending: true });
  if (kind) q = q.eq("kind", kind);
  const { data, error } = await q;
  if (error) throw new Error(`读取材料截图失败: ${error.message}`);
  return (data ?? []).map((r) => ({
    material: r.material,
    tier: r.tier,
    kind: (r.kind === "semi" ? "semi" : "raw") as MaterialImageKind,
    imageUrl: r.image_url,
  }));
}

/** 管理员上传/更新某材料某档位的参考截图（按 material+tier+kind 复合主键）。 */
export async function upsertMaterialImage(
  material: string,
  tier: string,
  imageUrl: string,
  kind: MaterialImageKind = "raw",
): Promise<void> {
  const client = getSupabaseClient();
  const row = { material, tier, kind, image_url: imageUrl, updated_at: new Date().toISOString() };
  const { error } = await client.from("material_images").upsert(row);
  if (error) throw new Error(`保存材料截图失败: ${error.message}`);
}

// map snake->camel for MaterialPriceRow
export type MaterialMarketRow = { material: string; tier: string; price: number };

export async function listMaterialMarketPrices(): Promise<MaterialMarketRow[]> {
  const client = getSupabaseClient();
  const { data, error } = await client
    .from("material_prices")
    .select("material, tier, price")
    .order("material", { ascending: true })
    .order("tier", { ascending: true });
  if (error) throw new Error(`读取原材料价格失败: ${error.message}`);
  return (data ?? []) as unknown as MaterialMarketRow[];
}

/**
 * 材料回收报价：recycle = 原材料市场价 × RECYCLE_RATE。
 * 仅返回回收价口径，不返回原材料市场价（避免泄露成本）。
 */
export async function recycleQuote(
  items: { material: string; tier: string | null; quantity: number }[]
): Promise<RecycleQuote> {
  const market = await listMaterialMarketPrices();
  const byKey = new Map<string, number>();
  for (const m of market) byKey.set(`${m.material}|${m.tier}`, m.price);

  const lines: RecycleLine[] = [];
  let total = 0;
  for (const it of items) {
    const price = it.tier ? byKey.get(`${it.material}|${it.tier}`) : undefined;
    const unit = (price ?? 0) * RECYCLE_RATE;
    const lineTotal = unit * it.quantity;
    lines.push({
      material: it.material,
      tier: it.tier ?? null,
      quantity: it.quantity,
      recycleUnitPrice: round2(unit),
      recycleTotal: round2(lineTotal),
    });
    total += lineTotal;
  }
  return { lines, total: round2(total) };
}

export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}