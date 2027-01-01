"use client";

import { useEffect } from "react";

/**
 * 邀请链接捕获（全局挂载）：
 * URL 带 ?invite=推广码 时写入 localStorage（30 天有效），新用户先浏览网页、
 * 之后任何时候回到注册页，邀请码都会自动回填（注册成功后清除）。
 */
export default function InviteCapture() {
  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const raw = (params.get("invite") ?? "").trim().toUpperCase();
      if (!raw || raw.length > 32) return;
      window.localStorage.setItem(
        "guild_invite_capture",
        JSON.stringify({ code: raw, ts: Date.now() }),
      );
    } catch {
      /* 隐私模式等场景下静默失败 */
    }
  }, []);
  return null;
}
