"use client";

import { useEffect, useState } from "react";
import Link from "next/link";

type SessionUser = { name?: string | null; role?: string | null };
type SessionResponse = { data?: { user?: SessionUser | null } };

/** 顶部身份入口只展示服务端真实会话结果，避免未登录时误显示为已登录。 */
export function SessionIndicator({ className = "market-login" }: { className?: string }) {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let active = true;
    fetch("/api/auth/session", { cache: "no-store" })
      .then((response) => response.ok ? response.json() as Promise<SessionResponse> : null)
      .then((payload) => {
        if (!active) return;
        setUser(payload?.data?.user ?? null);
        setLoaded(true);
      })
      .catch(() => {
        if (active) setLoaded(true);
      });
    return () => {
      active = false;
    };
  }, []);

  const href = user ? "/profile" : "/login";
  const label = !loaded ? "身份状态" : user ? `${user.name || "已登录"} · 身份与设置` : "登录";
  return <Link href={href} className={className} aria-label={user ? "打开身份与设置" : "登录联盟平台"}>{label}</Link>;
}

