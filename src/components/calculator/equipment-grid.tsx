"use client";

import { Backpack, Crown, FlaskConical, Footprints, ImageOff, PawPrint, Shield, Shirt, Sword, UtensilsCrossed, Wind, Zap, type LucideIcon } from "lucide-react";
import type { Equipment } from "@/lib/calc/types";
import { LOADOUT_SLOTS, type LoadoutSlotKey, type LoadoutSlots, type LoadoutGoodsLite } from "@/lib/loadout-shared";

/**
 * 游戏装备栏网格（复刻游戏内装备栏）：
 * 暗色石质底图（public/loadout-frame.jpg）上悬浮 3 列槽位方块；
 * 有装备图时图片 object-cover 刚好铺满整个方块、遮挡底色；
 * 无图时显示槽位剪影图标 + 红色槽位名；点击格子触发 onSlotClick 修改。
 * 纯展示/受控组件，不持有状态，因此不会因父组件重渲染导致输入失焦。
 */
interface EquipmentGridProps {
  slots: LoadoutSlots;
  equipment: Equipment[];
  /** 物品库条目表（按 goodsId 渲染坐骑/食物/药水/充能药油等槽位图标） */
  goodsById?: Map<number, LoadoutGoodsLite>;
  onSlotClick?: (key: LoadoutSlotKey) => void;
  /** 是否可交互（编辑器内可点击改装备；展示态只读） */
  interactive?: boolean;
  size?: "sm" | "md" | "lg";
  /** 外层附加类名（控制宽度） */
  className?: string;
}

/** 槽位剪影图标（复刻截图里每个格子中的暗色物品剪影） */
const SLOT_ICONS: Record<LoadoutSlotKey, LucideIcon> = {
  bag: Backpack,
  head: Crown,
  cape: Wind,
  weapon: Sword,
  armor: Shirt,
  offhand: Shield,
  potion: FlaskConical,
  shoes: Footprints,
  food: UtensilsCrossed,
  oil: Zap,
  mount: PawPrint,
};

function eqName(eq: Equipment | undefined, gd: LoadoutGoodsLite | undefined, ref: LoadoutSlots[LoadoutSlotKey], fallback: string): string {
  if (eq) return eq.display_name || eq.name;
  if (gd) return gd.raw || gd.name;
  if (ref?.label) return ref.label;
  return fallback;
}

