// 装备/物品图标自动裁切 + WPS DISPIMG 嵌入管线 v4
// 算法说明见 scripts/ICON_PIPELINE_REPORT.md
// 用法:
//   node scripts/icon-pipeline.mjs <图片...> --xlsx <源xlsx> --out <输出xlsx> [--dry-run] [--report <json路径>]
// 检测: 金属框条扫描 → 框内配对 → 等距网格补缺 → 方框先验（不依赖绿底，抗破框遮挡）
import fs from "fs";
import path from "path";
import crypto from "crypto";
import { execSync } from "child_process";
import sharp from "sharp";
import { LLMClient, Config } from "coze-coding-dev-sdk";

// CLI 参数仅在直接运行本脚本时解析（作为模块 import 时不退出）
const isMain = process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href;
const args = process.argv.slice(2);
const imgPaths = [];
let srcXlsx = "";
let outXlsx = "";
let dryRun = false;
let forceOverwrite = false;
let reportPath = "";
let namesCachePath = "";
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--xlsx") srcXlsx = args[++i];
  else if (args[i] === "--out") outXlsx = args[++i];
  else if (args[i] === "--dry-run") dryRun = true;
  else if (args[i] === "--force") forceOverwrite = true;
  else if (args[i] === "--report") reportPath = args[++i];
  else if (args[i] === "--names-cache") namesCachePath = args[++i];
  else imgPaths.push(args[i]);
}
if (isMain && (!imgPaths.length || !srcXlsx)) {
  console.error("用法: node scripts/icon-pipeline.mjs <图片...> --xlsx <源xlsx> [--out <输出>] [--dry-run] [--report <json>]");
  process.exit(1);
}
srcXlsx = srcXlsx ? path.resolve(srcXlsx) : "";
if (!outXlsx && srcXlsx) outXlsx = srcXlsx.replace(/\.xlsx$/, "-图标填充.xlsx");
if (outXlsx) outXlsx = path.resolve(outXlsx);

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// ---------- 1. 图标框检测：金属框条配对 + 等距网格补缺 ----------
export async function detectIconBoxes(imgPath) {
  const { data, info } = await sharp(imgPath).raw().toBuffer({ resolveWithObject: true });
  const W = info.width, H = info.height, ch = info.channels;
  // v5：高置信绿带锚定等距网格 + 碎带校准 + 金属条证据外推
  const isGreen = (i) => { const r = data[i], g = data[i + 1], b = data[i + 2]; return g > 35 && g > r + 15 && g > b + 15; };
  const lumAt = (x, y) => { const i = (y * W + x) * ch; return 0.3 * data[i] + 0.6 * data[i + 1] + 0.1 * data[i + 2]; };
  const rowCnt = new Array(H).fill(0);
  const rowX = new Array(H);
  for (let y = 0; y < H; y++) {
    let x0 = -1, x1 = -1, c = 0;
    const base = y * W * ch;
    for (let x = 0; x < W; x++) if (isGreen(base + x * ch)) { c++; if (x0 < 0) x0 = x; x1 = x; }
    rowCnt[y] = c; rowX[y] = [x0, x1];
  }
  // 绿带聚段（断带 90 只容忍装备主体劈开，不做跨条目合并）
  const bands = [];
  let s = -1, last = -1;
  for (let y = 0; y < H; y++) {
    if (rowCnt[y] > 40) { if (s < 0) s = y; last = y; }
    else if (s >= 0 && y - last > 90) { bands.push([s, last]); s = -1; }
  }
  if (s >= 0) bands.push([s, last]);
  const all = bands.map(([a, b]) => ({ y0: a, y1: b, h: b - a, cy: (a + b) / 2 }));
  // 高置信带 = 标准条目绿底（完整或轻微遮挡）
  const strong = all.filter((b) => b.h >= 100);
  if (strong.length < 3) throw new Error(imgPath + `: 高置信绿带仅 ${strong.length} 条，无法锚定网格`);
  const cysStrong = strong.map((b) => b.cy);
  const diffs = [];
  for (let i = 1; i < cysStrong.length; i++) { const d = cysStrong[i] - cysStrong[i - 1]; if (d > 40) diffs.push(d); }
  diffs.sort((a, b) => a - b);
  const med = diffs[Math.floor(diffs.length / 2)];
  // 框尺寸：高置信带 x 宽中位（同列图标对齐），方框
  const widths = strong.map((b) => { const rx = rowX[Math.round(b.cy)]; return rx ? rx[1] - rx[0] + 1 : 0; }).filter((w) => w > 40).sort((a, b) => a - b);
  const boxW = widths.length ? widths[Math.floor(widths.length / 2)] : 150;
  const boxH = boxW;
  const pad = Math.max(6, Math.round(boxW * 0.05));
  const xs0 = strong.map((b) => rowX[Math.round(b.cy)]?.[0]).filter((x) => x !== undefined && x >= 0).sort((a, b) => a - b);
  const xs1 = strong.map((b) => rowX[Math.round(b.cy)]?.[1]).filter((x) => x !== undefined).sort((a, b) => a - b);
  const medX0 = xs0[Math.floor(xs0.length / 2)];
  const medX1 = xs1[Math.floor(xs1.length / 2)];
  // 金属条证据：行内亮游程 ≥ 0.5×boxW（图标金属边框），用于纯网格外推格点的取舍
  const barRows = new Set();
  for (let y = 0; y < H; y++) {
    let runStart = -1, lastLit = -1, best = 0;
    const flush = () => { if (runStart >= 0) best = Math.max(best, lastLit - runStart + 1); runStart = -1; };
    for (let x = 0; x <= W; x++) {
      const lit = x < W && lumAt(x, y) > 72;
      if (lit) { if (runStart < 0) runStart = x; else if (x - lastLit > 8) flush(); lastLit = x; }
    }
    flush();
    if (best >= boxW * 0.5) barRows.add(y);
  }
  const hasFrameEvidence = (cy) => {
    const topEdge = Math.round(cy - boxH / 2);
    let n = 0;
    for (let y = topEdge - 12; y <= topEdge + 12; y++) if (barRows.has(y)) n++;
    return n >= 3;
  };
  // 网格重建：强带等距极准（±2px），所有格点统一用纯网格位（cy = 首强带中心 + n×med）；
  // 碎带只作"该格有物"证据（遮挡残余），不用于定位（碎带中心偏移可达 60px+，反而不如网格准）
  const half = boxH / 2;
  const slots = [];
  const weak = all.filter((b) => b.h < 100);
  // 前向探查：首强带之前的网格位（顶部第 0 条绿带可能被标题/装备完全遮挡）
  for (let n = -1; ; n--) {
    const cyBack = cysStrong[0] + n * med;
    if (cyBack + half < 0) break;
    const okBack = strong.some((b) => Math.abs(b.cy - cyBack) <= med * 0.18)
      || weak.some((b) => b.h >= 30 && Math.abs(b.cy - cyBack) <= med * 0.32)
      || hasFrameEvidence(cyBack);
    if (!okBack) break;
    slots.unshift({ cy: cyBack, src: "back" });
  }
  for (let n = 0; ; n++) {
    const cyGrid = cysStrong[0] + n * med;
    if (cyGrid - half >= H) break;
    const strongHit = strong.some((b) => Math.abs(b.cy - cyGrid) <= med * 0.18);
    const weakNear = weak.some((b) => b.h >= 30 && Math.abs(b.cy - cyGrid) <= med * 0.32);
    if (strongHit || weakNear) { slots.push({ cy: cyGrid, src: strongHit ? "strong" : "weak" }); continue; }
    if (cyGrid + half > H - half * 0.2) break;
    if (hasFrameEvidence(cyGrid)) { slots.push({ cy: cyGrid, src: "frame" }); continue; }
    // 无证据：后面还有强带 → 该格绿带被完全遮挡，信任网格保留；后面无强带 → 底部留白，终止
    if (strong.some((b) => b.cy > cyGrid)) { slots.push({ cy: cyGrid, src: "grid" }); continue; }
    break;
  }
  if (slots.length < 3) throw new Error(imgPath + ": 网格重建后条目过少");
  const boxes = slots.map((sl) => {
    const y = Math.round(sl.cy - half);
    const x = Math.round(medX0 - pad);
    const w = Math.round(medX1 - medX0 + pad * 2 + 1);
    return { x: clamp(x, 0, W - 1), y: clamp(y, 0, H - 1), width: Math.min(w, W - clamp(x, 0, W - 1)), height: Math.round(boxH), src: sl.src };
  });
  return boxes;
}

