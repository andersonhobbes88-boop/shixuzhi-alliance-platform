"use client";

import { MATERIAL_TIER_GROUPS, defaultMarkupPct, type MaterialTierGroup } from "@/lib/calc/semi-finished";
import type { MaterialName } from "@/lib/calc/types";

const MATERIALS: MaterialName[] = ["木", "铁", "石", "棉", "皮"];

interface Props {
  /** key 为 `${material}:${tierGroup}`，value 为加成系数百分比；null = 使用默认 */
  value: Record<string, number | null>;
  onChange: (next: Record<string, number | null>) => void;
  /** 只读模式（加成率修改权限未授予时）：输入禁用、不可恢复默认 */
  readOnly?: boolean;
}

/**
 * 半成品加成系数调整版块：5 种材料 × 7 个大等级（T2~T8）。
 * 加成系数 n% 等价于公式除以 (1 + n%)：默认 100% 即除以 2；系数越大，半成品成本越高。
 * 每个大等级的系数作用于其全部小档（如 T4 影响 T4.0~T4.4）。
 */
export function SemiMarkupCard({ value, onChange, readOnly = false }: Props) {
  function update(material: string, group: MaterialTierGroup, raw: string) {
    const key = `${material}:${group}`;
    const next = { ...value };
    if (raw === "") {
      next[key] = null;
      onChange(next);
      return;
    }
    const n = Number(raw);
    if (!Number.isFinite(n) || n < 0 || n > 500) return;
    next[key] = n;
    onChange(next);
  }

  function resetAll() {
    const next: Record<string, number | null> = {};
    for (const m of MATERIALS) {
      for (const g of MATERIAL_TIER_GROUPS) next[`${m}:${g}`] = null;
    }
    onChange(next);
  }

  return (
    <div className="mt-5 rounded-card border border-line-soft bg-surface shadow-card">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line-soft p-5">
        <div className="min-w-0">
          <h2 className="text-[16px] font-semibold">半成品加成系数</h2>
          <p className="mt-0.5 text-[12.5px] leading-relaxed text-ink-3">
            {readOnly
              ? "当前账号仅有查看权限（只读）；调整加成系数请联系店主授权「加成率修改」。"
              : "调整半成品加工的加成系数：100% 即公式除以 2、80% 即除以 1.8，以此类推，系数越大半成品成本越高。每个大等级的系数作用于其全部小档（如 T4 影响 T4.0~T4.4），调整保存后前台成本与售价立即变化。"}
          </p>
        </div>
        {!readOnly && (
          <button
            type="button"
            onClick={resetAll}
            className="h-9 shrink-0 rounded-pill border border-line px-4 text-[12.5px] font-medium text-ink-2 transition-colors hover:border-accent hover:text-accent"
          >
            全部恢复默认
          </button>
        )}
      </div>

      <div className="scroll-thin overflow-x-auto">
        <table className="w-full min-w-[680px] border-collapse text-[13px]">
          <thead>
            <tr className="text-ink-3">
              <th className="sticky left-0 z-10 w-16 bg-surface px-5 py-3 text-left font-medium">材料</th>
              {MATERIAL_TIER_GROUPS.map((g) => (
                <th key={g} className="px-2 py-3 text-right font-medium uppercase">
                  {g}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {MATERIALS.map((m) => (
              <tr key={m} className="border-t border-line-soft">
                <td className="sticky left-0 z-10 bg-surface px-5 py-2.5">
                  <span className="inline-flex h-8 w-8 items-center justify-center rounded-pill bg-black/5 text-[14px] font-semibold">
                    {m}
                  </span>
                </td>
                {MATERIAL_TIER_GROUPS.map((g) => {
                  const key = `${m}:${g}`;
                  const def = defaultMarkupPct(m, g);
                  const v = value[key] ?? null;
                  return (
                    <td key={g} className="px-2 py-2.5">
                      <input
                        type="number"
                        min={0}
                        max={500}
                        step="1"
                        value={v ?? ""}
                        placeholder={def === null ? "" : String(def)}
                        aria-label={`${m} ${g} 加成系数`}
                        disabled={readOnly}
                        onChange={(e) => update(m, g, e.target.value)}
                        className={`num h-9 w-full rounded-control border border-transparent px-2.5 text-right text-[13px] outline-none transition-all hover:border-line focus:border-accent focus:bg-white focus:ring-2 focus:ring-accent/20 disabled:cursor-not-allowed disabled:hover:border-transparent ${
                          v === null ? "bg-black/[0.02] text-ink-3" : "bg-black/[0.03]"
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
        输入框内的浅色数字为当前默认系数（由原表公式换算）；留空或清空即恢复默认。注意：棉材料 T4.2/T4.3
        两个小档的原表默认系数为 60%，统一调整 T4 系数时会一并覆盖。
      </p>
    </div>
  );
}
