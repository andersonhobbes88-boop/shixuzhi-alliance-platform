#!/usr/bin/env node
// ============================================================
// 品货（货品服务）截图管线 v1
//   输入: assets/<一级分类>-<二级分类>.png（完整后台列表截图）
//   流程: 行检测(列表结构，非装备绿底网格) → 图标裁切 → LLM OCR 名称
//         → 生成品货库 Excel（xlsx-js-style 建表 + WPS DISPIMG 图标注入）
//   输出: public/品货库-图标填充版.xlsx + scripts/GOODS_PIPELINE_REPORT.md
// 与 icon-pipeline.mjs 的差异（用户明确要求裁切逻辑不同）：
//   装备 = 绿底等距网格锚定；品货 = 列表行（左图标右文字，无绿底）
//   品货检测 = 左侧列投影找图标列区 → 列区行投影找亮段(h>=120 为图标)
// ============================================================
import { LLMClient, Config } from "coze-coding-dev-sdk";
import sharp from "sharp";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execSync } from "node:child_process";
import * as XLSXNS from "xlsx-js-style";
const XLSX = XLSXNS.utils ? XLSXNS : XLSXNS.default;

const ASSETS = path.resolve(import.meta.dirname, "../assets");
const OUT = path.resolve(import.meta.dirname, "../public/品货库-图标填充版.xlsx");
const CROPS = "/tmp/goods-pipeline-crops";
const BUILD = "/tmp/goods-pipeline-build";
const NAMES_CACHE = path.resolve(import.meta.dirname, "goods-names-cache.json");

const args = process.argv.slice(2);
const DRY_RUN = args.includes("--dry-run");
const NAMES_ONLY = args.includes("--names-only");
const ONLY = args.filter((a) => a.startsWith("--only=")).flatMap((a) => a.slice(7).split(","));
// LLM 识别缓存复用（--force-ocr 忽略缓存重新识别）
const FORCE_OCR = args.includes("--force-ocr");

// 品货 20 张（一级-二级.png 命名；uuid*.png 是旧任务素材，图片修理*.jpeg 是装备截图，均排除）
const isGoodsShot = (f) => /^[^-]+-[^-]+\.png$/.test(f);
const goodsFiles = fs
  .readdirSync(ASSETS)
  .filter(isGoodsShot)
  .filter((f) => !ONLY.length || ONLY.includes(f.replace(/\.png$/, "")))
  .sort();
if (!goodsFiles.length) {
  console.error("assets 下未找到品货截图（<一级>-<二级>.png）");
  process.exit(1);
}
console.log(`品货截图 ${goodsFiles.length} 张:`, goodsFiles.join(", "));

// ---------- LLM ----------
let llmClient = null;
const getLLM = () => (llmClient ??= new LLMClient(new Config()));

async function recognizeSlice(slicePath) {
  const b64 = fs.readFileSync(slicePath).toString("base64");
  const resp = await getLLM().invoke(
    [
      {
        role: "user",
        content: [
          {
            type: "text",
            text:
              "这是游戏物品列表截图片段：从上到下若干条目，每条左侧是图标、右侧是名称文字。" +
              "名称可能带前缀（如「异色-4级」或「4级」，也可能无前缀）。" +
              "请从上到下列出每条的完整名称：保留「异色-」「N级」等前缀原样，仅去掉名字内部的空格，逐字照抄不要改字。" +
              "严格按 JSON 数组输出（如 [\"异色-4级冰原熊\",\"3级胡萝卜\",\"古朴的箱子\"]），不要任何其他文字。",
          },
          { type: "image_url", image_url: { url: `data:image/jpeg;base64,${b64}`, detail: "high" } },
        ],
      },
    ],
    { model: "doubao-seed-2-0-pro-260215", thinking: "disabled", temperature: 0 },
  );
  const text = resp.content.trim();
  const m = text.match(/\[[\s\S]*\]/);
  if (!m) throw new Error("识别输出无法解析: " + text.slice(0, 200));
  return JSON.parse(m[0]);
}