// ---------- 2. LLM 识别（大图按检测框切片，每段 ≤5 条目） ----------
let llmClient = null;
const getLLM = () => (llmClient ??= new LLMClient(new Config()));

async function recognizeSlice(slicePath) {
  const b64 = fs.readFileSync(slicePath).toString("base64");
  const mime = path.extname(slicePath).slice(1).toLowerCase() === "png" ? "image/png" : "image/jpeg";
  const resp = await getLLM().invoke([{
    role: "user",
    content: [
      {
        type: "text",
        text: '这是游戏装备/物品列表截图片段：从上到下若干条目，每条左侧是图标、右侧文字格式为「X级名称」。请从上到下列出每条的名称，去掉「数字+级」前缀只留纯名字（名字内的空格也去掉）。严格按 JSON 数组输出（如 ["矿镐","石锤"]），不要任何其他文字。',
      },
      { type: "image_url", image_url: { url: `data:${mime};base64,${b64}`, detail: "high" } },
    ],
  }], { model: "doubao-seed-2-0-pro-260215", thinking: "disabled", temperature: 0 });
  let text = resp.content.trim();
  const m = text.match(/\[[\s\S]*\]/);
  if (!m) throw new Error("识别输出无法解析: " + text.slice(0, 200));
  return JSON.parse(m[0]);
}

