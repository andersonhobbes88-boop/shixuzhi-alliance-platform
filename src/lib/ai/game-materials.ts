// 游戏内原材料名称映射表（来自游戏截图）：
// 每个大档（T2~T8，对应游戏角标罗马数字 II~VIII）有独立的基础名；
// 小档按附魔前缀规则：稀有=x.1、罕见=x.2、史诗=x.3、传说=x.4（普通=x.0 无前缀）。
// 例：铁 T4 = 锡矿 → T4.0「锡矿」、T4.1「稀有锡矿」、T4.2「罕见锡矿」、T4.3「史诗锡矿」、T4.4「传说锡矿」。

export const ENCHANT_MINOR: Array<{ prefix: string; minor: number }> = [
  { prefix: "稀有", minor: 1 },
  { prefix: "罕见", minor: 2 },
  { prefix: "史诗", minor: 3 },
  { prefix: "传说", minor: 4 },
];

/** 5 种原材料 × 大档 2~8 的游戏内基础名 */
export const RAW_GAME_NAMES: Record<string, Record<number, string>> = {
  铁: { 2: "铁矿", 3: "铜矿", 4: "锡矿", 5: "铝矿", 6: "锰矿", 7: "铂矿", 8: "琉璃矿" },
  石: { 2: "黑曜石原石", 3: "蛋白石原石", 4: "绿松石原石", 5: "海蓝石原石", 6: "紫金石原石", 7: "玛瑙石原石", 8: "琉璃石原石" },
  木: { 2: "桉木", 3: "枫木", 4: "槐木", 5: "榉木", 6: "柳木", 7: "桦木", 8: "松木" },
  棉: { 2: "葛麻", 3: "青麻", 4: "亚麻", 5: "木棉", 6: "长绒棉", 7: "细绒棉", 8: "奇异棉" },
  皮: { 2: "粗皮", 3: "硬皮", 4: "细皮", 5: "软皮", 6: "重皮", 7: "韧皮", 8: "绒皮" },
};

/** 5 种半成品 × 大档 2~8 的游戏内基础名（来自游戏截图） */
export const SEMI_GAME_NAMES: Record<string, Record<number, string>> = {
  铁: { 2: "铁锭", 3: "铜锭", 4: "锡锭", 5: "铝锭", 6: "锰锭", 7: "铂锭", 8: "琉璃锭" },
  石: { 2: "黑曜石晶石", 3: "蛋白石晶石", 4: "绿松石晶石", 5: "海蓝石晶石", 6: "紫金石晶石", 7: "玛瑙石晶石", 8: "琉璃石晶石" },
  木: { 2: "桉木板", 3: "枫木板", 4: "槐木板", 5: "榉木板", 6: "柳木板", 7: "桦木板", 8: "松木板" },
  棉: { 2: "粗布", 3: "麻布", 4: "亚麻布", 5: "木棉布", 6: "长绒棉布", 7: "细绒棉布", 8: "奇异棉布" },
  皮: { 2: "粗皮革", 3: "硬皮革", 4: "细皮革", 5: "软皮革", 6: "重皮革", 7: "韧皮革", 8: "绒皮革" },
};

export const RAW_GAME_MATERIALS = Object.keys(RAW_GAME_NAMES);

/** 拆附魔前缀：「稀有锡矿」→ { prefix: "稀有", base: "锡矿", minor: 1 }；「锡矿」→ { prefix: "", base: "锡矿", minor: 0 } */
export function splitGameEnchant(name: string): { prefix: string; base: string; minor: number } {
  const s = (name || "").trim();
  for (const { prefix, minor } of ENCHANT_MINOR) {
    if (s.startsWith(prefix) && s.length > prefix.length) {
      return { prefix, base: s.slice(prefix.length), minor };
    }
  }
  return { prefix: "", base: s, minor: 0 };
}

export interface GameMaterialRef {
  material: string;
  tier: string;
  kind: "raw" | "semi";
}

/** 兼容别名（仅原材料） */
export type RawGameMaterialRef = GameMaterialRef & { kind: "raw" };

function resolveFromTable(name: string, table: Record<string, Record<number, string>>, kind: "raw" | "semi"): GameMaterialRef | null {
  const s = (name || "").trim();
  if (!s) return null;
  const { prefix, base, minor } = splitGameEnchant(s);
  if (!base) return null;
  const hits: GameMaterialRef[] = [];
  for (const [material, groups] of Object.entries(table)) {
    for (const [groupStr, baseName] of Object.entries(groups)) {
      if (baseName !== base) continue;
      hits.push({ material, tier: `T${groupStr}.${minor}`, kind });
    }
  }
  return hits.length === 1 ? hits[0] : null;
}

