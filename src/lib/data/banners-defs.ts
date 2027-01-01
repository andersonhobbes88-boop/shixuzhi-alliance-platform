/**
 * 广告位「纯定义层」—— 只含类型、常量、纯函数。
 * 不依赖 supabase、无 server-only，可被客户端组件安全 import。
 * 服务端数据函数在 ./banners.ts（含 server-only）。
 */

export interface Banner {
  id: number;
  title: string;
  image_url: string;
  link_url: string;
  positions: string[];
  /** 显示页面（CSV 语义：'calc,loadout' 或 'all'） */
  pages: string;
  /** 轮播间隔 ms */
  interval_ms: number;
  sort_order: number;
  active: boolean;
  end_at: string | null;
  created_at: string | null;
}

export interface BannerInput {
  title: string;
  image_url: string;
  link_url: string;
  positions: string[];
  pages?: string;
  intervalMs?: number;
  sort_order: number;
  active: boolean;
  endAt?: string | null;
}

export const POSITION_OPTIONS = ["calculator", "cart", "float"] as const;
export type AdPosition = (typeof POSITION_OPTIONS)[number];

/** 可显示的页面：前端 4 个 Tab + 个人账户 + 管理后台 + 全站 */
export const PAGE_OPTIONS = [
  { key: "calc", label: "装备算价" },
  { key: "cart", label: "打造申请" },
  { key: "loadout", label: "配装方案" },
  { key: "recycle", label: "材料回收" },
  { key: "account", label: "个人账户" },
  { key: "admin", label: "管理后台" },
  { key: "all", label: "全站" },
] as const;
export type AdPage = (typeof PAGE_OPTIONS)[number]["key"];

/** 某广告是否应在某页面展示：pages 含该页或含 all */
export function bannerShowsOnPage(pages: string, page: string): boolean {
  const list = pages
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  if (list.length === 0) return true; // 空=不限制
  return list.includes("all") || list.includes(page);
}