let namesCache = {};
const loadNamesCache = () => {
  if (!FORCE_OCR && fs.existsSync(NAMES_CACHE)) {
    try { namesCache = JSON.parse(fs.readFileSync(NAMES_CACHE, "utf-8")); } catch { namesCache = {}; }
  }
};
const saveNamesCache = () => fs.writeFileSync(NAMES_CACHE, JSON.stringify(namesCache, null, 2));

async function recognizeNames(imgPath, boxes) {
  const key = path.basename(imgPath) + "#" + boxes.length;
  if (namesCache[key]) return namesCache[key];
  const meta = await sharp(imgPath).metadata();
  const names = new Array(boxes.length);
  const sliceBase = "/tmp/goods-slice_" + path.basename(imgPath).replace(/\W+/g, "_");
  for (let g = 0; g < boxes.length; g += 5) {
    const grp = boxes.slice(g, g + 5);
    const top = Math.max(0, grp[0].y - 40);
    const bottom = Math.min(meta.height, grp[grp.length - 1].y + grp[grp.length - 1].h + 40);
    const slicePath = `${sliceBase}_${g}.jpg`;
    await sharp(imgPath)
      .extract({ left: 0, top, width: meta.width, height: bottom - top })
      .jpeg({ quality: 88 })
      .toFile(slicePath);
    const part = await recognizeSlice(slicePath);
    fs.rmSync(slicePath, { force: true });
    if (part.length !== grp.length) {
      throw new Error(`${path.basename(imgPath)} 切片 ${Math.floor(g / 5) + 1}: 识别 ${part.length} 名 ≠ 图标 ${grp.length} 个 -> ${JSON.stringify(part)}`);
    }
    part.forEach((n, k) => { names[g + k] = n; });
  }
  namesCache[key] = names;
  saveNamesCache();
  return names;
}

// 角标等级识别缓存（鱼/特产等裸名条目，等级在图标左上角罗马数字）
const ROMAN_CACHE = path.resolve(import.meta.dirname, "goods-roman-cache.json");
let romanCache = {};
const loadRomanCache = () => {
  if (fs.existsSync(ROMAN_CACHE)) { try { romanCache = JSON.parse(fs.readFileSync(ROMAN_CACHE, "utf-8")); } catch { romanCache = {}; } }
};
const saveRomanCache = () => fs.writeFileSync(ROMAN_CACHE, JSON.stringify(romanCache, null, 2));

const ROMAN_MAP = { I: 1, II: 2, III: 3, IV: 4, V: 5, VI: 6, VII: 7, VIII: 8 };

// 对单个裁切图标识别左上角等级角标罗马数字，返回 1~8 或 null
async function recognizeRoman(cropPath) {
  const b64 = fs.readFileSync(cropPath).toString("base64");
  const resp = await getLLM().invoke(
    [
      {
        role: "user",
        content: [
          {
            type: "text",
            text:
              "这是一个游戏物品图标，左上角有一个彩色菱形/方形角标，内含罗马数字（I、II、III、IV、V、VI、VII、VIII 之一）。" +
              "只输出该罗马数字本身（如 VIII），看不清则输出 ?。不要输出任何其他文字。",
          },
          { type: "image_url", image_url: { url: `data:image/jpeg;base64,${b64}`, detail: "high" } },
        ],
      },
    ],
    { model: "doubao-seed-2-0-pro-260215", thinking: "disabled", temperature: 0 },
  );
  const t = resp.content.trim().toUpperCase().replace(/[^IVX?]/g, "");
  if (t === "?" || !t) return null;
  return ROMAN_MAP[t] ?? null;
}

// 名称无等级但图标带角标的分类（用户口径：鱼和古董/特产也有等级）
const NEED_ROMAN = (it) =>
  it.level === null && (it.cat1 === "特产" || (it.cat1 === "补给品" && it.cat2 === "食物"));