/**
 * 游戏内原材料名 → 归位（材料 + 精确档位）。
 * 「稀有锡矿」→ { material: "铁", tier: "T4.1", kind: "raw" }
 * 「槐木」→ 木 T4.0（T3 为枫木、T4 为槐木，无重名歧义）。
 * 歧义（同名跨大档，当前表中已无）返回 null，交由模型/人工兜底。
 */
export function resolveRawGameMaterial(name: string): RawGameMaterialRef | null {
  return resolveFromTable(name, RAW_GAME_NAMES, "raw") as RawGameMaterialRef | null;
}

/**
 * 游戏内半成品名 → 归位：「稀有锡锭」→ { material: "铁", tier: "T4.1", kind: "semi" }。
 * 歧义返回 null（半成品表内目前无同名跨档）。
 */
export function resolveSemiGameMaterial(name: string): GameMaterialRef | null {
  return resolveFromTable(name, SEMI_GAME_NAMES, "semi");
}

/**
 * 游戏内材料名 → 归位（原材料表优先，未命中再查半成品表）。
 * 「稀有锡矿」→ raw 铁 T4.1；「稀有锡锭」→ semi 铁 T4.1；非游戏材料名（如铁锭不在表内）返回 null。
 */
export function resolveGameMaterial(name: string): GameMaterialRef | null {
  return resolveRawGameMaterial(name) ?? resolveSemiGameMaterial(name);
}

function gameNameFromTable(material: string, tier: string, table: Record<string, Record<number, string>>): string {
  const groups = table[material];
  if (!groups) return "";
  const m = /^T(\d)(?:\.(\d))?$/.exec(tier || "");
  if (!m) return "";
  const base = groups[Number(m[1])];
  if (!base) return "";
  const minor = Number(m[2] || "0");
  const ench = ENCHANT_MINOR.find((e) => e.minor === minor);
  return ench ? ench.prefix + base : base;
}

/** 材料 + 档位 → 游戏内原材料名：「铁」+「T4.1」→「稀有锡矿」；未知返回空串 */
export function rawGameName(material: string, tier: string): string {
  return gameNameFromTable(material, tier, RAW_GAME_NAMES);
}

/** 材料 + 档位 → 游戏内半成品名：「铁」+「T4.1」→「稀有锡锭」；未知返回空串 */
export function semiGameName(material: string, tier: string): string {
  return gameNameFromTable(material, tier, SEMI_GAME_NAMES);
}

/** 材料 + 档位 + 库别 → 游戏内名称；未知返回空串 */
export function gameName(material: string, tier: string, kind: "raw" | "semi"): string {
  return kind === "semi" ? semiGameName(material, tier) : rawGameName(material, tier);
}

function tableGuide(title: string, table: Record<string, Record<number, string>>): string[] {
  return Object.entries(table).map(([material, groups]) => {
    const detail = Object.entries(groups)
      .map(([g, n]) => `T${g}=${n}`)
      .join("、");
    return `- ${material}：${detail}`;
  }).map((line, i) => (i === 0 ? `${title}\n${line}` : line));
}

/** 注入 AI prompt 的游戏材料名称对照（原材料 + 半成品两节；仅列大档基础名 + 前缀规则，避免 prompt 过长） */
export function gameNameGuide(): string {
  const head =
    "游戏内材料名称对照（角标罗马数字 II~VIII 对应大档 T2~T8；小档前缀：稀有=x.1、罕见=x.2、史诗=x.3、传说=x.4，普通=x.0 无前缀）：";
  const rawLines = tableGuide("【原材料（矿/原石/木/麻棉/皮形态）】", RAW_GAME_NAMES);
  const semiLines = tableGuide("【半成品（锭/晶石/木板/布/皮革形态）】", SEMI_GAME_NAMES);
  return [head, ...rawLines, ...semiLines].join("\n");
}

/** 兼容别名：仅原材料部分 */
export function rawGameNameGuide(): string {
  const head =
    "游戏内原材料名称对照（角标罗马数字 II~VIII 对应大档 T2~T8；小档前缀：稀有=x.1、罕见=x.2、史诗=x.3、传说=x.4，普通=x.0 无前缀）：";
  const lines = RAW_GAME_MATERIALS.map((material) => {
    const groups = RAW_GAME_NAMES[material];
    const detail = Object.entries(groups)
      .map(([g, n]) => `T${g}=${n}`)
      .join("、");
    return `- ${material}：${detail}`;
  });
  return [head, ...lines].join("\n");
}