let namesCache = {};
const loadNamesCache = () => {
  if (namesCachePath && fs.existsSync(namesCachePath)) {
    try { namesCache = JSON.parse(fs.readFileSync(namesCachePath, "utf-8")); } catch { namesCache = {}; }
  }
};
const saveNamesCache = () => {
  if (namesCachePath) fs.writeFileSync(namesCachePath, JSON.stringify(namesCache, null, 2));
};
async function recognizeNames(imgPath, boxes) {
  const cacheKey = `${path.basename(imgPath)}#${boxes.length}`;
  if (namesCache[cacheKey]) return namesCache[cacheKey];
  const names = await recognizeNamesLLM(imgPath, boxes);
  namesCache[cacheKey] = names;
  saveNamesCache();
  return names;
}

async function recognizeNamesLLM(imgPath, boxes) {
  const H = (await sharp(imgPath).metadata()).height;
  if (H <= 2600) return recognizeSlice(imgPath);
  // 大图切片：按框 y 分组，每组 5 个框
  const sorted = boxes.map((b, i) => ({ ...b, idx: i })).sort((a, b) => a.y - b.y);
  const names = new Array(boxes.length);
  for (let g = 0; g < sorted.length; g += 5) {
    const grp = sorted.slice(g, g + 5);
    const top = Math.max(0, grp[0].y - 40);
    const bottom = Math.min(H, grp[grp.length - 1].y + grp[grp.length - 1].height + 40);
    const slicePath = `/tmp/icon-slice_${path.basename(imgPath).replace(/\W+/g, "_")}_${g}.jpg`;
    await sharp(imgPath).extract({ left: 0, top, width: (await sharp(imgPath).metadata()).width, height: bottom - top }).jpeg({ quality: 88 }).toFile(slicePath);
    const part = await recognizeSlice(slicePath);
    fs.rmSync(slicePath, { force: true });
    if (part.length !== grp.length) throw new Error(`${path.basename(imgPath)} 切片 ${g / 5 + 1}: 识别 ${part.length} 名 ≠ 框 ${grp.length} 个 -> ${JSON.stringify(part)}`);
    grp.forEach((b, k) => { names[b.idx] = part[k]; });
  }
  return names;
}

// ---------- 3. Excel 行解析与匹配 ----------
function loadEquipRows(dir) {
  const ssXml = fs.readFileSync(path.join(dir, "xl/sharedStrings.xml"), "utf8");
  const ss = [];
  ssXml.replace(/<si>([\s\S]*?)<\/si>/g, (_, si) => {
    let t = "";
    si.replace(/<t[^>]*>([\s\S]*?)<\/t>/g, (_, x) => { t += x; return _; });
    ss.push(t); return _;
  });
  const sheet = fs.readFileSync(path.join(dir, "xl/worksheets/sheet1.xml"), "utf8");
  const rows = [];
  const rowRe = /<row [^>]*r="(\d+)"[^>]*>[\s\S]*?<\/row>/g;
  const cellRe = /<c r="([A-Z]+)(\d+)"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
  let m, cm;
  while ((m = rowRe.exec(sheet))) {
    const rn = Number(m[1]);
    let d = "", e = "";
    while ((cm = cellRe.exec(m[0]))) {
      const col = cm[1], attrs = cm[3] || "", inner = cm[4] || "";
      const v = (inner.match(/<v>([\s\S]*?)<\/v>/) || [])[1] || "";
      const val = attrs.includes('t="s"') && v !== "" ? (ss[Number(v)] ?? v) : v;
      if (col === "D") d = val;
      if (col === "E") e = val;
    }
    if (rn >= 3) rows.push({ row: rn, name: d, display: e, hasImg: sheet.includes(`<c r="N${rn}"`) });
  }
  return rows;
}