// ---------- 名称解析 ----------
// OCR 后处理：繁体误字 + 已核对误字表（逐条人工核对后追加）
const OCR_FIX = [
  [/級/g, "级"], // 「8級巨齿野猪」等繁体「級」误字
  [/巨鳌虾/g, "巨螯虾"], // 螯钳之「螯」，LLM 误作独占鳌头之「鳌」
];
export function fixOcr(raw) {
  let s = String(raw).trim();
  for (const [re, rep] of OCR_FIX) s = s.replace(re, rep);
  return s;
}

// "异色-4级冰原熊" -> { variant: "异色", quality: "", level: 4, name: "冰原熊" }
// "稀有6级遗迹地图" -> { variant: "", quality: "稀有", level: 6, name: "遗迹地图" }
// "3级胡萝卜" -> { variant: "", quality: "", level: 3, name: "胡萝卜" }
// "古朴的箱子" -> { variant: "", quality: "", level: null, name: "古朴的箱子" }
export function parseName(raw) {
  let s = fixOcr(raw).replace(/\s+/g, "");
  let variant = "";
  const vm = s.match(/^异色-(.+)$/);
  if (vm) { variant = "异色"; s = vm[1]; }
  let quality = "";
  const qm = s.match(/^(稀有|罕见|史诗|普通)(.+)$/);
  if (qm) { quality = qm[1]; s = qm[2]; }
  const lm = s.match(/^(\d{1,2})级(.+)$/);
  if (lm) return { level: Number(lm[1]), variant, quality, name: lm[2], raw: fixOcr(raw) };
  // 「稀有N级」品质词紧跟等级已在上分支处理；无等级（如特产/鱼类）
  // 注意「普通N级」中「普通」常省略——品质词后无「N级」时把品质词归还名称
  if (quality && !/^(\d{1,2})级/.test(s)) {
    return { level: null, variant, quality: "", name: quality + s, raw: fixOcr(raw) };
  }
  return { level: null, variant, quality, name: s, raw: fixOcr(raw) };
}

// 名称规则校验（品货命名模式），返回告警文案或 null
export function validateName(raw) {
  const p = parseName(raw);
  if (!p.name) return "空名称";
  if (p.level !== null && (p.level < 1 || p.level > 12)) return `等级越界 ${p.level}`;
  if (/\d+级/.test(p.name)) return "名称中残留「N级」段";
  if (p.name.includes("級")) return "繁体「級」未被修正";
  if (/[A-Za-z]{3,}/.test(p.name)) return "疑似含乱码拉丁串";
  return null;
}

