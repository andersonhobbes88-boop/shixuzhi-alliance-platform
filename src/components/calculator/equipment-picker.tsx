"use client";
import {searchNames} from "@/lib/catalog/lookup";
import { standardName } from "@/lib/catalog/lookup";

import { useEffect, useMemo, useRef, useState } from "react";
import type { Equipment } from "@/lib/calc/types";

interface Props {
  equipment: Equipment[];
  value: Equipment | null;
  onChange: (e: Equipment) => void;
}

export function EquipmentPicker({ equipment, value, onChange }: Props) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<string>("全部");
  const [sub, setSub] = useState<string>("全部");
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  // 一级大类（固定顺序，非从数据推）
  const CATEGORIES: { key: string; label: string }[] = [
    { key: "全部", label: "全部" },
    { key: "板甲", label: "板甲" },
    { key: "皮甲", label: "皮甲" },
    { key: "布甲", label: "布甲" },
    { key: "武器", label: "武器" },
    { key: "配件", label: "配件" },
    { key: "采集", label: "采集工具" },
  ];

  // 二级子类：防具按部位，武器按类型；配件/采集仅一层
  const SUBS: Record<string, string[]> = {
    "板甲": ["全部", "衣", "头", "鞋"],
    "皮甲": ["全部", "衣", "头", "鞋"],
    "布甲": ["全部", "衣", "头", "鞋"],
    "武器": ["全部", "剑", "匕首", "长矛", "斧头", "锤子", "棍子", "弓箭", "弩箭", "法杖", "副手"],
  };

  // 判断装备是否命中当前二级子类
  const matchSub = (e: Equipment, cat: string, s: string): boolean => {
    if (s === "全部") return true;
    const part = e.part || "";
    if (cat === "板甲" || cat === "皮甲" || cat === "布甲") {
      if (s === "衣") return part.includes("防具") || part.includes("衣服");
      if (s === "头") return part.includes("帽子");
      if (s === "鞋") return part.includes("鞋子");
      return false;
    }
    // 武器：归一子类别名
    if (s === "法杖") return part.includes("法杖");
    if (s === "弓箭") return part.includes("弓箭");
    if (s === "弩箭") return part.includes("弩箭");
    return part === s;
  };

  const subs = category === "全部" ? [] : SUBS[category] ?? [];

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return equipment.filter((e) => {
      if (category !== "全部" && e.category !== category) return false;
      if (subs.length && !matchSub(e, category, sub)) return false;
      if (!q) return true;
      const display = e.display_name || e.name;
      return (
        standardName(e.display_name).toLowerCase().includes(q) ||
        display.toLowerCase().includes(q) ||
        e.name.toLowerCase().includes(q) ||
        searchNames(e).some(name=>name.toLowerCase().includes(q)) ||
        e.artifact_key.toLowerCase().includes(q)
      );
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [equipment, query, category, sub, subs.length]);

  const grouped = useMemo(() => {
    const map = new Map<string, Equipment[]>();
    filtered.forEach((e) => {
      const arr = map.get(e.category) ?? [];
      arr.push(e);
      map.set(e.category, arr);
    });
    return Array.from(map.entries());
  }, [filtered]);

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        aria-label={value ? "选择装备，当前"+(value.display_name||value.name) : "选择装备"}
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex h-12 w-full items-center justify-between rounded-control border border-line bg-white px-4 text-left transition-shadow hover:shadow-sm focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20"
      >
        <span className="min-w-0">
          {value ? (
            <span className="flex items-center gap-2">
              {value.image_url ? (
                <img src={value.image_url} alt="" className="h-8 w-8 shrink-0 rounded-lg bg-black/5 object-cover" loading="lazy" />
              ) : null}
              <span className="truncate text-[15px] font-medium">
                {value.display_name || value.name}
              </span>
              <span className="shrink-0 rounded-pill bg-black/5 px-2 py-0.5 text-[11px] text-ink-2">
                {value.category}
                {value.part ? ` · ${value.part}` : ""}
              </span>
            </span>
          ) : (
            <span className="text-ink-3">选择装备</span>
          )}
        </span>
        <svg
          className={`h-4 w-4 shrink-0 text-ink-3 transition-transform ${open ? "rotate-180" : ""}`}
          viewBox="0 0 16 16"
          fill="none"
        >
          <path d="M4 6l4 4 4-4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>

      {open && (
        <div className="animate-fade-in absolute z-50 mt-2 w-full overflow-hidden rounded-card border border-line bg-white shadow-pop">
          <div className="border-b border-line-soft p-2.5">
            <div className="flex items-center gap-2 rounded-control bg-black/5 px-3">
              <svg className="h-4 w-4 text-ink-3" viewBox="0 0 16 16" fill="none">
                <circle cx="7" cy="7" r="4.5" stroke="currentColor" strokeWidth="1.5" />
                <path d="M10.5 10.5L14 14" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
              </svg>
              <input
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="搜索装备名 / 部件"
                className="h-9 w-full bg-transparent text-[14px] outline-none placeholder:text-ink-3"
              />
            </div>
            <div className="scroll-thin mt-2 flex gap-1.5 overflow-x-auto pb-0.5">
              {CATEGORIES.map((c) => (
                <button
                  key={c.key}
                  type="button"
                  onClick={() => {
                    setCategory(c.key);
                    setSub("全部");
                  }}
                  className={`shrink-0 rounded-pill px-2.5 py-1 text-[12px] font-medium transition-colors ${
                    category === c.key
                      ? "bg-ink text-white"
                      : "bg-black/5 text-ink-2 hover:bg-black/10"
                  }`}
                >
                  {c.label}
                </button>
              ))}
            </div>
            {subs.length > 0 && (
              <div className="scroll-thin mt-1.5 flex gap-1.5 overflow-x-auto pb-0.5 border-t border-line-soft pt-1.5">
                {subs.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setSub(s)}
                    className={`shrink-0 rounded-pill px-2.5 py-0.5 text-[12px] font-medium transition-colors ${
                      sub === s
                        ? "bg-accent text-accent-fg"
                        : "bg-black/5 text-ink-2 hover:bg-black/10"
                    }`}
                  >
                    {s}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="scroll-thin max-h-72 overflow-y-auto p-1.5">
            {grouped.length === 0 && (
              <p className="py-8 text-center text-[13px] text-ink-3">
                没有匹配的装备
              </p>
            )}
            {grouped.map(([cat, items]) => (
              <div key={cat} className="mb-1">
                <p className="px-2.5 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-ink-3">
                  {cat}
                </p>
                {items.map((e) => (
                  <button
                    key={e.id}
                    type="button"
                    onClick={() => {
                      onChange(e);
                      setOpen(false);
                      setQuery("");
                    }}
                    className={`flex w-full items-center justify-between rounded-[10px] px-2.5 py-2 text-left transition-colors ${
                      value?.id === e.id ? "bg-accent-soft" : "hover:bg-black/5"
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-2.5">
                      <span className="h-9 w-9 shrink-0 overflow-hidden rounded-lg bg-black/5">
                        {e.image_url ? (
                          <img src={e.image_url} alt="" className="h-full w-full object-cover" loading="lazy" />
                        ) : null}
                      </span>
                      <span className="min-w-0">
                        <span className="block truncate text-[14px] font-medium">
                          {e.display_name || e.name}
                        </span>
                        {standardName(e.display_name) !== e.display_name && <span className="block truncate text-[11.5px] text-ink-3">{standardName(e.display_name)}</span>}
                      {e.alias && e.alias !== "—" ? (
                          <span className="block truncate text-[11.5px] text-ink-3">
                            {e.alias}
                          </span>
                        ) : null}
                      </span>
                    </span>
                    <span className="ml-2 shrink-0 text-[11.5px] text-ink-3">
                      {e.part || e.category}
                    </span>
                  </button>
                ))}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