// 归一化勘误表（持续维护：同音字 / 图上错字 / 简称）
const NORMALIZE_MAP = { "鱼": "渔", "啸": "魂", "碽": "魂", "驹": "骑", "倒徒": "械徒", "霹雷": "霹雳", "铝": "", "嘨": "魂", "芦农": "芦衣" };
// 截图名 → 库名的精确别名（游戏别名/LLM 误字，逐条人工核对过）
const EXTRA_ALIAS = {
  // 板甲截图名 → 库全称（套名长短不一 + 部位词规则不统一，逐条映射最稳）
  "远征骑士盔甲": "远征甲", "远征骑士头盔": "远征头", "远征骑士战靴": "远征鞋",
  "北境守卫者盔甲": "北境甲", "北境守卫者头盔": "北境头", "北境守卫者战靴": "北境鞋",
  "明光盔甲": "明光甲", "明光兜鍪": "明光头", "明光战靴": "明光鞋",
  "机工卫兵盔甲": "机工甲", "机工卫兵头盔": "机工头", "机工卫兵战靴": "机工鞋",
  "幽影骑士盔甲": "幽影甲", "幽影骑士头盔": "幽影头", "幽影骑士战靴": "幽影鞋",
  "蚀刻盔甲": "蚀刻甲", "蚀刻头盔": "蚀刻头", "蚀刻战靴": "蚀刻鞋",
  "绝望迁徙者衣甲": "绝望迁徙者衣", "绝望迁徙者头盔": "绝望迁徙者帽", "绝望迁徙者战靴": "绝望迁徙者鞋",
  "森林圣歌衣甲": "森林圣歌衣", "森林圣歌头盔": "森林圣歌帽", "森林圣歌战靴": "森林圣歌鞋",
  // 武器/杂项别名
  "新春剑": "斩春剑",
  "断罪者巨斧": "断罪斧",
  "骨拳锤杖": "骨朵锤杖",
  "蜜火法杖": "萤火法杖",
  "狂热猎手风情": "狂热猎手风帽",
};
// 套名简称补全（截图简称 → 库套名，负向前瞻避免对已含全名的重复补全）
const SUITE_FIX = [
  [/^大巫(?!长袍)/, "大巫长袍"],
  [/^阴魂(?!长袍)/, "阴魂长袍"],
  [/^智者(?!长袍)/, "智者长袍"],
  [/^灵蛇(?!风衣)/, "灵蛇风衣"],
  [/^冰原狩猎者/, "冰原狩猎"],
  [/^熔岩锁链/, "熔岩械徒"],
  [/^伏魔斗战/, "伏魔斗铠"],
];
// 部位词归一（游戏内叫法 → 库统一部位词）
const PART_FIX = [
  [/风帽|便帽|礼帽|头冠|者帽|兜帽|头盔|皮帽|头巾/g, "帽"],
  [/便鞋|短靴|布靴|长靴|者鞋|战靴|皮靴|皮鞋/g, "鞋"],
  [/风衣(?!帽|鞋|衣)|风袍|者袍|铠甲|皮衣|皮甲|礼服/g, "衣"],
];
export function normalize(s) {
  let t = s.replace(/^\d+级/, "").replace(/\s+/g, "").trim();
  for (const [k, v] of Object.entries(NORMALIZE_MAP).sort((a, b) => b[0].length - a[0].length)) t = t.split(k).join(v);
  if (EXTRA_ALIAS[t]) t = EXTRA_ALIAS[t];
  for (const [re, rep] of PART_FIX) t = t.replace(re, rep);
  for (const [re, rep] of SUITE_FIX) t = t.replace(re, rep);
  return t;
}