// ---------- 行/图标检测（品货列表结构） ----------
// 返回 [{x,y,w,h}] 图标框
export async function detectRows(imgPath) {
  const { data, info } = await sharp(imgPath).raw().toBuffer({ resolveWithObject: true });
  const W = info.width, H = info.height, C = info.channels;
  const lum = (x, y) => {
    const i = (y * W + x) * C;
    return 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
  };
  // 1) 左侧列投影找图标列区（x < W*0.36，避开名称文字）
  const xLimit = Math.round(W * 0.36);
  const colPct = [];
  for (let x = 20; x < xLimit; x++) {
    let n = 0, tot = 0;
    for (let y = 40; y < Math.min(H, 800); y += 3) { tot++; if (lum(x, y) > 36) n++; }
    colPct.push({ x, pct: n / tot });
  }
  const csegs = [];
  let cst = -1, cgap = 0;
  for (const c of colPct) {
    if (c.pct > 0.25) { if (cst < 0) cst = c.x; cgap = 0; }
    else if (cst >= 0) { cgap++; if (cgap > 10) { csegs.push([cst, c.x - cgap]); cst = -1; } }
  }
  if (cst >= 0) csegs.push([cst, xLimit - 1]);
  if (!csegs.length) throw new Error(`${path.basename(imgPath)}: 未找到图标列区`);
  const [xs, xe] = csegs[0];
  if (xe - xs < 80 || xe - xs > 420) {
    throw new Error(`${path.basename(imgPath)}: 图标列区宽度异常 x=${xs}~${xe}`);
  }
  // 2) 图标列区行投影找亮段（阈值 0.2；全宽分隔线与角标碎段由 h>=120 过滤）
  const segs = [];
  let st = -1, gap = 0;
  for (let y = 0; y < H; y++) {
    let n = 0, tot = 0;
    for (let x = xs; x <= xe; x += 3) { tot++; if (lum(x, y) > 36) n++; }
    const pct = n / tot;
    if (pct > 0.2) { if (st < 0) st = y; gap = 0; }
    else if (st >= 0) { gap++; if (gap > 14) { segs.push([st, y - gap]); st = -1; } }
  }
  if (st >= 0) segs.push([st, H - 1]);
  const icons = segs.filter((s) => s[1] - s[0] + 1 >= 120);
  if (!icons.length) throw new Error(`${path.basename(imgPath)}: 未检测到图标行`);
  // 3) 行距一致性校验（中位数 ±12%；页头/页尾杂块会破坏等距，先检出再看）
  const centers = icons.map((s) => (s[0] + s[1]) / 2);
  if (centers.length >= 3) {
    const gaps = centers.slice(1).map((c, i) => c - centers[i]).sort((a, b) => a - b);
    const med = gaps[Math.floor(gaps.length / 2)];
    const bad = gaps.filter((g) => Math.abs(g - med) > med * 0.12).length;
    if (bad) console.warn(`  [告警] ${path.basename(imgPath)}: ${bad}/${gaps.length} 间距偏离中位数 ${med.toFixed(0)}px`);
  }
  const hMed = (() => {
    const hs = icons.map((s) => s[1] - s[0] + 1).sort((a, b) => a - b);
    return hs[Math.floor(hs.length / 2)];
  })();
  const weird = icons.filter((s) => Math.abs(s[1] - s[0] + 1 - hMed) > hMed * 0.35);
  if (weird.length) console.warn(`  [告警] ${path.basename(imgPath)}: ${weird.length} 个图标高度偏离中位数 ${hMed}px`);
  return icons.map(([a, b]) => ({ x: xs, y: a, w: xe - xs + 1, h: b - a + 1 }));
}

// ---------- Excel 建表（xlsx-js-style） ----------
const HEAD_FILL = { fgColor: { rgb: "2A3244" } };
function styleHeader(ws, cols) {
  for (let c = 0; c < cols; c++) {
    const addr = XLSX.utils.encode_cell({ r: 0, c });
    if (!ws[addr]) continue;
    ws[addr].s = {
      fill: { patternType: "solid", fgColor: { rgb: "1E2430" } },
      font: { name: "微软雅黑", sz: 11, bold: true, color: { rgb: "FFFFFF" } },
      border: { top: { style: "thin", color: { rgb: "2E3648" } }, bottom: { style: "thin", color: { rgb: "2E3648" } }, left: { style: "thin", color: { rgb: "2E3648" } }, right: { style: "thin", color: { rgb: "2E3648" } } },
      alignment: { horizontal: "center", vertical: "center" },
    };
  }
}