export function EquipmentGrid({ slots, equipment, goodsById, onSlotClick, interactive = false, size = "md", className = "" }: EquipmentGridProps) {
  const eqById = new Map(equipment.map((e) => [e.id, e]));
  // 内框（裂纹石板区）相对底图恒定占比：横向约 67%、纵向约 75%，水平垂直居中；
  // 容器固定 aspect-[4/5]（与底图像素比例一致）→ 底图不变形、内框占比恒定，格子对齐内框即可铺满且不溢出。
  const gap = size === "sm" ? "gap-1.5 sm:gap-2" : size === "lg" ? "gap-2.5 sm:gap-3" : "gap-2 sm:gap-2.5";
  const iconText = size === "sm" ? "text-[9.5px]" : size === "lg" ? "text-[12.5px]" : "text-[11px]";
  const ghost = size === "sm" ? "h-5 w-5" : size === "lg" ? "h-9 w-9" : "h-7 w-7";
  const ghostEmpty = size === "sm" ? "h-4 w-4" : size === "lg" ? "h-8 w-8" : "h-6 w-6";

  return (
    <div className={`relative aspect-[4/5] overflow-hidden rounded-lg border border-amber-900/50 shadow-[inset_0_0_24px_rgba(0,0,0,0.55)] ${className}`}>
      {/* 石质雕花底图（复刻游戏装备栏背景） */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/loadout-frame.jpg" alt="" aria-hidden className="absolute inset-0 h-full w-full object-cover" />
      <div className="absolute inset-0 bg-black/45" aria-hidden />
      {/* 槽位层：垂直水平居中，格子宽对齐内框（横向 67%）→ 铺满且不超出内框；随容器放大而放大 */}
      <div className="absolute inset-0 flex items-center justify-center">
        <div className={`grid w-[66%] grid-cols-3 ${gap}`}>
          {LOADOUT_SLOTS.map((s, i) => {
          const ref = slots[s.key];
          const eq = ref && typeof ref.id === "number" ? eqById.get(ref.id) : undefined;
          const gd = ref?.goodsId ? goodsById?.get(ref.goodsId) : undefined;
          const img = eq?.image_url || gd?.iconUrl || "";
          const filled = !!eq || !!gd || !!ref?.label;
          const name = eqName(eq, gd, ref, s.label);
          const clickable = interactive && !!onSlotClick;
          const Ghost = SLOT_ICONS[s.key];
          return (
            <button
              key={s.key}
              type="button"
              disabled={!clickable}
              onClick={() => clickable && onSlotClick(s.key)}
              className={`group relative flex aspect-square flex-col items-center justify-center overflow-hidden rounded-md border transition ${
                i === 10 ? "col-start-3" : ""
              } ${
                filled
                  ? "border-amber-700/60 bg-[#14100c]/95 shadow-[inset_0_1px_0_rgba(251,191,36,0.12)]"
                  : "border-stone-700/50 bg-[#100d0a]/80"
              } ${clickable ? "cursor-pointer hover:border-amber-400 hover:shadow-[0_0_0_1px_rgba(251,191,36,0.4)]" : "cursor-default"}`}
            >
              {/* 槽位内容 */}
              {img ? (
                // 装备/物品图片：铺满整个方块，遮挡底色（object-cover 保证刚好占满）
                // eslint-disable-next-line @next/next/no-img-element
                <img src={img} alt={name} className="absolute inset-0 h-full w-full object-cover" />
              ) : filled ? (
                // 有装备/手填物品但无图：剪影淡显 + 名称居中
                <>
                  <Ghost className={`absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-[62%] text-stone-500/40 ${ghost}`} strokeWidth={1.5} aria-hidden />
                  <span
                    className={`relative z-10 line-clamp-2 px-1 text-center font-semibold leading-tight text-stone-100 ${iconText}`}
                    style={{ textShadow: "0 1px 2px rgba(0,0,0,0.9)" }}
                  >
                    {name}
                  </span>
                </>
              ) : (
                // 空槽位：红色槽位名在上、暗色剪影在下（复刻游戏截图观感）
                <>
                  <span className={`absolute inset-x-0 top-[16%] px-0.5 text-center font-semibold leading-tight tracking-wide text-red-500/95 ${iconText}`}>
                    {name}
                  </span>
                  <Ghost className={`absolute bottom-[8%] left-1/2 -translate-x-1/2 text-stone-600/45 ${ghostEmpty}`} strokeWidth={1.5} aria-hidden />
                </>
              )}
              {/* 档位角标 */}
              {eq && ref?.level ? (
                <span className="absolute bottom-0 right-0 rounded-tl bg-amber-500/90 px-1 text-[9px] font-bold leading-4 text-black">
                  {ref.level}
                </span>
              ) : null}
              {/* 无图有装备的兜底提示 */}
              {eq && !eq.image_url ? (
                <ImageOff className="absolute bottom-1 left-1 h-2.5 w-2.5 text-stone-600/70" strokeWidth={1.5} aria-hidden />
              ) : null}
              {/* 悬浮提示：点击修改 */}
              {clickable ? (
                <span className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center bg-black/60 opacity-0 transition group-hover:opacity-100">
                  <span className="rounded bg-amber-500 px-2 py-0.5 text-[10.5px] font-medium text-black">点击修改</span>
                </span>
              ) : null}
            </button>
          );
        })}
        </div>
      </div>
    </div>
  );
}