function matchRow(rawName, equipRows) {
  const nm = normalize(rawName);
  // 多命中择行：优先无图标行；套名裸名（D 全等）命中多行时优先「衣」行（库行序固定 衣→鞋→帽，裸名条目必是衣位）
  const pick = (hit) => {
    const noImg = hit.filter((r) => !r.hasImg);
    const pool = noImg.length ? noImg : hit;
    return pool.find((r) => (r.display || "").endsWith("衣")) || pool[0];
  };
  const cands = [
    (r) => r.display === rawName || r.display === nm,
    (r) => r.name === rawName || r.name === nm,
    (r) => normalize(r.display) === nm || normalize(r.name) === nm,
  ];
  for (const fn of cands) {
    const hit = equipRows.filter(fn);
    if (hit.length === 1) return hit[0];
    if (hit.length > 1) return pick(hit);
  }
  // 4) 包含关系（截图名 ⊃ 库名 → 截图是全称；库名 ⊃ 截图名 → 截图是简称），多命中取最长命中词，平局不自动定
  const hits = new Map();
  for (const r of equipRows) {
    let L = 0;
    for (const w of [r.name, r.display]) {
      if (!w) continue;
      const nw = normalize(w);
      if (!nw) continue;
      if (nm.includes(nw)) L = Math.max(L, nw.length);
      else if (nw.includes(nm)) L = Math.max(L, nm.length);
    }
    if (L > 0) hits.set(r, L);
  }
  if (hits.size) {
    const maxL = Math.max(...hits.values());
    const top = [...hits.entries()].filter(([, L]) => L === maxL);
    if (top.length === 1) return top[0][0];
    return pick(top.map(([r]) => r));
  }
  return null;
}

// ---------- 4. WPS DISPIMG 嵌入 ----------
function genImgId() {
  return "ID_" + crypto.randomBytes(16).toString("hex").toUpperCase();
}

function embedIcons(buildDir, items) {
  const relsPath = path.join(buildDir, "xl/_rels/cellimages.xml.rels");
  const ciPath = path.join(buildDir, "xl/cellimages.xml");
  const sheetPath = path.join(buildDir, "xl/worksheets/sheet1.xml");
  let rels = fs.readFileSync(relsPath, "utf8");
  let ci = fs.readFileSync(ciPath, "utf8");
  let sheet = fs.readFileSync(sheetPath, "utf8");
  const relIds = [...rels.matchAll(/Id="rId(\d+)"/g)].map((x) => Number(x[1]));
  let nextRid = Math.max(0, ...relIds) + 1;
  const mediaFiles = fs.readdirSync(path.join(buildDir, "xl/media"));
  let nextImg = Math.max(0, ...mediaFiles.map((f) => Number(f.match(/image(\d+)\./)?.[1] || 0))) + 1;
  const picIds = [...ci.matchAll(/<xdr:cNvPr id="(\d+)"/g)].map((x) => Number(x[1]));
  let nextPicId = Math.max(1, ...picIds) + 1;
  let offY = 609600;
  for (const it of items) {
    const rid = `rId${nextRid++}`;
    const imgName = `image${nextImg++}${path.extname(it.pngPath) || ".png"}`;
    fs.copyFileSync(it.pngPath, path.join(buildDir, "xl/media", imgName));
    rels = rels.replace(
      "</Relationships>",
      `<Relationship Id="${rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${imgName}"/></Relationships>`,
    );
    const imgId = genImgId();
    const cellImage =
      `<etc:cellImage><xdr:pic><xdr:nvPicPr><xdr:cNvPr id="${nextPicId++}" name="${imgId}"/>` +
      `<xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr></xdr:nvPicPr>` +
      `<xdr:blipFill><a:blip r:embed="${rid}"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill>` +
      `<xdr:spPr><a:xfrm><a:off x="8423910" y="${offY}"/><a:ext cx="1619250" cy="1619250"/></a:xfrm>` +
      `<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/><a:ln w="9525"><a:noFill/></a:ln></xdr:spPr></xdr:pic></etc:cellImage>`;
    ci = ci.replace("</etc:cellImages>", cellImage + "</etc:cellImages>");
    offY += 1619250;
    const cellRe = new RegExp(`<c r="N${it.row}"[ >][\\s\\S]*?</c>`);
    sheet = sheet.replace(cellRe, "");
    const cellXml =
      `<c r="N${it.row}" t="str"><f>_xlfn.DISPIMG(&quot;${imgId}&quot;,1)</f>` +
      `<v>=DISPIMG(&quot;${imgId}&quot;,1)</v></c>`;
    const rowRe = new RegExp(`(<row r="${it.row}"[^>]*>[\\s\\S]*?)(</row>)`);
    if (!rowRe.test(sheet)) throw new Error(`sheet1 中找不到行 ${it.row}`);
    sheet = sheet.replace(rowRe, `$1${cellXml}$2`);
    it.imgId = imgId;
  }
  fs.writeFileSync(relsPath, rels);
  fs.writeFileSync(ciPath, ci);
  fs.writeFileSync(sheetPath, sheet);
}

