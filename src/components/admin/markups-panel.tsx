"use client";

import { useEffect, useState } from "react";
import { Info, Tags } from "lucide-react";
import type { MarkupSettings } from "@/lib/calc/types";
import { formatNumber } from "@/lib/format";
import { formatDiscountRate, formatDiscountFold } from "@/lib/calc/discount";

interface Props {
  value?: MarkupSettings;
  onChange?: (v: MarkupSettings) => void;
}

type Lv = {
  id: number;
  name: string;
  markup: number;
  creditLimit: number | string;
  sortOrder: number;
  active: boolean;
};

export function MarkupsPanel(_props: Props) {
  const [levels, setLevels] = useState<Lv[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    void fetch("/api/admin/levels")
      .then((lr) => lr.json())
      .then((ld) => setLevels(((ld as { data?: unknown }).data ?? []) as Lv[]))
      .catch(() => void 0)
      .finally(() => setLoading(false));
  }, []);

  const sorted = [...levels].sort((a, b) => a.sortOrder - b.sortOrder);

  return (
    <div className="rounded-card border border-line-soft bg-surface p-6 shadow-card">
      <div className="flex items-center gap-2">
        <h2 className="text-[16px] font-semibold">会员等级 / 标签 加成</h2>
      </div>
      <p className="mt-1 flex items-start gap-1.5 text-[12.5px] leading-relaxed text-ink-3">
        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        售价 = 单件总成本 × (1 + 加成率)。加成率由「会员所属等级」自动套用，无需手动维护；越高级的会员加成越低（越优惠）。界面统一按「折扣率」展示：折扣率为该等级售价相对市场价（市场基准加成 80%）的折算率，折扣率越低越优惠。
      </p>

      {loading ? (
        <p className="mt-4 text-[13px] text-ink-3">加载中…</p>
      ) : (
        <>
          <div className="mt-5">
            <p className="mb-2 text-[13px] font-semibold">基础等级加成（按会员所属等级自动套用）</p>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[480px] text-left text-[13px]">
                <thead>
                  <tr className="text-ink-3">
                    <th className="py-1.5 pr-3 font-medium">等级</th>
                    <th className="py-1.5 pr-3 font-medium">折扣率（按市场价）</th>
                    <th className="py-1.5 pr-3 font-medium">加成率</th>
                    <th className="py-1.5 font-medium">欠款额度</th>
                  </tr>
                </thead>
                <tbody>
                  {sorted.map((lv) => (
                      <tr key={lv.id} className="border-t border-line-soft">
                        <td className="py-2 pr-3 font-medium">{lv.name}</td>
                        <td className="num py-2 pr-3">{formatDiscountFold(lv.markup ?? 0)}（{formatDiscountRate(lv.markup ?? 0)}）</td>
                        <td className="num py-2 pr-3">+{Math.round((lv.markup ?? 0) * 100)}%</td>
                        <td className="num py-2">
                          {formatNumber(Number(lv.creditLimit) || 0)}
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="mt-5 rounded-control border border-line-soft bg-ink-0/40 p-4">
            <p className="flex items-center gap-1.5 text-[12.5px] font-medium">
              <Tags className="h-4 w-4 text-accent" /> 编辑入口
            </p>
            <ul className="mt-2 space-y-1 text-[12.5px] leading-relaxed text-ink-3">
              <li>· 调整加成率 → 在「会员等级」面板编辑对应等级的加成。</li>
              <li>· 标签仅作分类标记，与等级/加成无关。</li>
            </ul>
          </div>
        </>
      )}
    </div>
  );
}