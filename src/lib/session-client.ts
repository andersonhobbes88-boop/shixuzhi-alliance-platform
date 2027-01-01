"use client";

import { useCallback, useEffect, useState } from "react";

export interface SessionUser {
  id: number;
  name: string;
  loginName: string | null;
  role: "admin" | "member";
  levelId: number | null;
  levelName: string | null;
  levelSortOrder?: number | null;
  levelIconUrl?: string | null;
  markup?: number | null;
  balance: number | null;
  mustChangePassword: boolean;
  creditLimit?: number | null;
  canRecycle?: boolean;
  isSuperAdmin?: boolean;
  /** 管理员细粒度权限（超管为 ["*"]） */
  adminPermissions?: string[];
}

export function useSession() {
  const [session, setSession] = useState<SessionUser | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/auth/session", { cache: "no-store" });
      if (res.ok) {
        const json = await res.json();
        setSession((json?.data?.user ?? json?.user ?? null) as SessionUser | null);
      } else {
        setSession(null);
      }
    } catch {
      setSession(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  return { session, loading, refresh, setSession };
}

export async function logout(): Promise<void> {
  await fetch("/api/auth/logout", { method: "POST" });
}
