"use client";

import { type Equipment, type EquipmentLevel } from "@/lib/calc/types";
import { getSalesBlock } from "@/lib/calc/sales";

interface Props {
  value: EquipmentLevel;
  onChange: (lvl: EquipmentLevel) => void;
  /** 当前选中装备，用于标注本店不销售的档位 */
  equipment?: Pick<Equipment, "category"> | null;
  /** 后台「出售开关」关闭的档位（/api/quote 下发），前台红框划线显示暂不出售 */
  closedLevels?: ReadonlySet<string>;
  /** 档位材料市价未维护集合（/api/quote 动态下发：无公式档 + 原料价全 0 档），划线并提示「暂无材料市价」 */
  noMarketLevels?: ReadonlySet<string>;
  /** 销售规则开关（与 getSalesBlock 服务端口径一致，缺省按开启处理） */
  rules?: { zeroTierBan?: boolean };
}

// 前台不提供 T2/T3 制造选项（本店已取消 T2/T3 制造与计价）
const GROUPS: { label: string; levels: EquipmentLevel[] }[] = [{
    label: "T4",
    levels: ["T4.0", "T4.1", "T4.2", "T4.3", "T4.4"],
  },
  {
    label: "T5",
    levels: ["T5.0", "T5.1", "T5.2", "T5.3", "T5.4"],
  },
  {
    label: "T6",
    levels: ["T6.0", "T6.1", "T6.2", "T6.3", "T6.4"],
  },
  {
    label: "T7",
    levels: ["T7.0", "T7.1", "T7.2", "T7.3", "T7.4"],
  },
  {
    label: "T8",
    levels: ["T8.0", "T8.1", "T8.2", "T8.3", "T8.4"],
  },
];

export function LevelPicker({ value, onChange, equipment, closedLevels, noMarketLevels, rules }: Props) {
  return (
    <div className="space-y-2">
      {GROUPS.map((g) => (
        <div key={g.label} className="flex items-center gap-2">
          <span className="level-heading w-8 shrink-0 text-[12px] font-semibold text-ink-3">{g.label}</span>
          <div className="level-choices scroll-thin flex flex-1 gap-1.5 overflow-x-auto pb-0.5">
            {g.levels.map((lvl) => {
              const active = value === lvl;
              const noMarket = (noMarketLevels?.has(lvl) ?? false);
              const blocked = equipment ? getSalesBlock(equipment, lvl, closedLevels, rules).blocked : false;
              const title = blocked
                ? getSalesBlock(equipment!, lvl, closedLevels, rules).reason ?? "该档位不在销售范围"
                : noMarket
                  ? "该档暂需询价，请联系管理员"
                  : undefined;
              return (
                <button
                  key={lvl}
                  type="button"
                  onClick={() => onChange(lvl)}
                  aria-pressed={active}
                  title={title}
                  className={`relative shrink-0 rounded-pill px-3 py-1.5 text-[12.5px] font-medium tabular-nums transition-colors ${
                    active
                      ? "bg-accent text-accent-fg shadow-sm"
                      : blocked || noMarket
                        ? "bg-ink/[0.06] text-ink-3 line-through decoration-ink-3/50 hover:bg-ink/10"
                        : "bg-black/5 text-ink-2 hover:bg-black/10"
                  }`}
                >
                  {lvl}
                  {/* 可算价档右上角琥珀点 = 强调标识；不可选档位不显示任何角标 */}
                  {!blocked && !noMarket && !active && (
                    <span
                      aria-hidden
                      className="absolute -right-0.5 -top-0.5 h-1.5 w-1.5 rounded-full bg-amber-400"
                    />
                  )}
                </button>
              );
            })}
          </div>
        </div>
      ))}
      {equipment && getSalesBlock(equipment, value, closedLevels,rules).blocked && (
        <p className="flex items-center gap-1 text-[12px] text-warning">
          {getSalesBlock(equipment, value, closedLevels,rules).reason}
        </p>
      )}
      <p className="sr-only">共 {GROUPS.reduce((n, group) => n + group.levels.length, 0)} 个等级档位</p>
    </div>
  );
}
