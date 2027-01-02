"use client";

import { Check, Palette } from "lucide-react";
import { useEffect, useRef, useState } from "react";

export const CITY_THEMES = [
  { id: "atum", label: "阿图姆", detail: "暖沙金", swatch: "#c9a56e" },
  { id: "wangdi", label: "望帝", detail: "青岚玉", swatch: "#77b7a1" },
  { id: "danfeng", label: "丹枫城寨", detail: "赤枫夜", swatch: "#c77d73" },
  { id: "geli", label: "格里", detail: "霜蓝石", swatch: "#8fa8c9" },
] as const;

export type CityThemeId = (typeof CITY_THEMES)[number]["id"];
const STORAGE_KEY = "alliance:city-theme";

export function applyCityTheme(theme: CityThemeId) {
  document.documentElement.setAttribute("data-city-theme", theme);
  try {
    window.localStorage.setItem(STORAGE_KEY, theme);
  } catch {
    // 隐私模式下仍保留本次会话的主题。
  }
  window.dispatchEvent(new CustomEvent("alliance:city-theme-change", { detail: theme }));
}

export function CityThemeSwitcher() {
  const [open, setOpen] = useState(false);
  const [theme, setTheme] = useState<CityThemeId>("atum");
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const current = document.documentElement.getAttribute("data-city-theme");
    if (CITY_THEMES.some((item) => item.id === current)) setTheme(current as CityThemeId);
    const onChange = (event: Event) => {
      const next = (event as CustomEvent<string>).detail;
      if (CITY_THEMES.some((item) => item.id === next)) setTheme(next as CityThemeId);
    };
    const onPointerDown = (event: PointerEvent) => {
      if (open && rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    };
    window.addEventListener("alliance:city-theme-change", onChange);
    document.addEventListener("pointerdown", onPointerDown);
    return () => {
      window.removeEventListener("alliance:city-theme-change", onChange);
      document.removeEventListener("pointerdown", onPointerDown);
    };
  }, [open]);

  return <div className="alliance-city-theme" ref={rootRef}>
    <button type="button" className="alliance-sidebar-action" aria-label="切换配色主题" title="切换配色主题" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
      <Palette className="size-4" /><span>配色主题</span>
    </button>
    {open && <div className="alliance-city-theme-menu" role="menu" aria-label="配色主题" onClick={(event) => event.stopPropagation()}>
      <div className="alliance-city-theme-menu-head"><span>配色主题</span><small>四座城域</small></div>
      {CITY_THEMES.map((item) => <button type="button" role="menuitemradio" aria-checked={theme === item.id} key={item.id} className={`alliance-city-theme-option ${theme === item.id ? "is-active" : ""}`} onClick={() => { applyCityTheme(item.id); setTheme(item.id); setOpen(false); }}>
        <i style={{ backgroundColor: item.swatch }} aria-hidden="true" /><span><b>{item.label}</b><small>{item.detail}</small></span>{theme === item.id && <Check className="size-4" />}
      </button>)}
    </div>}
  </div>;
}
