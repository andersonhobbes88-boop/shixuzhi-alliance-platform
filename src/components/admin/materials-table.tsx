"use client";
import { currentTiers } from "@/lib/catalog/processing";

import { useMemo, useState } from "react";
import type { MaterialPriceRow } from "@/lib/calc/types";

interface Props {
  rows: MaterialPriceRow[];
  tiers: string[];
  onChange: (next: MaterialPriceRow[]) => void;
  /** 只读模式（价格查看权限无修改权时）：输入禁用 */
  readOnly?: boolean;
}

const MATERIALS = ["木", "铁", "石", "棉", "皮"];

// 半成品无公式档（Excel 参数表内无原料价与公式）：恒琥珀提示，结构限制不随数据变化
const NO_FORMULA_SEMI_TIERS = new Set(["T4.4", "T5.4", "T6.4", "T7.4", "T8.4"]);

export function MaterialsTable({ rows, tiers, onChange, readOnly = false }: Props) {
  const [query, setQuery] = useState("");

  // 档位列是否「暂无市价」：无公式档恒琥珀；有公式档按当前录入数据动态判定（5 种材料该档价全 0 = 未录入）
  const noMarketTiers = useMemo(() => {
    const set = new Set<string>();
    const priceMap = new Map(rows.map((r) => [`${r.material}:${r.tier}`, Number(r.price) || 0]));
    for (const t of tiers) {
      if (NO_FORMULA_SEMI_TIERS.has(t)) {
        set.add(t);
        continue;
      }
      const allZero = MATERIALS.every((m) => (priceMap.get(`${m}:${t}`) ?? 0) === 0);
      if (allZero) set.add(t);
    }
    return set;
  }, [rows, tiers]);

  // 以 material 为行、tier 为列重排
  const grid = useMemo(() => {
    const map = new Map(rows.map((r) => [`${r.material}:${r.tier}`, r]));
    return MATERIALS.map((m) => ({
      material: m,
      cells: tiers.map((t) => map.get(`${m}:${t}`)),
    }));
  }, [rows, tiers]);

  const visibleTiers = tiers.filter((t) =>
    query.trim() ? t.toLowerCase().includes(query.trim().toLowerCase()) : true
  );

  function update(material: string, tier: string, raw: string) {
    const price = raw === "" ? 0 : Number(raw);
    if (!Number.isFinite(price) || price < 0) return;
    const next = rows.map((r) =>
      r.material === material && r.tier === tier ? { ...r, price } : r
    );
    onChange(next);
  }

  return (
    <div className="rounded-card border border-line-soft bg-surface shadow-card">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line-soft p-5">
        <div>
          <h2 className="text-[16px] font-semibold">原材料市价</h2>
          <p className="mt-0.5 text-[12.5px] text-ink-3">
            {readOnly
              ? "当前账号仅有价格查看权限（只读）；修改请联系店主授权「材料与神器市价修改」。"
              : "录入 5 种材料 × 27 个等级档位的市场单价（银币），半成品成本按内置公式自动递推"}
          </p>
        </div>
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="筛选档位，如 T6"
          className="h-9 w-40 rounded-pill border border-line bg-white px-3.5 text-[13px] outline-none focus:border-accent focus:ring-2 focus:ring-accent/20"
        />
      </div>

      <div className="scroll-thin overflow-x-auto">
        <table className="w-full min-w-[1872px] border-collapse text-[13px]">
          <thead>
            <tr className="text-ink-3">
              <th className="sticky left-0 z-10 w-14 bg-surface px-3 py-3 text-left font-medium">
                材料
              </th>
              {visibleTiers.map((t) => {
                const noMarket = noMarketTiers.has(t);
                return (
                  <th
                    key={t}
                    title={noMarket ? "该等级暂无原材料市价" : undefined}
                    className={`px-1.5 py-3 text-right font-medium tabular-nums ${
                      noMarket ? "bg-amber-50/60 text-amber-600" : ""
                    }`}
                  >
                    {t}{!currentTiers.has(t) && <small className="block text-warning" title="未列入望帝第五版，沿用历史值">待核</small>}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {grid.map((row) => (
              <tr key={row.material} className="border-t border-line-soft">
                <td className="sticky left-0 z-10 bg-surface px-3 py-2.5">
                  <div className="flex items-center gap-2">
                    <span className="inline-flex h-8 w-8 items-center justify-center rounded-pill bg-black/5 text-[14px] font-semibold">
                      {row.material}
                    </span>
                  </div>
                </td>
                {row.cells
                  .filter((c): c is MaterialPriceRow => !!c && visibleTiers.includes(c.tier))
                  .map((cell) => {
                    const price = Number(cell.price);
                    const noMarket = noMarketTiers.has(cell.tier);
                    const isEmpty = price === 0;
                    return (
                      <td
                        key={cell.tier}
                        className={`px-1.5 py-2.5 ${noMarket ? "bg-amber-50/40" : ""}`}
                      >
                        <input
                          type="number"
                          min={0}
                          step="0.01"
                          value={cell.price}
                          aria-label={`${cell.material} ${cell.tier} 价格`}
                          disabled={readOnly}
                          onChange={(e) => update(cell.material, cell.tier, e.target.value)}
                          className={`num h-9 w-full rounded-control border border-transparent px-1.5 text-right text-[12.5px] outline-none transition-colors [-moz-appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none hover:border-line focus:border-accent focus:bg-white focus:ring-2 focus:ring-accent/20 disabled:cursor-not-allowed disabled:hover:border-transparent ${
                            isEmpty ? "bg-black/[0.02] text-ink-3" : "bg-black/[0.03]"
                          }`}
                        />
                      </td>
                    );
                  })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <p className="border-t border-line-soft px-5 py-3 text-[12px] leading-relaxed text-ink-3">
        琥珀色列 = 半成品无公式的档位（T4.4 / T5.4 / T6.4 / T7.4 / T8.4，装备算价需另核半成品单价）或该档 5 种材料市价均未录入的档位（随录入动态消除）。
        各档半成品价格见下方「半成品价格」自动计算表。原材料参考截图请在「材料库」页维护。
      </p>
    </div>
  );
}
