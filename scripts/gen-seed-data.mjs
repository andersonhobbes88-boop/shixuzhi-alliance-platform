// 从已解析的 Excel 数据生成种子 JSON（scripts/seed-data.json）
// 数据源：/tmp/xa/raw（解压后的 xlsx）
import { writeFileSync } from "node:fs";
import { execSync } from "node:child_process";

const catalog = JSON.parse(execSync("cat /tmp/xa/catalog.json").toString());
const artifacts = JSON.parse(execSync("cat /tmp/xa/artifacts.json").toString());

// 主表类型分组 -> 前台展示用的大类
const CATEGORY_MAP = [
  { match: /^板甲$/, category: "板甲" },
  { match: /^皮甲$/, category: "皮甲" },
  { match: /^(布甲|晶布甲)$/, category: "布甲" },
  { match: /^(披风|背包)$/, category: "配件" },
  { match: /^工具$/, category: "采集" },
];
const WEAPON_CATEGORIES = new Set([
  "各种剑", "各种斧子", "机械锤杖", "骨朵锤杖", "玄铁金钉杖", "格里斯锤杖",
  "斗金棍", "尖白棍", "重骸双手锤", "机凋单手锤", "圆盾/永夜副手", "圣灵盾副手",
  "弓", "单手弩", "双手弩", "单手匕", "飞爪", "追猎之刃", "隐匿刀锋",
  "单手矛", "双手矛", "游侠副手", "双手火法", "单手火法", "单手奥法", "双手奥法",
  "仁心法杖", "天使审判", "神圣禅杖", "恩赐法杖", "萤火法杖", "藤蔓法杖",
  "生命颂歌", "荒原法杖", "伏魔铃", "法老之言",
]);

function toCategory(type) {
  for (const m of CATEGORY_MAP) if (m.match.test(type)) return m.category;
  if (WEAPON_CATEGORIES.has(type)) return "武器";
  return "其他";
}

function normMaterial(m) {
  if (!m || m === "-" || m === "0") return null;
  return m;
}

// 防具部位后缀：板甲用 甲/鞋/头，皮甲/布甲用 衣/鞋/帽
const ARMOR_SUFFIX = {
  板甲: { "板甲防具": "甲", "板甲鞋子": "鞋", "板甲帽子": "头" },
  皮甲: { "皮甲衣服": "衣", "皮甲鞋子": "鞋", "皮甲帽子": "帽" },
  布甲: { "布甲衣服": "衣", "布甲鞋子": "鞋", "布甲帽子": "帽" },
};

function buildDisplayName(category, part, name) {
  const suffix = ARMOR_SUFFIX[category]?.[part];
  return suffix ? `${name}${suffix}` : name;
}

const equipment = catalog.map((it, idx) => {
  const category = toCategory(it.type);
  return {
    category,
    part: it.part,
    name: it.name,
    display_name: buildDisplayName(category, it.part, it.name),
    alias: it.alias || "",
    material1: normMaterial(it.m1),
    amount1: it.l1,
    material2: normMaterial(it.m2),
    amount2: it.l2,
    artifact_key: it.artifactKey || "",
    sort_order: idx,
  };
});

// 原材料市价（Excel 参数配置块1，绿城单价），27 档与装备等级一一对应。
// null 表示原表该档未维护市价（半成品递推结果按 0 计）。
const TIERS = [
  "T2.0", "T3.0",
  "T4.0", "T4.1", "T4.2", "T4.3", "T4.4",
  "T5.0", "T5.1", "T5.2", "T5.3", "T5.4",
  "T6.0", "T6.1", "T6.2", "T6.3", "T6.4",
  "T7.0", "T7.1", "T7.2", "T7.3", "T7.4",
  "T8.0", "T8.1", "T8.2", "T8.3", "T8.4",
];
const RAW_PRICES = {
  // 木
  木: [209, 198, 345, 269, 685, 4284, null, 1174, 300, 692, 2880, null, 1400, 2900, 3800, 13000, null, 5000, 4748, 6081, 48000, null, null, null, null, null, null],
  // 铁
  铁: [153, 207, 540, 620, 1300, 5699, null, 670, 600, 1600, 3552, null, 1400, 3000, 3452, 11386, null, 8000, 3430, 6366, 57179, null, null, null, null, null, null],
  // 石
  石: [277, 508, 792, 561, 1184, 4741, null, 729, 947, 1021, 4178, null, 1038, 1850, 3850, 12313, null, 4857, 3000, 6000, 42907, null, null, null, null, null, null],
  // 棉
  棉: [192, 340, 338, 414, 1611, 7286, null, 318, 991, 1636, 3465, null, 842, 1000, 4801, 13509, null, 1990, 1000, 8904, 51001, null, null, null, null, null, null],
  // 皮
  皮: [249, 565, 474, 398, 852, 4667, null, 501, 386, 687, 3084, null, 708, 1950, 3351, 10736, null, 4962, 3000, 6300, 45000, null, null, null, null, null, null],
};
const materialPrices = [];
for (const [material, prices] of Object.entries(RAW_PRICES)) {
  prices.forEach((p, i) => {
    materialPrices.push({ material, tier: TIERS[i], price: p ?? 0 });
  });
}

// 神器价格（原表仅含 T4/T5/T6；T7/T8 初始为 0，由后台维护）
const artifactPrices = artifacts.map((a) => ({
  artifact_key: a.key,
  series: a.series,
  price_t4: a.t4 ?? 0,
  price_t5: a.t5 ?? 0,
  price_t6: a.t6 ?? 0,
  price_t7: 0,
  price_t8: 0,
}));

// 利润率设置（与 Excel 公式一致：1.30 / 1.55 / 1.65）
const settings = [
  { key: "guild_markup", value: 0.3, description: "工会价格利润率（默认 30%，出售价=成本×(1+利润率)）" },
  { key: "reseller_markup", value: 0.55, description: "内部收售官对外报价利润率（默认 55%）" },
  { key: "market_markup", value: 0.65, description: "集市推荐上架价利润率（默认 65%，已含交易/创建费考量）" },
];

const seed = { equipment, materialPrices, artifactPrices, settings };
writeFileSync(new URL("./seed-data.json", import.meta.url), JSON.stringify(seed, null, 1));
console.log("equipment:", equipment.length);
console.log("materialPrices:", materialPrices.length);
console.log("artifactPrices:", artifactPrices.length);
const cats = {};
for (const e of equipment) cats[e.category] = (cats[e.category] ?? 0) + 1;
console.log("categories:", JSON.stringify(cats));
console.log("display samples:", equipment.slice(0, 3).map((e) => e.display_name));
