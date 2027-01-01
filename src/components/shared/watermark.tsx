"use client";

import { useCallback, useEffect, useState } from "react";
import { useSession } from "@/lib/session-client";

/** 水印配置变更事件：后台「账户」面板保存开关后派发，水印层即时重拉 */
export const WATERMARK_CHANGED_EVENT = "guild_watermark_changed";

/**
 * 后台溯源水印层：仅挂在 /admin，登录管理员显示「#ID 昵称」。
 * 斜向平铺、pointer-events-none 不可交互、亮暗主题各一套配色（白天深石板蓝低透明度，暗色浅灰）；
 * 开关由管理员后台「账户 → 后台水印」配置（app_settings: admin_watermark_enabled），
 * 登录态变化或配置保存后自动重拉生效。内容被截图外传时可定位来源。
 */
export default function Watermark() {
  const { session } = useSession();
  const [label, setLabel] = useState<string | null>(null);
  const [enabled, setEnabled] = useState<boolean | null>(null); // null = 配置未加载，先不渲染
  const [dark, setDark] = useState(false);

  useEffect(() => {
    // 仅在已登录时显示水印（后台页面未登录会被服务端重定向，但 session 刷新间隙保持空）
    setLabel(session ? `#${session.id} ${session.name}` : null);
  }, [session]);

  const loadConfig = useCallback(() => {
    fetch("/api/admin/settings/watermark")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => setEnabled(Boolean(j?.data?.enabled ?? true)))
      .catch(() => setEnabled(true));
  }, []);

  // 挂载与登录态变化时重拉配置（兼容登录后自动刷新水印状态）
  useEffect(() => {
    loadConfig();
  }, [loadConfig, session?.id]);

  // 「账户」面板保存开关后派发事件，这里即时重拉
  useEffect(() => {
    const onChange = () => loadConfig();
    window.addEventListener(WATERMARK_CHANGED_EVENT, onChange);
    return () => window.removeEventListener(WATERMARK_CHANGED_EVENT, onChange);
  }, [loadConfig]);

  // 主题感知配色：跟随 <html> 的 dark class（data URI 里用不了 CSS 变量，只能 JS 侧重生成）
  useEffect(() => {
    const el = document.documentElement;
    const sync = () => setDark(el.classList.contains("dark"));
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(el, { attributes: true, attributeFilter: ["class"] });
    return () => observer.disconnect();
  }, []);

  if (enabled === false || !label) return null;
  // 用户名进入 SVG 前经 XML 转义（文本节点内只需 & < >），整段 SVG 再 encodeURIComponent 成 data URI
  const safe = label.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const fill = dark ? "#8b95a5" : "#334155";
  const opacity = dark ? 0.1 : 0.075;
  const tile =
    `<svg xmlns='http://www.w3.org/2000/svg' width='280' height='170'>` +
    `<text x='140' y='85' font-family='system-ui,sans-serif' font-size='13' fill='${fill}' fill-opacity='${opacity}' ` +
    `text-anchor='middle' transform='rotate(-24 140 85)'>${safe}</text></svg>`;
  const uri = `data:image/svg+xml;utf8,${encodeURIComponent(tile)}`;
  return <div aria-hidden className="watermark-layer" style={{ backgroundImage: `url("${uri}")` }} />;
}
