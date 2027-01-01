import "server-only";
import { getSupabase } from "@/storage/database/supabase-client";

// 纯定义层（类型/常量/纯函数）移入 banners-defs.ts 供客户端安全复用；
// 这里 import + re-export，既让本文件内部可用，也保持 "@/lib/data/banners" 旧路径不变。
import {
  POSITION_OPTIONS,
  PAGE_OPTIONS,
  bannerShowsOnPage,
} from "@/lib/data/banners-defs";
import type {
  Banner,
  BannerInput,
  AdPosition,
  AdPage,
} from "@/lib/data/banners-defs";

export { POSITION_OPTIONS, PAGE_OPTIONS, bannerShowsOnPage };
export type { Banner, BannerInput, AdPosition, AdPage };

function mapRow(r: Record<string, unknown>): Banner {
  const raw = String(r.position ?? "calculator");
  const positions = raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return {
    id: Number(r.id),
    title: String(r.title ?? ""),
    image_url: String(r.image_url ?? ""),
    link_url: String(r.link_url ?? ""),
    positions: positions.length ? positions : ["calculator"],
    pages: String(r.pages ?? "all") || "all",
    interval_ms: Number(r.interval_ms ?? 4000) || 4000,
    sort_order: Number(r.sort_order ?? 0),
    active: Boolean(r.active),
    end_at: r.end_at ? String(r.end_at) : null,
    created_at: r.created_at ? String(r.created_at) : null,
  };
}

const nowISO = () => new Date().toISOString();

// 对外（仅返回启用的且在有效期内的）；position=形态筛选，page=显示页面筛选
export async function listActiveBanners(position?: string, page?: string): Promise<Banner[]> {
  let q = getSupabase().from("banners").select("*").eq("active", true);
  q = q.or(`end_at.is.null,end_at.gte.${nowISO()}`);
  const { data, error } = await q.order("sort_order", { ascending: true }).order("id", { ascending: true });
  if (error) throw new Error(error.message);
  let rows = (data ?? []).map(mapRow);
  if (position) rows = rows.filter((b) => b.positions.includes(position));
  if (page) rows = rows.filter((b) => bannerShowsOnPage(b.pages, page));
  return rows;
}

// 后台（含未启用，不限期）
export async function listAllBanners(position?: string): Promise<Banner[]> {
  let q = getSupabase().from("banners").select("*");
  if (position) q = q.like("position", `%${position}%`);
  const { data, error } = await q.order("sort_order", { ascending: true }).order("id", { ascending: true });
  if (error) throw new Error(error.message);
  let rows = (data ?? []).map(mapRow);
  if (position) rows = rows.filter((b) => b.positions.includes(position));
  return rows;
}

export async function createBanner(input: BannerInput): Promise<Banner> {
  const { data, error } = await getSupabase()
    .from("banners")
    .insert({
      title: input.title,
      image_url: input.image_url,
      link_url: input.link_url,
      position: input.positions.join(","),
      pages: input.pages ?? "all",
      interval_ms: input.intervalMs ?? 4000,
      sort_order: input.sort_order,
      active: input.active,
      end_at: input.endAt ?? null,
    })
    .select("*")
    .single();
  if (error) throw new Error(error.message);
  return mapRow(data);
}

export async function updateBanner(id: number, input: Partial<BannerInput>): Promise<Banner> {
  const patch: Record<string, unknown> = {};
  if (input.title !== undefined) patch.title = input.title;
  if (input.image_url !== undefined) patch.image_url = input.image_url;
  if (input.link_url !== undefined) patch.link_url = input.link_url;
  if (input.positions !== undefined) patch.position = input.positions.join(",");
  if (input.pages !== undefined) patch.pages = input.pages;
  if (input.intervalMs !== undefined) patch.interval_ms = input.intervalMs;
  if (input.sort_order !== undefined) patch.sort_order = input.sort_order;
  if (input.active !== undefined) patch.active = input.active;
  if (input.endAt !== undefined) patch.end_at = input.endAt ?? null;
  patch.updated_at = nowISO();
  const { data, error } = await getSupabase().from("banners").update(patch).eq("id", id).select("*");
  if (error) throw new Error(error.message);
  if (!data || data.length === 0) throw new Error("广告位不存在");
  return mapRow(data[0]);
}

export async function deleteBanner(id: number): Promise<void> {
  const { error } = await getSupabase().from("banners").delete().eq("id", id);
  if (error) throw new Error(error.message);
}