function buildWorkbook(items) {
  // 列(v2): A 序号 B 一级分类 C 二级分类 D 完整名称 E 纯名称 F 等级 G 品质 H 图标 I 源截图
  // 用户口径（2026-09-23）：坐骑异色合并到品质列；地图普通品质统一填「普通」；金洞同名条补品质
  const rows = [["序号", "一级分类", "二级分类", "完整名称", "纯名称", "等级", "品质", "图标", "源截图"]];
  for (const it of items) {
    rows.push([
      it.seq, it.cat1, it.cat2, it.raw, it.name,
      it.level ?? "", it.quality || "", " ", it.src,
    ]);
  }
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws["!cols"] = [{ wch: 6 }, { wch: 10 }, { wch: 14 }, { wch: 26 }, { wch: 22 }, { wch: 6 }, { wch: 8 }, { wch: 12 }, { wch: 24 }];
  // 行高 48pt（64px）供浮动图标对齐
  ws["!rows"] = rows.map((_, i) => (i === 0 ? { hpt: 28 } : { hpt: 48 }));
  styleHeader(ws, 9);
  // 数据区边框 + 斑马纹
  for (let r = 1; r < rows.length; r++) {
    for (let c = 0; c < 9; c++) {
      const addr = XLSX.utils.encode_cell({ r, c });
      if (!ws[addr]) ws[addr] = { t: "s", v: "" };
      ws[addr].s = {
        fill: { patternType: "solid", fgColor: { rgb: r % 2 ? "151A24" : "1B2130" } },
        font: { name: "微软雅黑", sz: 10, color: { rgb: "E6E9F0" } },
        border: { top: { style: "thin", color: { rgb: "2E3648" } }, bottom: { style: "thin", color: { rgb: "2E3648" } }, left: { style: "thin", color: { rgb: "2E3648" } }, right: { style: "thin", color: { rgb: "2E3648" } } },
        alignment: { horizontal: c === 3 || c === 4 ? "left" : "center", vertical: "center" },
      };
    }
  }
  ws["!freeze"] = { xSplit: 0, ySplit: 1 };
  XLSX.utils.book_append_sheet(wb, ws, "品货库");
  return wb;
}

// ---------- 品质列口径（用户 2026-09-23 确认） ----------
// ①坐骑异色 → 品质列「异色」（异色列取消）②地图普通品质统一填「普通」③金洞同名 4 条按序补品质+改名
const MAP_SHEETS = new Set(["单人洞", "团队洞", "金洞遗迹"]);
const QUALITY_ORDER = ["普通", "稀有", "罕见", "史诗"];
export function applyQualityRules(items) {
  // 1) 异色 → 品质
  for (const it of items) {
    if (it.variant === "异色" && !it.quality) it.quality = "异色";
  }
  // 2) 地图三图：无品质且有等级 → 普通
  for (const it of items) {
    if (MAP_SHEETS.has(it.cat2) && !it.quality && it.level !== null) it.quality = "普通";
  }
  // 3) 金洞遗迹：`N级金洞地图` 同名连续 4 条一组，按截图顺序补 [普通,稀有,罕见,史诗]（普通名不变，其余加前缀）
  const jin = items.filter((it) => it.cat2 === "金洞遗迹" && /^(\d{1,2})级金洞地图$/.test(it.raw));
  const groups = new Map(); // level -> [items]
  for (const it of jin) {
    const lv = Number(it.raw.match(/^(\d{1,2})级/)[1]);
    if (!groups.has(lv)) groups.set(lv, []);
    groups.get(lv).push(it);
  }
  for (const [, grp] of groups) {
    if (grp.length !== QUALITY_ORDER.length) {
      console.warn(`  [告警] 金洞 ${grp[0]?.raw} 组内 ${grp.length} 条 ≠ 4，跳过品质注入`);
      continue;
    }
    grp.forEach((it, k) => {
      it.quality = QUALITY_ORDER[k];
      if (k > 0) it.raw = `${QUALITY_ORDER[k]}${it.raw}`; // 稀有4级金洞地图...
    });
  }
  return items;
}

// ---------- 标准 drawingML 浮动图标注入（v2，MS Excel / WPS / 在线表格全兼容） ----------
const EMU_PX = 9525;

