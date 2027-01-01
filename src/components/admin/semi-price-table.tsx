"use client";

import { useMemo } from "react";
import { Lock } from "lucide-react";
import { MATERIAL_TIERS, type MaterialName, type MaterialPriceRow } from "@/lib/calc/types";
import { computeSemiFinishedPrices } from "@/lib/calc/semi-finished";

const MATERIALS: MaterialName[] = ["木", "铁", "石", "棉", "皮"];

// 表内无半成品递推公式的档位（半成品按 0 计），与原材料市价表的琥珀色提示保持一致
const NO_FORMULA_TIERS = new Set(["T4.4", "T5.4", "T6.4", "T7.4", "T8.4"]);

interface Props {
  /** 原材料市价行（取当前编辑值，输入即实时重算） */
  rows: MaterialPriceRow[];
  /** 半成品加成系数（当前编辑值），key `${material}:${tierGroup}`，null = 内置默认 */
  markups: Record<string, number | null>;
}

function fmt(n: number): string {
  return Math.round(n).toLocaleString("zh-CN");
}

/**
 * 半成品价格表（只读，自动计算）：5 种材料 × 27 档。
 * 由原材料市价 + 半成品加成系数（含未保存的编辑值）实时递推，不支持手动调整。
 */
export function SemiPriceTable({ rows, markups }: Props) {
  const semi = useMemo(() => {
    const raw: Record<string, number> = {};
    for (const r of rows) raw[`${r.material}:${r.tier}`] = Number(r.price) || 0;
    const cleaned: Record<string, number> = {};
    for (const [k, v] of Object.entries(markups)) {
      if (typeof v === "number" && Number.isFinite(v)) cleaned[k] = v;
    }
    return computeSemiFinishedPrices(raw, cleaned);
  }, [rows, markups]);

  const grid = useMemo(
    () =>
      MATERIALS.map((m) => ({
        material: m,
        cells: MATERIAL_TIERS.map((t) => semi[`${m}:${t}`] ?? 0),
      })),
    [semi]
  );

  return (
    <div className="mt-5 rounded-card border border-line-soft bg-surface shadow-card">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line-soft p-5">
        <div>
          <h2 className="flex items-center gap-1.5 text-[16px] font-semibold">
            半成品价格
            <Lock className="h-3.5 w-3.5 text-ink-3" aria-hidden />
            <span className="rounded-pill bg-black/[0.04] px-2 py-0.5 text-[10.5px] font-medium text-ink-3">自动计算 · 不可修改</span>
          </h2>
          <p className="mt-0.5 text-[12.5px] text-ink-3">
            按内置公式由上方原材料市价与下方加成系数自动递推（含尚未保存的编辑值），调整原材料价格或加成系数后此处即时刷新
          </p>
        </div>
        <span className="rounded-pill bg-black/[0.03] px-3 py-1 text-[11.5px] text-ink-3">单位：银币 / 个</span>
      </div>

      <div className="scroll-thin overflow-x-auto">
        <table className="w-full min-w-[1872px] border-collapse text-[13px]">
          <thead>
            <tr className="text-ink-3">
              <th className="sticky left-0 z-10 w-14 bg-surface px-3 py-3 text-left font-medium">材料</th>
              {MATERIAL_TIERS.map((t) => (
                <th
                  key={t}
                  title={NO_FORMULA_TIERS.has(t) ? "该档无递推公式，半成品按 0 计" : undefined}
                  className={`px-1.5 py-3 text-right font-medium tabular-nums ${
                    NO_FORMULA_TIERS.has(t) ? "bg-amber-50/60 text-amber-600" : ""
                  }`}
                >
                  {t}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {grid.map((row) => (
              <tr key={row.material} className="border-t border-line-soft">
                <td className="sticky left-0 z-10 bg-surface px-3 py-2.5">
                  <span className="inline-flex h-8 w-8 items-center justify-center rounded-pill bg-black/5 text-[14px] font-semibold">
                    {row.material}
                  </span>
                </td>
                {row.cells.map((price, i) => {
                  const tier = MATERIAL_TIERS[i];
                  const noFormula = NO_FORMULA_TIERS.has(tier);
                  const isZero = !Number.isFinite(price) || price === 0;
                  return (
                    <td key={tier} className={`px-1.5 py-2.5 ${noFormula ? "bg-amber-50/40" : ""}`}>
                      <div
                        title={`${row.material} 半成品 ${tier}（自动计算）`}
                        className={`num flex h-9 items-center justify-end rounded-control border border-transparent bg-black/[0.03] px-1.5 text-right text-[12.5px] ${
                          isZero ? "text-ink-3" : "text-ink"
                        }`}
                      >
                        {fmt(price)}
                      </div>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <p className="border-t border-line-soft px-5 py-3 text-[12px] leading-relaxed text-ink-3">
        半成品单价 =（本档原材料价 × 原料系数 + 低档半成品价 × 1）÷（1 + 加成系数）；此表仅作展示，如需调整请修改原材料市价或半成品加成系数，不可手动改价。
      </p>
    </div>
  );
}
