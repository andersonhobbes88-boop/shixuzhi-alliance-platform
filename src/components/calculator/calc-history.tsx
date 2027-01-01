"use client";

import { useEffect, useState } from "react";
import { History, X } from "lucide-react";
import { formatNumber } from "@/lib/format";

/**
 * 单件计算历史（B3）：纯 localStorage，不落库。
 * 记录最近 12 条成功报价（装备+档位+数量+会员价），同装备同档去重置顶；点击卡片回填到计算器。
 */

export const CALC_HISTORY_KEY = "guild_calc_history";
export const CALC_HISTORY_MAX = 12;

export interface CalcHistoryEntry {
  equipmentId: number;
  equipmentName: string;
  level: string;
  quantity: number;
  priceTotal: number;
  at: number; // epoch ms
}

export function readCalcHistory(): CalcHistoryEntry[] {
  try {
    const raw = localStorage.getItem(CALC_HISTORY_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (e): e is CalcHistoryEntry =>
        !!e && typeof e === "object" && typeof (e as CalcHistoryEntry).equipmentId === "number",
    );
  } catch {
    return [];
  }
}

/** 记录一次成功报价：同装备同档去重置顶，超出上限截断 */
export function pushCalcHistory(entry: Omit<CalcHistoryEntry, "at">): void {
  try {
    const prev = readCalcHistory().filter((e) => !(e.equipmentId === entry.equipmentId && e.level === entry.level));
    const next = [{ ...entry, at: Date.now() }, ...prev].slice(0, CALC_HISTORY_MAX);
    localStorage.setItem(CALC_HISTORY_KEY, JSON.stringify(next));
  } catch {
    /* 存储不可用（隐私模式等）时静默跳过 */
  }
}

export function clearCalcHistory(): void {
  try {
    localStorage.removeItem(CALC_HISTORY_KEY);
  } catch {
    /* ignore */
  }
}

interface Props {
  /** 父组件在 push 后递增，触发面板重新读取 */
  seq: number;
  onPick: (entry: CalcHistoryEntry) => void;
}

export function CalcHistoryPanel({ seq, onPick }: Props) {
  const [items, setItems] = useState<CalcHistoryEntry[]>([]);

  useEffect(() => {
    setItems(readCalcHistory());
  }, [seq]);

  if (items.length === 0) return null;

  return (
    <div className="card mt-4 p-4">
      <div className="flex items-center justify-between">
        <p className="flex items-center gap-1.5 text-[13px] font-semibold text-ink-2">
          <History className="h-3.5 w-3.5 text-ink-3" /> 最近计算
        </p>
        <button
          type="button"
          onClick={() => {
            clearCalcHistory();
            setItems([]);
          }}
          className="flex items-center gap-0.5 text-[11.5px] text-ink-3 hover:text-danger"
        >
          <X className="h-3 w-3" /> 清空
        </button>
      </div>
      <div className="mt-2.5 flex gap-2 overflow-x-auto pb-1">
        {items.map((e) => (
          <button
            key={`${e.equipmentId}:${e.level}`}
            type="button"
            onClick={() => onPick(e)}
            className="group shrink-0 rounded-control border border-line-soft bg-background px-3 py-2 text-left transition hover:border-accent/40 hover:bg-accent/[0.04]"
          >
            <p className="max-w-[150px] truncate text-[12.5px] font-medium text-ink group-hover:text-accent">
              {e.equipmentName}
            </p>
            <p className="num mt-0.5 text-[11px] text-ink-3">
              {e.level} · ×{e.quantity} · {formatNumber(e.priceTotal)}
            </p>
          </button>
        ))}
      </div>
    </div>
  );
}
