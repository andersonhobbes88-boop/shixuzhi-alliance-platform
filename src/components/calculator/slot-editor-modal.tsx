"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, Search, X } from "lucide-react";
import { EQUIPMENT_LEVELS, type Equipment } from "@/lib/calc/types";
import { slotMatchesEquipment, isPurchasableSlot, isGoodsSlotKey, slotMatchesGoods, type LoadoutSlotKey, type LoadoutSlotRef, type LoadoutGoodsLite } from "@/lib/loadout-shared";

interface SlotEditorModalProps {
  slot: LoadoutSlotKey;
  slotLabelText: string;
  equipment: Equipment[];
  /** 物品库候选（坐骑/食物/药水/充能药油槽位的数据源），弹窗打开时由父组件加载 */
  goods?: LoadoutGoodsLite[];
  pick: string;
  level: string;
  current: LoadoutSlotRef | null | undefined;
  onPick: (v: string) => void;
  onLevel: (v: string) => void;
  onConfirm: () => void;
  onClose: () => void;
}

interface PickerOption {
  value: string;
  label: string;
  /** 额外参与搜索匹配的关键字（英文名/别名/分类品质） */
  keywords?: string;
  /** 候选图标（物品库 data URI） */
  icon?: string;
}

/** 可搜索下拉（模块级受控组件，避免嵌套定义导致输入失焦）：保留下拉选择 + 关键字快速过滤 */
function SearchableSelect({
  value,
  options,
  onChange,
  clearLabel,
  searchPlaceholder = "输入名称 / 别名搜索…",
}: {
  value: string;
  options: PickerOption[];
  onChange: (v: string) => void;
  clearLabel: string;
  searchPlaceholder?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const boxRef = useRef<HTMLDivElement | null>(null);
  const selected = options.find((o) => o.value === value);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter((o) => `${o.label} ${o.keywords ?? ""}`.toLowerCase().includes(q));
  }, [options, query]);

  useEffect(() => {
    if (!open) return;
    function onDocClick(e: MouseEvent) {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  function commit(v: string) {
    onChange(v);
    setOpen(false);
    setQuery("");
  }

  return (
    <div ref={boxRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="input flex w-full items-center justify-between gap-2 text-left"
        title={selected?.label ?? clearLabel}
      >
        <span className="min-w-0 flex-1 truncate">
          {selected ? (
            <span className="flex items-center gap-1.5">
              {selected.icon ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={selected.icon} alt="" className="h-5 w-5 shrink-0 rounded object-cover" />
              ) : null}
              <span className="truncate">{selected.label}</span>
            </span>
          ) : (
            <span className="text-ink-3">{clearLabel}</span>
          )}
        </span>
        <ChevronDown className={`h-4 w-4 shrink-0 text-ink-3 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open ? (
        <div className="absolute left-0 right-0 top-full z-20 mt-1 overflow-hidden rounded-lg border border-line-soft bg-background shadow-lg">
          <div className="relative border-b border-line-soft">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-3" />
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="w-full bg-transparent py-2 pl-8 pr-2 text-[13px] outline-none"
              placeholder={searchPlaceholder}
            />
          </div>
          <div className="max-h-56 overflow-y-auto py-1">
            <button
              type="button"
              onClick={() => commit("")}
              className={`flex w-full items-center px-3 py-1.5 text-left text-[13px] transition hover:bg-accent/[0.06] ${
                !value ? "bg-accent/[0.08] font-medium text-accent" : "text-ink-3"
              }`}
            >
              {clearLabel}
            </button>
            {filtered.map((o) => (
              <button
                key={o.value}
                type="button"
                onClick={() => commit(o.value)}
                className={`flex w-full items-center gap-1.5 px-3 py-1.5 text-left text-[13px] transition hover:bg-accent/[0.06] ${
                  o.value === value ? "bg-accent/[0.08] font-medium text-accent" : ""
                }`}
              >
                {o.icon ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={o.icon} alt="" className="h-5 w-5 shrink-0 rounded object-cover" />
                ) : null}
                <span className="min-w-0 flex-1 truncate" title={o.label}>
                  {o.label}
                </span>
                {o.value === value ? <Check className="h-3.5 w-3.5 shrink-0" /> : null}
              </button>
            ))}
            {filtered.length === 0 ? (
              <p className="px-3 py-2.5 text-[12px] text-ink-3">没有匹配的物品，换个关键词试试。</p>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** 槽位物品选择弹层（模块级组件，避免在父组件内嵌套定义导致输入失焦） */
export function SlotEditorModal({
  slot,
  slotLabelText,
  equipment,
  goods,
  pick,
  level,
  current,
  onPick,
  onLevel,
  onConfirm,
  onClose,
}: SlotEditorModalProps) {
  const goodsMode = isGoodsSlotKey(slot);
  const matched = goodsMode ? [] : equipment.filter((eq) => slotMatchesEquipment(slot, eq));
  const matchedGoods = useMemo(() => (goods ?? []).filter((g) => slotMatchesGoods(slot, g)), [goods, slot]);
  const purchasable = isPurchasableSlot(slot);
  const eqById = new Map(equipment.map((e) => [e.id, e]));
  const goodsById = new Map((goods ?? []).map((g) => [g.id, g]));

  const options = useMemo<PickerOption[]>(
    () =>
      goodsMode
        ? matchedGoods.map((g) => ({
            value: `g${g.id}`,
            label: g.raw || g.name,
            keywords: `${g.name ?? ""} ${g.cat2} ${g.quality}`,
            icon: g.iconUrl || undefined,
          }))
        : matched.map((eq) => ({
            value: String(eq.id),
            label: eq.display_name,
            keywords: `${eq.name ?? ""} ${eq.alias ?? ""}`,
          })),
    [goodsMode, matchedGoods, matched]
  );

  const emptyHint = goodsMode
    ? `物品库暂无「${slotLabelText}」类物品，可在后台物品库补录后自动同步；也可先手动填写物品名占位（仅展示，不参与打造）。`
    : `「${slotLabelText}」暂无物品数据，装备库更新后将自动同步。可先手动填写物品名占位（仅展示，不参与打造）。`;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4" onClick={onClose}>
      <div className="card w-full max-w-sm p-4" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between">
          <p className="text-[14.5px] font-semibold">选择「{slotLabelText}」槽位物品</p>
          <button type="button" onClick={onClose} className="text-ink-3 hover:text-ink">
            <X className="h-4 w-4" />
          </button>
        </div>
        {options.length > 0 ? (
          <>
            <p className="field-label mb-1 mt-3">
              物品{" "}
              <span className="font-normal text-ink-3">
                （{options.length} 件，可下拉选择或输入关键字搜索{goodsMode ? "，来自物品库" : ""}）
              </span>
            </p>
            <SearchableSelect
              value={pick}
              options={options}
              onChange={onPick}
              clearLabel="（清空该槽位）"
              searchPlaceholder={goodsMode ? "输入名称 / 分类 / 品质搜索…" : "输入名称 / 别名搜索…"}
            />
            {purchasable ? (
              <>
                <p className="field-label mb-1 mt-2.5">档位（加入打造申请使用）</p>
                <select value={level} onChange={(e) => onLevel(e.target.value)} className="input">
                  {EQUIPMENT_LEVELS.map((lv) => (
                    <option key={lv} value={lv}>
                      {lv}
                    </option>
                  ))}
                </select>
                <p className="mt-1.5 text-[11.5px] text-ink-3">普通装备 .0 档仅可查看价格不可下单，建议选 .1 及以上。</p>
              </>
            ) : null}
          </>
        ) : (
          <>
            <p className="mt-3 rounded-control bg-warning/10 px-3 py-2 text-[12.5px] text-warning">{emptyHint}</p>
            <p className="field-label mb-1 mt-2.5">物品名称（占位）</p>
            <input value={pick} onChange={(e) => onPick(e.target.value)} className="input" placeholder={`如：${slotLabelText}物品名`} maxLength={64} />
          </>
        )}
        <div className="mt-4 flex gap-2">
          <button type="button" onClick={onConfirm} className="btn-primary flex-1">
            确定
          </button>
          <button type="button" onClick={onClose} className="btn-ghost">
            取消
          </button>
        </div>
        {current ? (
          <p className="mt-2 text-center text-[11.5px] text-ink-3">
            当前：
            {typeof current.id === "number"
              ? eqById.get(current.id)?.display_name
              : current.goodsId
                ? goodsById.get(current.goodsId)?.raw || current.label
                : current.label}
          </p>
        ) : null}
      </div>
    </div>
  );
}