// ---------- 主流程 ----------
async function main() {
const BUILD = "/tmp/icon-pipeline-build";
const CROPS = "/tmp/icon-pipeline-crops";
fs.rmSync(BUILD, { recursive: true, force: true });
fs.rmSync(CROPS, { recursive: true, force: true });
fs.mkdirSync(BUILD, { recursive: true });
fs.mkdirSync(CROPS, { recursive: true });
execSync(`cd /tmp && unzip -o -q "${srcXlsx}" -d ${BUILD}`);
loadNamesCache();
const equipRows = loadEquipRows(BUILD);
console.log(`装备行总数: ${equipRows.length}，其中已有图标: ${equipRows.filter((r) => r.hasImg).length}`);

const allItems = [];
const unmatched = [];
const skipped = [];
let cropIdx = 0;
const report = { generatedAt: new Date().toISOString(), srcXlsx, images: [], unmatched, skipped, embedded: allItems };

for (const imgPath of imgPaths) {
  console.log(`\n=== 处理图片: ${path.basename(imgPath)} ===`);
  const boxes = await detectIconBoxes(imgPath);
  console.log(`图标框检测: ${boxes.length} 个`);
  const names = await recognizeNames(imgPath, boxes);
  console.log(`LLM 识别: ${names.length} 个 -> ${JSON.stringify(names)}`);
  if (boxes.length !== names.length) throw new Error(`${path.basename(imgPath)}: 框 ${boxes.length} ≠ 名 ${names.length}`);
  const imgReport = { image: path.basename(imgPath), boxes: boxes.length, items: [] };
  for (let i = 0; i < boxes.length; i++) {
    const raw = names[i];
    const hit = matchRow(raw, equipRows);
    if (!hit) {
      console.error(`  [未匹配] "${raw}"`);
      unmatched.push({ image: path.basename(imgPath), raw });
      imgReport.items.push({ raw, status: "unmatched" });
      continue;
    }
    if (hit.hasImg && !forceOverwrite) {
      console.log(`  [跳过] "${raw}" -> 行${hit.row} ${hit.display}（已有图标）`);
      skipped.push({ image: path.basename(imgPath), raw, row: hit.row, display: hit.display });
      imgReport.items.push({ raw, status: "skipped", row: hit.row, display: hit.display });
      continue;
    }
    const pngPath = path.join(CROPS, `crop_${String(cropIdx++).padStart(3, "0")}_${normalize(raw)}.jpg`);
    await sharp(imgPath).extract({ left: boxes[i].x, top: boxes[i].y, width: boxes[i].width, height: boxes[i].height }).resize(170, 170, { fit: "fill" }).jpeg({ quality: 88 }).toFile(pngPath);
    console.log(`  [裁切] "${raw}" -> 行${hit.row} ${hit.display}`);
    allItems.push({ row: hit.row, pngPath, equipName: hit.display, rawName: raw, image: path.basename(imgPath) });
    imgReport.items.push({ raw, status: "embedded", row: hit.row, display: hit.display, crop: path.basename(pngPath), box: boxes[i] });
    hit.hasImg = true;
  }
  report.images.push(imgReport);
}

console.log(`\n=== 汇总: 待嵌入 ${allItems.length} | 未匹配 ${unmatched.length} | 跳过(已有图标) ${skipped.length} ===`);
if (reportPath) fs.writeFileSync(reportPath, JSON.stringify(report, null, 2));
if (dryRun) { console.log("[dry-run] 不执行嵌入"); return; }
if (!allItems.length) { console.error("无可嵌入项"); return; }

embedIcons(BUILD, allItems);
fs.rmSync(outXlsx, { force: true });
// zip 命令环境内不可用，用 python3 zipfile 打包（打包脚本见 scripts/zip_dir.py）
execSync(`python3 ${path.resolve(import.meta.dirname, "zip_dir.py")} ${JSON.stringify(BUILD)} ${JSON.stringify(outXlsx)}`);
console.log(`输出: ${outXlsx} (${(fs.statSync(outXlsx).size / 1024).toFixed(0)}KB)`);
}

if (isMain) await main();
