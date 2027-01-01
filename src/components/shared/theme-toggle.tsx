"use client";

import { useEffect, useState } from "react";
import { Moon, Sun } from "lucide-react";

/** 全站通用日夜模式切换（localStorage "guild_theme"，默认暗色）。前台顶栏与管理后台顶栏共用。 */
export function ThemeToggle() {
  const [dark, setDark] = useState(true);

  useEffect(() => {
    const isDark = localStorage.getItem("guild_theme") !== "light";
    document.documentElement.classList.toggle("dark", isDark);
    setDark(isDark);
  }, []);

  function toggle() {
    const next = !dark;
    setDark(next);
    document.documentElement.classList.toggle("dark", next);
    localStorage.setItem("guild_theme", next ? "dark" : "light");
  }

  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={dark ? "切换到亮色模式" : "切换到暗色模式"}
      className="flex h-9 w-9 items-center justify-center rounded-control border border-line-soft bg-surface text-ink-2 transition-colors hover:text-ink"
    >
      {dark ? <Sun className="h-4 w-4" aria-hidden /> : <Moon className="h-4 w-4" aria-hidden />}
    </button>
  );
}