function injectDrawings(buildDir, items) {
  const ctPath = path.join(buildDir, "[Content_Types].xml");
  const sheetPath = fs.existsSync(path.join(buildDir, "xl/worksheets/sheet1.xml"))
    ? path.join(buildDir, "xl/worksheets/sheet1.xml")
    : path.join(buildDir, "xl/worksheets/Sheet1.xml");
  let ct = fs.readFileSync(ctPath, "utf8");
  let sheet = fs.readFileSync(sheetPath, "utf8");
  // 1) Content_Types: drawing Override + jpg Default
  if (!ct.includes("drawing+xml")) {
    ct = ct.replace(
      "</Types>",
      '<Override PartName="/xl/drawings/drawing1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/></Types>',
    );
  }
  if (!ct.includes('Extension="jpg"')) {
    ct = ct.replace('<Default Extension="png"', '<Default Extension="jpg" ContentType="image/jpeg"/><Default Extension="png"');
  }
  fs.writeFileSync(ctPath, ct);
  // 2) media + drawing rels
  fs.mkdirSync(path.join(buildDir, "xl/media"), { recursive: true });
  fs.mkdirSync(path.join(buildDir, "xl/drawings/_rels"), { recursive: true });
  let dRels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">';
  let dBody = "";
  let rid = 1;
  for (const it of items) {
    if (!it.cropPath) continue; // 待补图占位行跳过
    const imgName = `image${rid}.jpg`;
    fs.copyFileSync(it.cropPath, path.join(buildDir, "xl/media", imgName));
    dRels += `<Relationship Id="rId${rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/${imgName}"/>`;
    // oneCellAnchor：图标列 H（0-based col=7），行 = it.row-1（0-based）；60px 居中于 64px 行高
    const sizePx = 60;
    const offPx = 2;
    dBody +=
      `<xdr:oneCellAnchor><xdr:from><xdr:col>7</xdr:col><xdr:colOff>${offPx * EMU_PX}</xdr:colOff>` +
      `<xdr:row>${it.row - 1}</xdr:row><xdr:rowOff>${offPx * EMU_PX}</xdr:rowOff></xdr:from>` +
      `<xdr:ext cx="${sizePx * EMU_PX}" cy="${sizePx * EMU_PX}"/>` +
      `<xdr:pic><xdr:nvPicPr><xdr:cNvPr id="${rid + 1}" name="图标 ${it.seq}"/>` +
      `<xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr></xdr:nvPicPr>` +
      `<xdr:blipFill><a:blip r:embed="rId${rid}"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill>` +
      `<xdr:spPr><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/><a:ln w="9525"><a:noFill/></a:ln></xdr:spPr></xdr:pic>` +
      `<xdr:clientData/></xdr:oneCellAnchor>`;
    it.imgName = imgName;
    rid++;
  }
  dRels += "</Relationships>";
  const drawing =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
    '<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" ' +
    'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ' +
    'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    dBody + "</xdr:wsDr>";
  fs.writeFileSync(path.join(buildDir, "xl/drawings/_rels/drawing1.xml.rels"), dRels);
  fs.writeFileSync(path.join(buildDir, "xl/drawings/drawing1.xml"), drawing);
  // 3) sheet1.xml 尾部挂 drawing；sheet rels
  if (!sheet.includes("<drawing ")) {
    const drId = (sheet.match(/r:id="rId(\d+)"/g) || []).length + 1;
    sheet = sheet.replace("</worksheet>", `<drawing r:id="rId${drId}"/></worksheet>`);
    const sheetRelsDir = path.join(buildDir, "xl/worksheets/_rels");
    fs.mkdirSync(sheetRelsDir, { recursive: true });
    fs.writeFileSync(
      path.join(sheetRelsDir, "sheet1.xml.rels"),
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing1.xml"/></Relationships>',
    );
  }
  fs.writeFileSync(sheetPath, sheet);
}

// ---------- 占位补图（用户 2026-09-23 确认补充的两条异色-7级坐骑） ----------
// 源图到位（放入 assets/）后重跑即可自动裁切嵌入；未到位时占位行保证名称/品质/序号先正确
const PENDING_PATCHES = {
  "坐骑-负重坐骑": {
    // 候选匹配：assets 下文件名含关键词的任意图片（用户上传文件名不可控）
    candidates: ["坐骑-负重坐骑-异色补图", "异色-7级巨齿野猪", "巨齿野猪", "野猪"],
    expectRaw: "异色-7级巨齿野猪",
    afterRaw: "异色-6级巨齿野猪",
  },
  "坐骑-速度坐骑": {
    candidates: ["坐骑-速度坐骑-异色补图", "异色-7级吞天狼王", "吞天狼王"],
    expectRaw: "异色-7级吞天狼王",
    afterRaw: "异色-6级吞天狼王",
  },
};

