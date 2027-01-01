// 品货（物品库）名称解析：与 scripts/goods-pipeline.mjs 的 parseName/fixOcr 口径一致，两处改动需同步。
// 规则：「[异色-][稀有|罕见|史诗]N级名称」→ { variant, quality, level, name }

const OCR_FIX: [RegExp, string][] = [
  [/級/g, "级"], // 「8級巨齿野猪」等繁体「級」误字
  [/巨鳌虾/g, "巨螯虾"], // 螯钳之「螯」，LLM 误作独占鳌头之「鳌」
];

export function fixOcr(raw: string): string {
  let s = String(raw ?? "").trim();
  for (const [re, rep] of OCR_FIX) s = s.replace(re, rep);
  return s;
}

export interface ParsedGoodsName {
  variant: string;
  quality: string;
  level: number | null;
  name: string;
  raw: string;
}

// "异色-4级冰原熊" -> { variant: "异色", quality: "", level: 4, name: "冰原熊" }
// "稀有6级遗迹地图" -> { variant: "", quality: "稀有", level: 6, name: "遗迹地图" }
// "3级胡萝卜" -> { variant: "", quality: "", level: 3, name: "胡萝卜" }
// "古朴的箱子" -> { variant: "", quality: "", level: null, name: "古朴的箱子" }
export function parseName(raw: string): ParsedGoodsName {
  let s = fixOcr(raw).replace(/\s+/g, "");
  let variant = "";
  const vm = s.match(/^异色-(.+)$/);
  if (vm) {
    variant = "异色";
    s = vm[1];
  }
  let quality = "";
  const qm = s.match(/^(稀有|罕见|史诗|普通)(.+)$/);
  if (qm) {
    quality = qm[1];
    s = qm[2];
  }
  const lm = s.match(/^(\d{1,2})级(.+)$/);
  if (lm) return { level: Number(lm[1]), variant, quality, name: lm[2], raw: fixOcr(raw) };
  // 「普通N级」中「普通」常省略——品质词后无「N级」时把品质词归还名称
  if (quality && !/^(\d{1,2})级/.test(s)) {
    return { level: null, variant, quality: "", name: quality + s, raw: fixOcr(raw) };
  }
  return { level: null, variant, quality, name: s, raw: fixOcr(raw) };
}
