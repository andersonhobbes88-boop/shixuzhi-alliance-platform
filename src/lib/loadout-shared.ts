/** 配装方案共享常量（client-safe，前后端共用）：槽位、标签枚举、槽位与装备库品类映射。 */

/** 用途标签（可多选，单方案最多 LOADOUT_MAX_TAGS 个；chips 展示） */
export const LOADOUT_TAGS = [
  "萌新推荐",
  "高性价比",
  "开荒速成",
  "团本攻坚",
  "竞技对抗",
  "职业定位",
  "主T装",
  "副T装",
  "驱散位",
  "拦截位",
  "留人位",
  "收割位",
  "自然奶",
  "神圣奶",
  "DPS位",
  "抓鸡装",
  "刷洞装",
  "采集套",
  "偷豆子",
  "金洞装",
  "其他",
] as const;

export type LoadoutTag = (typeof LOADOUT_TAGS)[number];

/** 单方案最多可选用途标签数 */
export const LOADOUT_MAX_TAGS = 3;

/** 归一化标签数组：过滤非法值、去重、截断到上限；为空时回退 fallback */
export function normalizeLoadoutTags(input: unknown, fallback?: string): string[] {
  const raw = Array.isArray(input) ? input : [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    const t = String(item ?? "").trim();
    if (!t || seen.has(t)) continue;
    if (!(LOADOUT_TAGS as readonly string[]).includes(t)) continue;
    seen.add(t);
    out.push(t);
    if (out.length >= LOADOUT_MAX_TAGS) break;
  }
  if (out.length === 0) {
    const fb = String(fallback ?? "").trim();
    return (LOADOUT_TAGS as readonly string[]).includes(fb) ? [fb] : ["其他"];
  }
  return out;
}

/** 槽位顺序即编辑器/展示网格布局（3 列，复刻游戏装备栏排布） */
export const LOADOUT_SLOTS = [
  { key: "bag", label: "背包" },
  { key: "head", label: "头" },
  { key: "cape", label: "披风" },
  { key: "weapon", label: "武器" },
  { key: "armor", label: "甲" },
  { key: "offhand", label: "副手" },
  { key: "potion", label: "药水" },
  { key: "shoes", label: "鞋" },
  { key: "food", label: "食物" },
  { key: "oil", label: "充能药油" },
  { key: "mount", label: "坐骑" },
] as const;

export type LoadoutSlotKey = (typeof LOADOUT_SLOTS)[number]["key"];

/** 槽位 key 列表（供 zod z.enum 等运行时校验使用） */
export const LOADOUT_SLOT_KEYS: LoadoutSlotKey[] = LOADOUT_SLOTS.map((s) => s.key);

export interface LoadoutSlotRef {
  /** equipment.id；选自物品库或手填占位的槽位为空 */
  id: number | null;
  /** 加入打造申请使用的档位（仅装备类槽位有效） */
  level: string;
  /** 槽位内物品名（无装备库数据时允许手填，仅展示用，如「史诗背包」） */
  label?: string;
  /** 选自物品库（goods_items）的条目 id：坐骑/食物/药水/充能药油等非装备槽位 */
  goodsId?: number;
}

export type LoadoutSlots = Partial<Record<LoadoutSlotKey, LoadoutSlotRef | null>>;

/** 背包携带物品（多选，每件带档位与数量，可加入打造申请；装备槽 bag 只表示穿戴的背包本体） */
export interface BackpackItem {
  id: number;
  level: string;
  quantity: number;
  /** 自定义物品：非装备库条目（物品库暂未收录），默认金额 0，可带等级也可无等级 */
  custom?: boolean;
  /** 自定义物品名称（custom=true 时必填） */
  name?: string;
  /** 自定义物品单价（默认 0） */
  price?: number;
  /** 选自物品库的条目 id（负 id 占位行的真实身份） */
  goodsId?: number;
}

