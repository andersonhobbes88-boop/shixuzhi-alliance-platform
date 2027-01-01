// 物品库（品货服务）后台数据访问层（仅服务端，service_role 绕过 RLS）
import "server-only";
import { getSupabaseClient } from "@/storage/database/supabase-client";

export interface GoodsItem {
  id: number;
  cat1: string;
  cat2: string;
  /** 完整名称（如「异色-8级巨齿野猪」「6级远征宝箱」），分类内唯一键 */
  raw: string;
  /** 纯名称（去掉异色/品质/等级前缀，如「巨齿野猪」） */
  name: string;
  level: number | null;
  quality: string;
  /** 图标 data URI（170×170 JPEG） */
  icon_url: string;
  source: string;
  sort: number;
  updated_at?: string;
}

export interface GoodsInput {
  cat1: string;
  cat2: string;
  raw: string;
  name: string;
  level: number | null;
  quality: string;
  iconUrl?: string;
  source?: string;
  sort?: number;
}

const COLUMNS = "id,cat1,cat2,raw,name,level,quality,icon_url,source,sort,updated_at";
/** 列表场景不需要图标体积，单独用轻量列集 */
const LIST_COLUMNS = "id,cat1,cat2,raw,name,level,quality,source,sort,updated_at";

export async function listGoods(withIcons = true): Promise<GoodsItem[]> {
  const client = getSupabaseClient();
  const { data, error } = await client
    .from("goods_items")
    .select(withIcons ? COLUMNS : LIST_COLUMNS)
    .order("sort")
    .order("id");
  if (error) throw new Error(`读取物品库失败: ${error.message}`);
  return ((data ?? []) as unknown as GoodsItem[]).filter(g=>!/^[678]级远征宝箱$/.test(g.raw));
}

/** 公开轻量形态（camelCase，配装槽位候选/渲染用；与 client 侧 LoadoutGoodsLite 结构一致） */
export interface GoodsLite {
  id: number;
  cat1: string;
  cat2: string;
  raw: string;
  name: string;
  level: number | null;
  quality: string;
  iconUrl: string;
}

/** 公开只读轻量查询（配装槽位候选/渲染用）：按一级分类或 id 集合过滤，含图标 */
export async function listGoodsLite(opts: { cat1?: string[]; ids?: number[]; icons?: boolean }): Promise<GoodsLite[]> {
  const client = getSupabaseClient();
  const cols =
    opts.icons === false
      ? "id,cat1,cat2,raw,name,level,quality"
      : "id,cat1,cat2,raw,name,level,quality,icon_url";
  let q = client
    .from("goods_items")
    .select(cols)
    .order("sort")
    .order("id");
  if (opts.ids && opts.ids.length > 0) q = q.in("id", opts.ids.slice(0, 500));
  else if (opts.cat1 && opts.cat1.length > 0) q = q.in("cat1", opts.cat1);
  const { data, error } = await q;
  if (error) throw new Error(`读取物品库失败: ${error.message}`);
  return (data ?? []).filter((g)=>!/^[678]级远征宝箱$/.test(String((g as unknown as {raw:string}).raw))).map((row) => {
    // 动态列名导致 supabase 泛型无法推断，这里经 unknown 断言回具体行结构
    const r = row as unknown as { id: number; cat1: string; cat2: string; raw: string; name: string; level: number | null; quality: string; icon_url?: string };
    return { id: r.id, cat1: r.cat1, cat2: r.cat2, raw: r.raw, name: r.name, level: r.level, quality: r.quality, iconUrl: r.icon_url ?? "" };
  });
}

function rowOf(g: GoodsInput) {
  return {
    cat1: g.cat1.trim(),
    cat2: g.cat2.trim(),
    raw: g.raw.trim(),
    name: (g.name || "").trim(),
    level: g.level == null || !Number.isFinite(Number(g.level)) ? null : Math.max(0, Math.min(99, Math.round(Number(g.level)))),
    quality: (g.quality || "").trim(),
    icon_url: g.iconUrl ?? "",
    source: (g.source ?? "").trim(),
    sort: Math.round(Number(g.sort ?? 0)) || 0,
    updated_at: new Date().toISOString(),
  };
}

export async function createGoods(input: GoodsInput): Promise<GoodsItem> {
  const client = getSupabaseClient();
  const { data, error } = await client.from("goods_items").insert(rowOf(input)).select(COLUMNS).single();
  if (error) throw new Error(`新增物品失败: ${error.message}`);
  return data as unknown as GoodsItem;
}

export async function updateGoods(id: number, input: GoodsInput): Promise<GoodsItem> {
  const client = getSupabaseClient();
  const { data, error } = await client.from("goods_items").update(rowOf(input)).eq("id", id).select(COLUMNS).single();
  if (error) throw new Error(`更新物品失败: ${error.message}`);
  return data as unknown as GoodsItem;
}

export async function updateGoodsIcon(id: number, iconUrl: string): Promise<void> {
  const client = getSupabaseClient();
  const { error } = await client
    .from("goods_items")
    .update({ icon_url: iconUrl, updated_at: new Date().toISOString() })
    .eq("id", id);
  if (error) throw new Error(`更新物品图标失败: ${error.message}`);
}

export async function deleteGoods(id: number): Promise<void> {
  const client = getSupabaseClient();
  const { error } = await client.from("goods_items").delete().eq("id", id);
  if (error) throw new Error(`删除物品失败: ${error.message}`);
}

/** 批量 upsert（冲突键 cat1+cat2+raw）。merge 图标语义：payload.iconUrl 为空时保留库内已有图标。 */
export async function upsertGoodsBatch(inputs: GoodsInput[]): Promise<{ total: number }> {
  if (!inputs.length) return { total: 0 };
  const client = getSupabaseClient();
  const rows = inputs.map(rowOf);
  const { error } = await client
    .from("goods_items")
    .upsert(rows, { onConflict: "cat1,cat2,raw" })
    .select("id");
  if (error) throw new Error(`批量写入物品库失败: ${error.message}`);
  return { total: rows.length };
}


/** 读取指定冲突键的已有图标映射（merge 导入时保留已有图标用） */
export async function getGoodsIconMap(keys: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!keys.length) return out;
  const client = getSupabaseClient();
  // in 查询按批次切分，防 URL 过长
  const BATCH = 80;
  for (let i = 0; i < keys.length; i += BATCH) {
    const slice = keys.slice(i, i + BATCH);
    const { data, error } = await client.from("goods_items").select("cat1,cat2,raw,icon_url").in("raw", slice);
    if (error) throw new Error(`读取物品图标失败: ${error.message}`);
    for (const r of (data ?? []) as { cat1: string; cat2: string; raw: string; icon_url: string }[]) {
      out.set(`${r.cat1}|${r.cat2}|${r.raw}`, r.icon_url ?? "");
    }
  }
  return out;
}
