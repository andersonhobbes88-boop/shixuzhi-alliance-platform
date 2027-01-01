"use client";
import { useEffect, useState } from "react";
import type { Banner } from "@/lib/data/banners-defs";
import { BannerCarousel } from "./banner-carousel";
import { useAdPage } from "./ad-page-context";

export function useBanners(position: string, page?: string) {
  const [list, setList] = useState<Banner[]>([]);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    let alive = true;
    const qs = new URLSearchParams({ position });
    if (page) qs.set("page", page);
    fetch(`/api/ads?${qs}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error("failed"))))
      .then((d) => {
        if (alive) setList(Array.isArray(d.data) ? d.data : []);
      })
      .catch(() => {})
      .finally(() => {
        if (alive) setLoaded(true);
      });
    return () => {
      alive = false;
    };
  }, [position, page]);
  return { list, loaded };
}

function intervalOf(list: Banner[]): number | undefined {
  // 多广告时取排序最靠前一条的间隔作为统一切换间隔；单广告不轮播，间隔无效
  if (list.length > 1) return list[0]?.interval_ms;
  return undefined;
}

/** 单件计算版块右下角广告位（calculator 形态）：多广告轮播，按显示页面过滤 */
export function CalculatorAdSlot() {
  const page = useAdPage();
  const { list } = useBanners("calculator", page);
  if (list.length === 0) return null;
  return (
    <div className="mt-4 flex justify-end pr-1" aria-label="广告位">
      <div className="w-full max-w-[300px]">
        <BannerCarousel banners={list} height={110} intervalMs={intervalOf(list)} />
      </div>
    </div>
  );
}

/** 打造申请版块顶部通栏（cart 形态）广告位：多广告轮播，按显示页面过滤 */
export function CartAdSlot() {
  const page = useAdPage();
  const { list } = useBanners("cart", page);
  if (list.length === 0) return null;
  return (
    <div className="mb-4" aria-label="打造申请广告位">
      <BannerCarousel banners={list} height={90} intervalMs={intervalOf(list)} />
    </div>
  );
}

/** calc Tab 顶部通栏广告位（cart 形态，放在 calc 页顶部） */
export function CalcTopAdSlot() {
  const page = useAdPage();
  const { list } = useBanners("cart", page);
  if (list.length === 0) return null;
  return (
    <div className="mb-4" aria-label="顶部广告位">
      <BannerCarousel banners={list} height={90} intervalMs={intervalOf(list)} />
    </div>
  );
}