"use client";
import {goodsLabel} from "@/lib/catalog/goods";
import { standardName } from "@/lib/catalog/lookup";

import { useEffect, useMemo, useState } from "react";
import { X, Sword, Loader2, Package, Sparkles, Search, ShieldAlert, Plus, Coins, ShieldCheck, ShieldX } from "lucide-react";
import { EQUIPMENT_LEVELS, type Equipment, type EquipmentLevel } from "@/lib/calc/types";
import {
  LOADOUT_TAGS,
  LOADOUT_MAX_TAGS,
  BACKPACK_CATEGORIES,
  backpackSortWeight,
  type BackpackItem,
  type LoadoutSlotKey,
  type LoadoutSlots,
  type LoadoutTag,
  type LoadoutGoodsLite,
} from "@/lib/loadout-shared";
import { EquipmentGrid } from "./equipment-grid";

/** 编辑器草稿（受控） */
export interface LoadoutDraft {
  id?: number;
  name: string;
  tags: LoadoutTag[];
  description: string;
  isPublic: boolean;
  slots: LoadoutSlots;
  backpack: BackpackItem[];
  /** AI 润色已用次数（仅已保存方案可用） */
  polishUsed: number;
  /** 该方案曾被管理员下架（修改内容且无违禁词后才可重新共享） */
  adminUnshared?: boolean;
  /** AI 审核是否已通过（共享前必须审核通过） */
  reviewPassed?: boolean;
}

interface LoadoutEditorProps {
  draft: LoadoutDraft;
  equipment: Equipment[];
  /** 物品库条目（按 goodsId 索引）：方案网格渲染坐骑/食物等槽位图标 */
  goodsById?: Map<number, LoadoutGoodsLite>;
  saving: boolean;
  retargetPick: string;
  retargetBusy: boolean;
  polishBusy: boolean;
  reviewBusy: boolean;
  onChange: (next: LoadoutDraft) => void;
  onClose: () => void;
  onSave: () => void;
  onPolish: () => void;
  onReview: () => void;
  onReviewGuide: () => void;
  onSlotClick: (key: LoadoutSlotKey) => void;
  onRetargetPick: (v: string) => void;
  onApplyRetarget: () => void;
  onBackpackChange: (items: BackpackItem[]) => void;
}

const P_LEVEL_OPTIONS = [5, 6, 7, 8, 9];

/** 背包候选统一模型：装备库条目或物品库条目 */
interface BpCandidate {
  key: string;
  name: string;
  icon?: string;
  eqId?: number;
  goodsId?: number;
  goods?: LoadoutGoodsLite;
}

/** 背包一级分类：装备库 / 物品库 */
const BP_MAIN_CATS = [
  { key: "equip", label: "装备库" },
  { key: "goods", label: "物品库" },
] as const;
type BpMainCat = (typeof BP_MAIN_CATS)[number]["key"];

/** 装备库二级分类（按 equipment.category） */
const EQ_SUB_CATS = [
  { key: "all", label: "全部" },
  { key: "武器", label: "武器" },
  { key: "布甲", label: "布甲" },
  { key: "皮甲", label: "皮甲" },
  { key: "板甲", label: "板甲" },
  { key: "配件", label: "配件" },
  { key: "采集", label: "采集" },
] as const;

/** 物品库二级分类（按 goods_items.cat1） */
const GOODS_SUB_CATS = [
  { key: "all", label: "全部" },
  { key: "坐骑", label: "坐骑" },
  { key: "补给品", label: "补给品" },
  { key: "家园", label: "家园" },
  { key: "特产", label: "特产" },
  { key: "地图", label: "地图" },
  { key: "基础材料", label: "基础材料" },
  { key: "其他", label: "其他" },
] as const;
export const POLISH_LIMIT = 3;