async function insertPendingItem(allItems, catKey, patch) {
  const [cat1, cat2] = catKey.split("-");
  const all = fs.existsSync(ASSETS) ? fs.readdirSync(ASSETS) : [];
  const srcName = all.find((n) => patch.candidates.some((k) => n.includes(k)) && /\.(png|jpe?g|webp)$/i.test(n) && !/^crop/.test(n));
  let cropPath = null;
  let srcLabel = "⚠待补图";
  if (srcName) {
    // 源图到位：行检测 + LLM 识别 + 找到 expectRaw 行裁切
    const imgPath = path.join(ASSETS, srcName);
    const boxes = await detectRows(imgPath);
    const names = (await recognizeNames(imgPath, boxes)).map(fixOcr);
    if (boxes.length !== names.length) throw new Error(`${srcName}: 图标 ${boxes.length} ≠ 名称 ${names.length}`);
    const idx = names.indexOf(patch.expectRaw);
    if (idx < 0) throw new Error(`${srcName}: 未识别到「${patch.expectRaw}」，实际: ${JSON.stringify(names)}`);
    cropPath = path.join(CROPS, `g_patch_${cat2}.jpg`);
    await sharp(imgPath)
      .extract({ left: boxes[idx].x, top: Math.max(0, boxes[idx].y - 2), width: boxes[idx].w, height: boxes[idx].h + 4 })
      .resize(170, 170, { fit: "fill" })
      .jpeg({ quality: 85 })
      .toFile(cropPath);
    srcLabel = srcName;
    console.log(`  [补图] ${patch.expectRaw} ← ${srcName} 第${idx + 1}行`);
  } else {
    console.warn(`  [占位] ${patch.expectRaw}：补图未提供（候选: ${patch.candidates.join("/")}），占位待补`);
  }
  const at = allItems.findIndex((it) => it.cat2 === cat2 && it.raw === patch.afterRaw);
  if (at < 0) throw new Error(`找不到插入锚点「${patch.afterRaw}」`);
  allItems.splice(at + 1, 0, {
    seq: 0, cat1, cat2, raw: patch.expectRaw,
    name: patch.expectRaw.replace(/^异色-\d+级/, ""),
    level: Number(patch.expectRaw.match(/(\d+)级/)[1]),
    quality: "异色", variant: "异色", src: srcLabel, cropPath,
  });
  // seq 重排
  allItems.forEach((it, i) => { it.seq = i + 1; });
}

