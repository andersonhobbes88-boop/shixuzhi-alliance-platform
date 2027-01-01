"use client";
import { useEffect, useState, type SyntheticEvent } from "react";
import { X } from "lucide-react";
import type { Banner } from "@/lib/data/banners-defs";
import { useBanners } from "./ad-slot";
import { useAdPage } from "./ad-page-context";

const DISMISS_PREFIX = "guild_float_ad_dismissed_";

/**
 * 全局 · 右下浮窗广告：
 * - 取 position=float 且「当前显示页面命中」的启用广告；
 * - 多广告时按排序轮播（切换间隔取排序最靠前一条的 interval_ms），单广告不轮播；
 * - 图片按原始宽高比等比缩放，自适应桌面/移动端可用空间；
 * - 右上角可关闭，关闭状态按广告 id 记忆，换新广告（新 id）后会再次展示。
 */
export function FloatingAd() {
  const page = useAdPage();
  const { list } = useBanners("float", page);
  const [banner, setBanner] = useState<Banner | null>(null);
  const [idx, setIdx] = useState(0);
  const [mounted, setMounted] = useState(false);
  const [dims, setDims] = useState<{ w: number; h: number } | null>(null);

  useEffect(() => {
    setMounted(true);
  }, []);

  // 从列表中选出「未被关闭」的广告（多选时过滤掉已关闭的）
  const visible = list.filter((b) => {
    try {
      return localStorage.getItem(DISMISS_PREFIX + b.id) !== "1";
    } catch {
      return true;
    }
  });

  // 当前展示广告 = visible[idx % visible.length]
  useEffect(() => {
    if (!mounted || visible.length === 0) {
      setBanner(null);
      setDims(null);
      return;
    }
    setBanner(visible[idx % visible.length] ?? null);
    setDims(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mounted, list, idx]);

  // 多广告轮播
  const intervalMs = list.length > 1 ? list[0]?.interval_ms : undefined;
  useEffect(() => {
    if (!mounted || !intervalMs || visible.length < 2) return;
    let t = setInterval(() => setIdx((i) => i + 1), intervalMs);
    // 页面后台时暂停轮播（避免不可见时继续切图重绘浪费渲染），切回恢复
    const onVis = () => {
      if (document.visibilityState === "visible") {
        if (!t) t = setInterval(() => setIdx((i) => i + 1), intervalMs);
      } else {
        if (t) {
          clearInterval(t);
          t = null as unknown as ReturnType<typeof setInterval>;
        }
      }
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      if (t) clearInterval(t);
      document.removeEventListener("visibilitychange", onVis);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mounted, intervalMs, list]);

  const close = () => {
    if (banner) {
      try {
        localStorage.setItem(DISMISS_PREFIX + banner.id, "1");
      } catch {
        /* 忽略隐私模式等写入失败 */
      }
    }
    setBanner(null);
  };

  if (!mounted || !banner || !banner.image_url) return null;

  // 等比缩放：以图片原始宽高比，约束在可用盒子内（桌面最大 320×420，移动最大 76vw×46vh）
  const onImgLoad = (e: SyntheticEvent<HTMLImageElement>) => {
    const nw = e.currentTarget.naturalWidth || 0;
    const nh = e.currentTarget.naturalHeight || 0;
    if (!nw || !nh) return;
    const isMobile = typeof window !== "undefined" && window.innerWidth < 640;
    const maxW = isMobile ? Math.min(window.innerWidth * 0.76, 320) : 320;
    const maxH = isMobile ? window.innerHeight * 0.46 : 420;
    const ratio = Math.min(maxW / nw, maxH / nh, 1);
    setDims({ w: Math.round(nw * ratio), h: Math.round(nh * ratio) });
  };

  const boxStyle = dims
    ? { width: dims.w, height: dims.h }
    : { width: 320, maxHeight: 420 };

  const body = (
    <div
      className="relative overflow-hidden rounded-card bg-card shadow-pop ring-1 ring-border"
      style={boxStyle}
      role="dialog"
      aria-label={banner.title || "浮窗广告"}
    >
      <img
        src={banner.image_url}
        alt={banner.title || "广告"}
        onLoad={onImgLoad}
        className="block h-full w-full object-contain"
        draggable={false}
      />
      {!!banner.title && (
        <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/55 to-transparent px-3 pb-1.5 pt-6 text-[13px] font-medium text-white">
          {banner.title}
        </div>
      )}
      <span className="pointer-events-none absolute left-2 top-2 rounded-md bg-black/45 px-1.5 py-0.5 text-[10px] leading-none text-white/90">
        广告
      </span>
      <button
        type="button"
        onClick={close}
        aria-label="关闭广告"
        className="absolute right-1 top-1 flex h-11 w-11 items-center justify-center rounded-full text-white/90 transition-colors hover:bg-black/30"
      >
        <span className="flex h-6 w-6 items-center justify-center rounded-full bg-black/45 backdrop-blur">
          <X className="h-3.5 w-3.5" strokeWidth={2.5} />
        </span>
      </button>
    </div>
  );

  const href =
    banner.link_url &&
    (/^https?:\/\//i.test(banner.link_url) ? banner.link_url : `https://${banner.link_url}`);

  return (
    <div className="fixed bottom-4 right-4 z-[90] sm:bottom-6 sm:right-6" style={{ insetInlineEnd: 16, insetInlineStart: "auto" }}>
      {href ? (
        <a href={href} target="_blank" rel="noopener noreferrer" className="block">
          {body}
        </a>
      ) : (
        body
      )}
    </div>
  );
}