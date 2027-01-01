"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import type { Banner } from "@/lib/data/banners-defs";

/**
 * 轮播广告位：自动轮播 + 圆点指示，点击跳转 link_url。
 * banners 为空时返回 null（不占位）。
 */
export function BannerCarousel({
  banners,
  height = 120,
  intervalMs = 4000,
}: {
  banners: Banner[];
  height?: number;
  intervalMs?: number;
}) {
  const [idx, setIdx] = useState(0);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const count = banners.length;

  const stop = useCallback(() => {
    if (timer.current) {
      clearInterval(timer.current);
      timer.current = null;
    }
  }, []);
  const start = useCallback(() => {
    stop();
    if (count <= 1) return;
    timer.current = setInterval(() => setIdx((i) => (i + 1) % count), intervalMs);
  }, [count, stop, intervalMs]);

  useEffect(() => {
    start();
    // 后台暂停轮播，切回恢复（配合 mouseenter 悬停暂停）
    const onVis = () => {
      if (document.visibilityState === "visible") start();
      else stop();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [start, stop]);

  if (count === 0) return null;
  const b = banners[Math.min(idx, count - 1)];

  const body = (
    <div
      className="relative w-full overflow-hidden rounded-2xl border border-black/5 bg-black/[0.03] backdrop-blur dark:bg-white/[0.04]"
      style={{ minHeight: height }}
      onMouseEnter={stop}
      onMouseLeave={start}
    >
      <img
        src={b.image_url}
        alt={b.title || "广告"}
        loading="lazy"
        className="block h-auto w-full object-contain"
      />
      {!!b.title && (
        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/55 to-transparent px-3 pb-1.5 pt-6 text-[13px] font-medium text-white">
          {b.title}
        </div>
      )}
      {count > 1 && (
        <div className="absolute right-2 top-2 flex gap-1">
          {banners.map((_, i) => (
            <span
              key={i}
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setIdx(i);
              }}
              className={`h-1.5 rounded-full transition-all ${i === Math.min(idx, count - 1) ? "w-3 bg-white" : "w-1.5 bg-white/60"}`}
            />
          ))}
        </div>
      )}
    </div>
  );

  if (b.link_url) {
    const href = /^https?:\/\//i.test(b.link_url) ? b.link_url : `https://${b.link_url}`;
    return (
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={b.title || "跳转广告"}
        className="block"
        title={b.title}
      >
        {body}
      </a>
    );
  }
  return body;
}

export function ClickableBanner({ banners }: { banners: Banner[] }) {
  if (banners.length === 0) return null;
  return <BannerCarousel banners={banners} height={110} />;
}