// ---------- 主流程 ----------
async function main() {
  fs.rmSync(CROPS, { recursive: true, force: true });
  fs.mkdirSync(CROPS, { recursive: true });
  loadNamesCache();

  const allItems = [];
  const warnings = [];
  const perImage = [];
  let cropIdx = 0;
  let seq = 0;

  for (const f of goodsFiles) {
    const imgPath = path.join(ASSETS, f);
    const base = f.replace(/\.png$/, "");
    const [cat1, cat2] = base.split("-");
    console.log(`\n=== ${f} (${cat1}/${cat2}) ===`);
    const boxes = await detectRows(imgPath);
    console.log(`图标行检测: ${boxes.length} 个`);
    const names = await recognizeNames(imgPath, boxes);
    console.log(`LLM 识别: ${names.length} 个 -> ${JSON.stringify(names)}`);
    if (boxes.length !== names.length) {
      throw new Error(`${f}: 图标 ${boxes.length} ≠ 名称 ${names.length}`);
    }
    const imgStats = { image: f, cat1, cat2, count: names.length, warned: [] };
    for (let i = 0; i < names.length; i++) {
      const raw = fixOcr(names[i]);
      const warn = validateName(raw);
      if (warn) {
        console.warn(`  [告警] "${raw}": ${warn}`);
        warnings.push({ image: f, raw, warn });
        imgStats.warned.push(raw);
      }
      const p = parseName(raw);
      seq++;
      const cropPath = path.join(CROPS, `g_${String(cropIdx++).padStart(3, "0")}.jpg`);
      if (!NAMES_ONLY) {
        await sharp(imgPath)
          .extract({ left: boxes[i].x, top: Math.max(0, boxes[i].y - 2), width: boxes[i].w, height: boxes[i].h + 4 })
          .resize(170, 170, { fit: "fill" })
          .jpeg({ quality: 85 })
          .toFile(cropPath);
      }
      allItems.push({ seq, cat1, cat2, raw, name: p.name, level: p.level, quality: p.quality, variant: p.variant, src: f, cropPath });
    }
    perImage.push(imgStats);
  }

  console.log(`\n=== 汇总: ${allItems.length} 条 | 告警 ${warnings.length} ===`);
  for (const s of perImage) console.log(`  ${s.image}: ${s.count} 条${s.warned.length ? " (告警:" + s.warned.join("；") + ")" : ""}`);

  // 品质规则：异色坐骑并入品质列；金洞地图同名条目按行序补品质
  applyQualityRules(allItems);

  // 鱼/特产裸名条目：从裁切图标角标识别等级（NAMES_ONLY 无裁切文件跳过）
  if (!NAMES_ONLY) {
    loadRomanCache();
    const need = allItems.filter(NEED_ROMAN);
    console.log(`\n=== 角标等级识别: ${need.length} 条（鱼/特产） ===`);
    for (const it of need) {
      const ck = `${it.src}#${it.seq}`;
      let lv = romanCache[ck];
      if (lv === undefined) {
        lv = await recognizeRoman(it.cropPath);
        if (lv === null) { // 重试一次
          lv = await recognizeRoman(it.cropPath);
        }
        romanCache[ck] = lv;
        saveRomanCache();
        console.log(`  ${it.raw} -> ${lv === null ? "?" : lv + "级"}`);
      }
      if (lv !== null) it.level = lv;
      else warnings.push({ image: it.src, raw: it.raw, warn: "角标等级识别失败" });
    }
  }

  // 占位补图（异色-7级两条）：源图到位后自动裁切插入到 异色-6级之后
  for (const pk of Object.keys(PENDING_PATCHES)) {
    const patch = PENDING_PATCHES[pk];
    await insertPendingItem(allItems, pk, patch);
  }

  const report = { generatedAt: new Date().toISOString(), perImage, warnings, items: allItems.map(({ cropPath, ...r }) => r) };
  fs.writeFileSync(path.resolve(import.meta.dirname, "GOODS_PIPELINE_REPORT.json"), JSON.stringify(report, null, 2));

  if (DRY_RUN || NAMES_ONLY) {
    console.log("[dry-run] 不生成 Excel");
    return;
  }

  // 生成 Excel → 解包 → 注入图标 → 打包
  const wb = buildWorkbook(allItems);
  fs.rmSync(BUILD, { recursive: true, force: true });
  fs.mkdirSync(BUILD, { recursive: true });
  const baseXlsx = "/tmp/goods-base.xlsx";
  XLSX.writeFile(wb, baseXlsx);
  execSync(`cd /tmp && unzip -o -q "${baseXlsx}" -d ${BUILD}`);
  // row 从 2 起（第 1 行表头），H 列图标
  injectDrawings(BUILD, allItems.map((it, k) => ({ ...it, row: k + 2 })));
  fs.rmSync(OUT, { force: true });
  execSync(`python3 ${path.resolve(import.meta.dirname, "zip_dir.py")} ${JSON.stringify(BUILD)} ${JSON.stringify(OUT)}`);
  console.log(`\n输出: ${OUT} (${(fs.statSync(OUT).size / 1024).toFixed(0)}KB)`);
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1].endsWith("goods-pipeline.mjs")) {
  await main();
}