/**
 * 背包携带区候选：现已开放装备库全部品类（各类装备、采集工具、消耗品均可放入背包携带）。
 * 保留函数签名便于后续按品类收口；消耗品排前（见 backpackSortWeight）。
 */
export const BACKPACK_CATEGORIES = ["药水", "食物", "充能药油", "药油", "消耗品", "坐骑", "材料", "其他"];

export function isBackpackItem(): boolean {
  return true;
}

/** 背包候选排序权重：消耗品/杂项（0）优先，装备与采集工具（1）随后 */
export function backpackSortWeight(eq: { category: string; part: string }): number {
  const cat = (eq.category || "").trim();
  return BACKPACK_CATEGORIES.some((c) => cat.includes(c)) ? 0 : 1;
}

/**
 * 槽位 → 装备库目录过滤。装备库暂未维护的品类（背包/披风/坐骑/食物/药水/充能药油）
 * 也定义了匹配规则，后续运营在装备库补录对应品类后即可自动同步显示。
 * 兼容配件类数据的实际口径（category/part 均为「配件」）：背包/披风按名称兜底匹配。
 */
export function slotMatchesEquipment(slot: LoadoutSlotKey, eq: { category: string; part: string; name?: string | null }): boolean {
  const cat = eq.category || "";
  const part = eq.part || "";
  const nm = eq.name || "";
  switch (slot) {
    case "weapon":
      return cat === "武器" && part !== "副手";
    case "offhand":
      return cat === "武器" && part === "副手";
    case "head":
      return part.includes("帽子");
    case "armor":
      return part.includes("防具") || part.includes("衣服");
    case "shoes":
      return part.includes("鞋子");
    case "bag":
      return cat.includes("背包") || part.includes("背包") || nm.includes("背包");
    case "cape":
      return cat.includes("披风") || part.includes("披风") || nm.includes("披风");
    case "mount":
      return cat.includes("坐骑") || part.includes("坐骑");
    case "food":
      return cat.includes("食物") || part.includes("食物");
    case "potion":
      return cat.includes("药水") || part.includes("药水");
    case "oil":
      return cat.includes("药油") || part.includes("充能") || cat.includes("油") || part.includes("药油");
    default:
      return false;
  }
}

/** 走物品库（goods_items）作为候选来源的槽位：坐骑/食物/药水/充能药油（装备库不售卖这类消耗品） */
export const GOODS_SLOT_KEYS: LoadoutSlotKey[] = ["mount", "food", "potion", "oil"];

export function isGoodsSlotKey(slot: LoadoutSlotKey): boolean {
  return (GOODS_SLOT_KEYS as string[]).includes(slot);
}

/** 物品库条目的轻量形态（配装槽位候选与渲染用，前后端共用） */
export interface LoadoutGoodsLite {
  id: number;
  cat1: string;
  cat2: string;
  /** 完整名称（如「异色-8级巨齿野猪」） */
  raw: string;
  /** 纯名称（如「巨齿野猪」） */
  name: string;
  level: number | null;
  quality: string;
  /** 图标 data URI（170×170 JPEG） */
  iconUrl: string;
}

/** 槽位 → 物品库分类过滤：坐骑→坐骑，食物/药水/充能药油→补给品对应二级分类 */
export function slotMatchesGoods(slot: LoadoutSlotKey, goods: { cat1: string; cat2: string }): boolean {
  switch (slot) {
    case "mount":
      return goods.cat1 === "坐骑";
    case "food":
      return goods.cat1 === "补给品" && goods.cat2 === "食物";
    case "potion":
      return goods.cat1 === "补给品" && goods.cat2 === "药水";
    case "oil":
      return goods.cat1 === "补给品" && goods.cat2 === "功能OC";
    default:
      return false;
  }
}

/** 可直接加入打造申请的槽位（背包、披风现已制造售卖，一并可购） */
export function isPurchasableSlot(slot: LoadoutSlotKey): boolean {
  return slot === "weapon" || slot === "head" || slot === "armor" || slot === "shoes" || slot === "offhand" || slot === "bag" || slot === "cape";
}
