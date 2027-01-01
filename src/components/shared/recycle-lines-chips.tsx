"use client";

import { useMemo } from "react";
import { formatNumber } from "@/lib/format";

// 回收单材料明细 chips：按材料分组渲染（铁/石/棉/木/皮 各一行组），半成品行用主色区分
export interface RecycleLineItem {
  kind?: string;
  material: string;
  tier: string;
  quantity: number;
}

export function RecycleLinesChips({ lines }: { lines: RecycleLineItem[] }) {
  const groups = useMemo(() => {
    const m = new Map<string, RecycleLineItem[]>();
    for (const l of lines) {
      const arr = m.get(l.material);
      if (arr) arr.push(l);
      else m.set(l.material, [l]);
    }
    return Array.from(m.entries());
  }, [lines]);

  return (
    <div className="space-y-1">
      {groups.map(([material, items]) => (
        <div key={material} className="flex items-start gap-1.5">
          <span className="w-6 shrink-0 pt-[3px] text-[12px] font-semibold text-ink-3">{material}</span>
          <div className="flex flex-wrap gap-1">
            {items.map((l, i) => (
              <span
                key={`${l.kind === "semi" ? "semi" : "raw"}|${l.tier}|${i}`}
                title={`${l.material}·${l.tier}${l.kind === "semi" ? "（半成品）" : ""} ×${formatNumber(l.quantity)}`}
                className={
                  l.kind === "semi"
                    ? "rounded-pill bg-accent/10 px-2 py-0.5 text-[12px] text-accent"
                    : "rounded-pill bg-black/[0.05] px-2 py-0.5 text-[12px] text-ink-2 dark:bg-white/10"
                }
              >
                {l.kind === "semi" ? "半·" : ""}
                {l.tier} <span className="num">×{formatNumber(l.quantity)}</span>
              </span>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