export function LoadoutEditor({
  draft,
  equipment,
  goodsById,
  saving,
  retargetPick,
  retargetBusy,
  polishBusy,
  reviewBusy,
  onChange,
  onClose,
  onSave,
  onPolish,
  onReview,
  onReviewGuide,
  onSlotClick,
  onRetargetPick,
  onApplyRetarget,
  onBackpackChange,
}: LoadoutEditorProps) {
  const eqById = new Map(equipment.map((e) => [e.id, e]));
  const nameLen = draft.name.length;
  const descLen = draft.description.length;
  const [bpQuery, setBpQuery] = useState("");
  // 热销装备 Top10（供无搜索时的快速推荐）；失败时回退到首屏装备列表
  const [hotIds, setHotIds] = useState<number[]>([]);

  useEffect(() => {
    let alive = true;
    fetch("/api/equipment/hot", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!alive || !d?.data) return;
        const ids = (d.data as { equipmentId: number }[])
          .map((x) => x.equipmentId)
          .filter((id): id is number => typeof id === "number" && id > 0);
        if (ids.length > 0) setHotIds(ids);
      })
      .catch(() => {
        // 热销数据拉取失败时保留装备库原有排序推荐
      });
    return () => {
      alive = false;
    };
  }, []);

  // 背包筛选：一级分类（装备库/物品库）+ 二级分类
  const [bpMainCat, setBpMainCat] = useState<BpMainCat>("equip");
  const [bpSubCat, setBpSubCat] = useState<string>("all");
  const [bpGoods, setBpGoods] = useState<LoadoutGoodsLite[]>([]);
  const [bpGoodsIcons, setBpGoodsIcons] = useState<Map<number, string>>(new Map());

  useEffect(() => {
    let alive = true;
    fetch("/api/goods", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!alive || !Array.isArray(d?.data)) return;
        const goods = d.data as LoadoutGoodsLite[];
        setBpGoods(goods);
        // 预构建图标映射（候选列表渲染用）
        const iconMap = new Map<number, string>();
        for (const g of goods) {
          if (g.iconUrl) iconMap.set(g.id, g.iconUrl);
        }
        setBpGoodsIcons(iconMap);
      })
      .catch(() => {
        // 物品库候选拉取失败仅影响物品类快选，不影响装备候选
      });
    return () => {
      alive = false;
    };
  }, []);

  // 已带物品库条目的图标按需拉取（?ids= 精确含图标）
  const bagGoodsIds = useMemo(
    () => Array.from(new Set(draft.backpack.filter((it) => it.goodsId).map((it) => it.goodsId as number))),
    [draft.backpack],
  );
  useEffect(() => {
    const missing = bagGoodsIds.filter((gid) => !bpGoodsIcons.has(gid));
    if (missing.length === 0) return;
    // eslint-disable-next-line prefer-const -- alive 仅作竞态守卫，无需重新赋值
    let alive = true;
    fetch(`/api/goods?ids=${missing.join(",")}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!alive || !Array.isArray(d?.data)) return;
        setBpGoodsIcons((prev) => {
          const next = new Map(prev);
          for (const g of d.data as LoadoutGoodsLite[]) if (g.iconUrl) next.set(g.id, g.iconUrl);
          return next;
        });
      })
      .catch(() => {});
  }, [bagGoodsIds, bpGoodsIcons]);

  // 背包候选：按两级分类混合装备库 + 物品库；搜索词在当前筛选范围内二次过滤
  const backpackCandidates = useMemo<BpCandidate[]>(() => {
    const q = bpQuery.trim().toLowerCase();

    const eqList: BpCandidate[] = (() => {
      if (bpMainCat !== "equip") return [];
      let src = [...equipment].sort((a, b) => backpackSortWeight(a) - backpackSortWeight(b));
      // 二级分类过滤
      if (bpSubCat !== "all") {
        src = src.filter((e) => e.category === bpSubCat);
      }
      if (q) src = src.filter((e) => `${standardName(e.display_name)} ${e.display_name} ${e.name} ${e.alias ?? ""}`.toLowerCase().includes(q));
      return src
        .slice(0, 60)
        .map((e) => ({ key: `e${e.id}`, name: e.display_name, icon: e.image_url || undefined, eqId: e.id }));
    })();

    const goodsList: BpCandidate[] = (() => {
      if (bpMainCat !== "goods") return [];
      let src = bpGoods;
      // 二级分类过滤
      if (bpSubCat !== "all") {
        src = src.filter((g) => g.cat1 === bpSubCat);
      }
      if (q) src = src.filter((g) => `${g.raw} ${goodsLabel(g.raw)} ${g.name} ${g.cat2}`.toLowerCase().includes(q));
      return src
        .slice(0, 60)
        .map((g) => ({ key: `g${g.id}`, name: goodsLabel(g.raw || g.name), icon: bpGoodsIcons.get(g.id), goodsId: g.id, goods: g }));
    })();

    return [...eqList, ...goodsList];
  }, [equipment, bpGoods, bpGoodsIcons, bpQuery, bpMainCat, bpSubCat]);

  function updateBackpackItem(idx: number, patch: Partial<BackpackItem>) {
    const next = draft.backpack.map((it, i) => (i === idx ? { ...it, ...patch } : it));
    onBackpackChange(next);
  }
  function addBackpackItem(id: number) {
    if (!id || draft.backpack.length >= 60 || draft.backpack.some((it) => it.id === id)) return;
    onBackpackChange([...draft.backpack, { id, level: "T6.1" as EquipmentLevel, quantity: 1 }]);
  }
  /** 添加物品库条目：负 id 占位（-100000-goodsId，避开自定义 id 空间），名称取自物品库，单价默认 0 可改 */
  function addBackpackGoods(g: LoadoutGoodsLite) {
    if (draft.backpack.length >= 60 || draft.backpack.some((it) => it.goodsId === g.id)) return;
    onBackpackChange([
      ...draft.backpack,
      {
        id: -(100000 + g.id),
        goodsId: g.id,
        level: "" as EquipmentLevel,
        quantity: 1,
        price: 0,
        name: goodsLabel(g.raw || g.name).slice(0, 24),
      },
    ]);
  }
  function removeBackpackItem(idx: number) {
    onBackpackChange(draft.backpack.filter((_, i) => i !== idx));
  }
  function toggleTag(t: LoadoutTag) {
    const has = draft.tags.includes(t);
    if (!has && draft.tags.length >= LOADOUT_MAX_TAGS) return;
    onChange({ ...draft, tags: has ? draft.tags.filter((x) => x !== t) : [...draft.tags, t] });
  }

  return (
    <>
      {/* 遮罩 */}
      <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm" onClick={onClose} />
      {/* 弹窗 */}
      <div className="fixed inset-0 z-50 overflow-y-auto p-4">
        <div className="mx-auto w-full max-w-3xl">
          <div className="card overflow-hidden p-0">
      {/* 顶部标题条 */}
      <div className="flex items-center justify-between border-b border-line-soft bg-gradient-to-r from-amber-500/10 to-transparent px-4 py-3">
        <p className="flex items-center gap-1.5 text-[15px] font-semibold">
          <Sword className="h-4 w-4 text-amber-600" />
          {draft.id == null ? "新建配装方案" : "编辑配装方案"}
        </p>
        <button type="button" onClick={onClose} className="rounded-full p-1 text-ink-3 transition hover:bg-black/5 hover:text-ink">
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="space-y-3.5 p-4">
        {/* 名称 */}
        <div>
          <p className="field-label mb-1 flex items-center justify-between">
            <span>方案名称</span>
            <span className={`num font-normal ${nameLen >= 20 ? "text-red-500" : "text-ink-3"}`}>{nameLen}/20</span>
          </p>
          <input
            value={draft.name}
            onChange={(e) => onChange({ ...draft, name: e.target.value.slice(0, 35) })}
            className="input"
            placeholder="如：金洞主T配置"
            maxLength={35}
          />
        </div>

        {/* 用途标签（多选，最多 3 个） */}
        <div>
          <p className="field-label mb-1.5 flex items-center justify-between">
            <span>用途标签</span>
            <span className={`num font-normal ${draft.tags.length >= LOADOUT_MAX_TAGS ? "text-amber-600" : "text-ink-3"}`}>
              已选 {draft.tags.length}/{LOADOUT_MAX_TAGS}
            </span>
          </p>
          <div className="flex flex-wrap gap-1.5">
            {LOADOUT_TAGS.map((t) => {
              const active = draft.tags.includes(t);
              const disabled = !active && draft.tags.length >= LOADOUT_MAX_TAGS;
              return (
                <button
                  key={t}
                  type="button"
                  onClick={() => toggleTag(t)}
                  disabled={disabled}
                  className={`rounded-full border px-2.5 py-1 text-[12px] transition ${
                    active
                      ? "border-amber-600/60 bg-amber-500/15 font-medium text-amber-700"
                      : disabled
                        ? "border-line-soft text-ink-3 opacity-40"
                        : "border-line-soft text-ink-2 hover:border-amber-600/40 hover:text-ink"
                  }`}
                >
                  {t}
                </button>
              );
            })}
          </div>
        </div>

        {/* 简介 + AI 润色 */}
        <div>
          <p className="field-label mb-1 flex items-center justify-between">
            <span>配装思路简介</span>
            <span className={`num font-normal ${descLen >= 600 ? "text-red-500" : "text-ink-3"}`}>{descLen}/600</span>
          </p>
          <textarea
            value={draft.description}
            onChange={(e) => onChange({ ...draft, description: e.target.value.slice(0, 600) })}
            className="input min-h-[64px] resize-y"
            placeholder="简介这套配装的用途、打法思路（选填）"
            maxLength={600}
          />
          <div className="mt-1.5 flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={polishBusy || draft.polishUsed >= POLISH_LIMIT}
              onClick={onPolish}
              className="btn-ghost !py-1 !text-[12px] disabled:opacity-50"
              title={`AI 润色简介，每套方案限 ${POLISH_LIMIT} 次`}
            >
              {polishBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5 text-amber-600" />}
              AI 润色简介
            </button>
            <button
              type="button"
              disabled={reviewBusy}
              onClick={onReview}
              className="btn-ghost !py-1 !text-[12px] disabled:opacity-50"
              title="AI 审核内容是否合规（共享前必须审核通过）"
            >
              {reviewBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />}
              AI 审核
            </button>
            <span className="text-[11.5px] text-ink-3">
              {draft.id == null
                ? "先保存方案后可使用 AI 润色"
                : `润色剩余 ${Math.max(0, POLISH_LIMIT - draft.polishUsed)}/${POLISH_LIMIT}`}
            </span>
            {draft.reviewPassed === true && (
              <span className="flex items-center gap-1 rounded-full bg-emerald-600/10 px-2 py-0.5 text-[11px] text-emerald-700">
                <ShieldCheck className="h-3 w-3" /> 审核通过
              </span>
            )}
          </div>
        </div>

        {/* 管理员下架警示：修改内容且无违禁词后才可重新共享 */}
        {draft.adminUnshared ? (
          <p className="flex items-start gap-1.5 rounded-lg bg-warning/10 p-2.5 text-[12px] text-warning">
            <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>
              该方案已被管理员下架。请修改名称与简介（去除违禁内容）后再勾选「公开分享」，内容仍含违禁词时将无法重新共享。
            </span>
          </p>
        ) : null}

        <label className="flex w-fit cursor-pointer items-center gap-2 text-[13px]">
          <input
            type="checkbox"
            checked={draft.isPublic}
            onChange={(e) => {
              if (e.target.checked && !draft.reviewPassed) {
                // 未审核 → 弹窗引导
                onReviewGuide();
                return;
              }
              onChange({ ...draft, isPublic: e.target.checked });
            }}
            className="h-4 w-4 accent-amber-600"
          />
          公开分享到方案广场（不勾选则仅自己可见；共享前需 AI 审核通过）
        </label>

        {/* 装备配置区（整块区域） */}
        <div className="rounded-lg border border-amber-900/30 bg-gradient-to-b from-stone-900/[0.05] to-transparent p-3 sm:p-4">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <p className="mr-auto flex items-center gap-1.5 text-[12.5px] font-medium text-ink-2">
              <Sword className="h-4 w-4 text-amber-600" /> 装备配置区（点击格子修改装备）
            </p>
            <div className="flex items-center gap-1.5">
              <select
                value={retargetPick}
                onChange={(e) => onRetargetPick(e.target.value)}
                className="input !w-auto !py-1.5 !text-[12.5px]"
                title="把全部已选装备槽位一键套改为该档位"
              >
                <option value="">套改档位…</option>
                <optgroup label="P 级（自动匹配最低价档）">
                  {P_LEVEL_OPTIONS.map((p) => (
                    <option key={p} value={`P${p}`}>
                      P{p}（自动选最低价档）
                    </option>
                  ))}
                </optgroup>
                <optgroup label="具体档位">
                  {EQUIPMENT_LEVELS.map((lv) => (
                    <option key={lv} value={lv}>
                      {lv}
                    </option>
                  ))}
                </optgroup>
              </select>
              <button
                type="button"
                disabled={!retargetPick || retargetBusy}
                onClick={onApplyRetarget}
                className="inline-flex items-center gap-1.5 rounded-md border border-amber-600 bg-amber-500/15 px-3 py-[7px] text-[12.5px] font-medium text-amber-700 shadow-sm transition hover:bg-amber-500/25 disabled:border-line-soft disabled:bg-transparent disabled:text-ink-3 disabled:opacity-60"
              >
                {retargetBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                应用到全部
              </button>
            </div>
          </div>

          <EquipmentGrid slots={draft.slots} equipment={equipment} goodsById={goodsById} interactive onSlotClick={onSlotClick} size="lg" className="mx-auto w-full max-w-[620px]" />
          <p className="mt-2.5 text-[11.5px] leading-relaxed text-ink-3">
            背包、披风现已开放制造售卖；有装备图的格子会显示装备图片，无图显示名称。P 级套改（P5~P9）按当前材料价自动匹配每件装备的可售最低价档；P10 成本异常不参与自动匹配，需要请直接选 T6.4。
          </p>
        </div>

        {/* 背包携带区（背包风格） */}
        <div className="rounded-lg border border-amber-900/30 bg-[#14100c] p-3 sm:p-4 shadow-[inset_0_0_24px_rgba(0,0,0,0.5)]">
          <p className="mb-2.5 flex items-center gap-1.5 text-[12.5px] font-semibold text-amber-200/90">
            <Package className="h-4 w-4 text-amber-500" /> 背包携带区
            <span className="ml-1 font-normal text-stone-400">已携带 {draft.backpack.length}/60（装备 / 采集 / 消耗品 / 物品库物品均可放入，可加入打造申请）</span>
          </p>

          {draft.backpack.length > 0 ? (
            <div className="grid gap-1.5 sm:grid-cols-2">
              {draft.backpack.map((it, idx) => {
                const eq = eqById.get(it.id);
                const goodsIcon = it.goodsId ? bpGoodsIcons.get(it.goodsId) : undefined;
                const bagIcon = eq?.image_url || goodsIcon;
                const title = it.goodsId
                  ? it.name ?? `物品#${it.goodsId}`
                  : eq?.display_name ?? `物品#${it.id}`;
                return (
                  <div key={it.id} className="flex items-center gap-2 rounded-md border border-amber-900/40 bg-black/40 px-2 py-1.5">
                    {bagIcon ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={bagIcon} alt="" className="h-8 w-8 rounded border border-amber-900/40 object-cover" />
                    ) : (
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded border border-amber-900/40 bg-stone-900/80 text-[10px] text-stone-400">
                        物
                      </span>
                    )}
                    <span className="min-w-0 flex-1 text-[12.5px] text-stone-100">
                      {it.goodsId && <span className="mr-1 rounded bg-sky-500/15 px-1 py-0.5 text-[10px] text-sky-300">物品库</span>}
                      <span className="truncate">{title}</span>
                    </span>
                    {/* 等级选择 */}
                    <select
                      value={it.level}
                      onChange={(e) => updateBackpackItem(idx, { level: e.target.value as EquipmentLevel })}
                      className="input !w-auto !border-amber-900/40 !bg-black/40 !py-1 !text-[12px] !text-stone-200"
                      title="档位"
                    >
                      {it.goodsId ? (
                        <>
                          <option value="">无等级</option>
                          {EQUIPMENT_LEVELS.map((lv) => (
                            <option key={lv} value={lv}>
                              {lv}
                            </option>
                          ))}
                        </>
                      ) : (
                        EQUIPMENT_LEVELS.map((lv) => (
                          <option key={lv} value={lv}>
                            {lv}
                          </option>
                        ))
                      )}
                    </select>
                    {/* 物品库条目：单价（默认 0，非装备售价体系） */}
                    {it.goodsId && (
                      <span className="flex items-center gap-0.5 text-[11.5px] text-amber-300/90">
                        <Coins className="h-3 w-3" />
                        <input
                          type="number"
                          min={0}
                          value={it.price ?? 0}
                          onChange={(e) => updateBackpackItem(idx, { price: Math.max(0, Number(e.target.value) || 0) })}
                          className="input !w-16 !border-amber-900/40 !bg-black/40 !px-1.5 !py-1 !text-[12px] !text-stone-200"
                          title="单价"
                        />
                      </span>
                    )}
                    <input
                      type="number"
                      min={1}
                      max={999}
                      value={it.quantity}
                      onChange={(e) => updateBackpackItem(idx, { quantity: Math.max(1, Math.min(999, Number(e.target.value) || 1)) })}
                      className="input !w-16 !border-amber-900/40 !bg-black/40 !py-1 !text-[12px] !text-stone-200"
                      title="数量"
                    />
                    <button type="button" onClick={() => removeBackpackItem(idx)} className="text-stone-500 transition hover:text-red-400">
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="rounded-md border border-dashed border-amber-900/40 px-3 py-2 text-[12px] text-stone-400">背包还是空的，用下方分类快选或搜索添加要携带的装备与消耗品。</p>
          )}

          {/* 添加：搜索 + 候选项 */}
          <div className="mt-2.5 rounded-md border border-amber-900/40 bg-black/30 p-2.5">
            <div className="flex items-center gap-1.5">
              <div className="relative min-w-0 flex-1">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-stone-500" />
                <input
                  value={bpQuery}
                  onChange={(e) => setBpQuery(e.target.value)}
                  className="input !border-amber-900/40 !bg-black/40 !py-1.5 !pl-8 !text-[12.5px] !text-stone-200"
                  placeholder="搜索装备 / 采集工具 / 物品库物品"
                />
              </div>
            </div>

            {/* 一级分类：装备库 / 物品库 */}
            <div className="mt-2 flex flex-wrap gap-1">
              {BP_MAIN_CATS.map((c) => {
                const active = bpMainCat === c.key;
                return (
                  <button
                    key={c.key}
                    type="button"
                    onClick={() => {
                      setBpMainCat(c.key);
                      setBpSubCat("all"); // 切换一级分类时重置二级
                    }}
                    className={`rounded-full border px-2.5 py-0.5 text-[11px] transition ${
                      active
                        ? "border-amber-500/70 bg-amber-500/15 text-amber-200"
                        : "border-amber-900/40 text-stone-400 hover:border-amber-500/50 hover:text-amber-200"
                    }`}
                  >
                    {c.label}
                  </button>
                );
              })}
            </div>

            {/* 二级分类：按一级分类动态切换 */}
            <div className="mt-1.5 flex flex-wrap gap-1">
              {(bpMainCat === "equip" ? EQ_SUB_CATS : GOODS_SUB_CATS).map((c) => {
                const active = bpSubCat === c.key;
                return (
                  <button
                    key={c.key}
                    type="button"
                    onClick={() => setBpSubCat(c.key)}
                    className={`rounded border px-2 py-0.5 text-[10.5px] transition ${
                      active
                        ? "border-amber-500/60 bg-amber-500/10 text-amber-200"
                        : "border-amber-900/30 text-stone-500 hover:border-amber-500/40 hover:text-stone-300"
                    }`}
                  >
                    {c.label}
                  </button>
                );
              })}
            </div>

            <div className="mt-2 grid max-h-[188px] grid-cols-2 gap-1.5 overflow-y-auto sm:grid-cols-3">
              {backpackCandidates.length > 0 ? (
                backpackCandidates.map((c) => {
                  const used = c.eqId
                    ? draft.backpack.some((it) => it.id === c.eqId)
                    : draft.backpack.some((it) => it.goodsId === c.goodsId);
                  return (
                    <button
                      key={c.key}
                      type="button"
                      disabled={used}
                      onClick={() => {
                        if (c.eqId) addBackpackItem(c.eqId);
                        else if (c.goods) addBackpackGoods(c.goods);
                      }}
                      className={`flex min-w-0 items-center gap-1.5 rounded border px-1.5 py-1 text-left text-[11.5px] transition ${
                        used
                          ? "border-amber-900/30 text-stone-600"
                          : "border-amber-900/40 text-stone-300 hover:border-amber-500/60 hover:bg-amber-500/10 hover:text-amber-200"
                      }`}
                      title={used ? "已在背包中" : `加入背包：${c.name}`}
                    >
                      {c.icon ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={c.icon} alt="" loading="lazy" decoding="async" className="h-6 w-6 shrink-0 rounded border border-amber-900/40 object-cover" />
                      ) : (
                        <span className="grid h-6 w-6 shrink-0 place-items-center rounded border border-amber-900/40 bg-stone-900/80 text-[9px] text-stone-500">
                          物
                        </span>
                      )}
                      <span className="min-w-0 truncate">{c.name}</span>
                    </button>
                  );
                })
              ) : (
                <p className="col-span-full px-1 py-0.5 text-[11.5px] text-stone-500">该分类下没有匹配的物品，换个分类或关键词试试。</p>
              )}
            </div>
            {!bpQuery.trim() && (
              <p className="mt-1.5 text-[10.5px] text-stone-500">点候选项直接加入背包（装备默认 T6.1）；切分类一键切换候选，输入关键词在当前分类内搜索。</p>
            )}
          </div>
        </div>

        <div className="flex gap-2 pt-1">
          <button type="button" disabled={saving} onClick={onSave} className="btn-primary flex-1 disabled:opacity-60">
            {saving ? "保存中…" : draft.isPublic ? "保存并共享" : "保存方案"}
          </button>
          <button type="button" onClick={onClose} className="btn-ghost">
            取消
          </button>
        </div>
      </div>
          </div>
        </div>
      </div>
    </>
  );
}
