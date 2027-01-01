"use client";

import { useEffect, useState } from "react";
import { Droplets, Loader2 } from "lucide-react";
import { WATERMARK_CHANGED_EVENT } from "@/components/shared/watermark";
import { centerNotify } from "@/components/notify/center-notify";

/** 后台水印开关卡（管理员版块）：配置存 app_settings，切换后广播事件让水印层即时生效 */
export function WatermarkCard() {
  const [wmEnabled, setWmEnabled] = useState<boolean | null>(null);
  const [wmSaving, setWmSaving] = useState(false);

  useEffect(() => {
    let alive = true;
    fetch("/api/admin/settings/watermark")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (alive) setWmEnabled(Boolean(j?.data?.enabled ?? true));
      })
      .catch(() => alive && setWmEnabled(true));
    return () => {
      alive = false;
    };
  }, []);

  async function toggleWatermark(next: boolean) {
    setWmSaving(true);
    try {
      const res = await fetch("/api/admin/settings/watermark", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: next }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) centerNotify({ kind: "err", title: "保存失败", message: json.error ?? "请稍后重试" });
      else {
        setWmEnabled(next);
        window.dispatchEvent(new Event(WATERMARK_CHANGED_EVENT));
        centerNotify({ kind: "ok", title: next ? "后台水印已开启" : "后台水印已关闭", message: next ? "后台页面将平铺显示当前管理员溯源信息" : "后台页面不再显示水印" });
      }
    } catch {
      centerNotify({ kind: "err", title: "网络异常", message: "保存失败，请稍后重试" });
    } finally {
      setWmSaving(false);
    }
  }

  return (
    <div className="card max-w-lg space-y-3 p-6">
      <p className="flex items-center gap-1.5 text-[15px] font-semibold">
        <Droplets className="h-4 w-4 text-accent" /> 后台水印
      </p>
      <p className="text-[12.5px] leading-relaxed text-ink-3">
        仅在管理员后台斜向平铺显示当前登录管理员信息，页面内容被截图外传时可定位来源；不影响前台显示。
      </p>
      <button
        type="button"
        disabled={wmEnabled === null || wmSaving}
        aria-pressed={wmEnabled === true}
        onClick={() => wmEnabled !== null && toggleWatermark(!wmEnabled)}
        className="flex items-center gap-2.5 rounded-pill border border-line-soft px-4 py-2 text-[13px] font-medium transition-colors hover:bg-black/5 dark:hover:bg-white/10 disabled:opacity-60"
      >
        {wmSaving ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : (
          <span
            className={`relative inline-block h-4.5 w-8 rounded-full transition-colors ${wmEnabled ? "bg-success" : "bg-black/20 dark:bg-white/25"}`}
          >
            <span
              className={`absolute top-0.5 h-3.5 w-3.5 rounded-full bg-white shadow transition-all ${wmEnabled ? "left-4" : "left-0.5"}`}
            />
          </span>
        )}
        {wmEnabled === null ? "读取中…" : wmEnabled ? "已开启（点击关闭）" : "已关闭（点击开启）"}
      </button>
    </div>
  );
}
