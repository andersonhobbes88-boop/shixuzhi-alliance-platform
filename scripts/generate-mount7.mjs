// 生成异色-7级坐骑图标：异色-6级(本体+紫底) → 底色替换为普通-7级底色色相 + 移植 VII 角标
// 原理：聊天补图口径 = 原图标纯像素处理；异色 6/8 级本体图案一致（视觉验证），
//       7 级 = 6 级同图案 + 底色(品质橙黄) + VII 角标（采样自普通-7级，角标样式与异色版一致）
// 用法：node scripts/generate-mount7.mjs
import sharp from "sharp";
import fs from "node:fs";

const CROPS = "/tmp/goods-pipeline-crops";

// ---------- HSL 工具 ----------
function rgb2hsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  let h = 0, s = 0;
  const l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) h = ((g - b) / d + (g < b ? 6 : 0));
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
  }
  return [h, s, l];
}
function hsl2rgb(h, s, l) {
  h = ((h % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  let r = 0, g = 0, b = 0;
  if (h < 60) [r, g, b] = [c, x, 0];
  else if (h < 120) [r, g, b] = [x, c, 0];
  else if (h < 180) [r, g, b] = [0, c, x];
  else if (h < 240) [r, g, b] = [0, x, c];
  else if (h < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)];
}

async function loadRaw(f) {
  const { data, info } = await sharp(f).raw().toBuffer({ resolveWithObject: true });
  return { data, w: info.width, h: info.height, ch: info.channels };
}

// 目标底色色相/饱和：统计全图饱和像素（排除低饱和边框/黑影/高光）的色相众数
function sampleBaseHue(img) {
  const { data, w, h, ch } = img;
  const px = (x, y) => { const i = (y * w + x) * ch; return [data[i], data[i + 1], data[i + 2]]; };
  const buckets = {};
  let sSum = 0, n = 0;
  for (let y = 15; y < 155; y += 2) {
    for (let x = 15; x < 155; x += 2) {
      const [r, g, b] = px(x, y);
      const [hh, s, l] = rgb2hsl(r, g, b);
      if (s < 0.35 || l < 0.08 || l > 0.8) continue;
      const key = Math.round(hh / 12) * 12;
      buckets[key] = (buckets[key] || 0) + 1;
      sSum += s; n++;
    }
  }
  const top = Object.entries(buckets).sort((a, b) => b[1] - a[1])[0];
  return [Number(top[0]), sSum / Math.max(1, n)];
}

// flood fill：HSL 判定（底色为连通纯色区，主体有轮廓分界），角标区强制排除
function floodBase(img, seeds, refH, opts = {}) {
  const { w, h, ch } = img;
  const dH = opts.dH ?? 26, dS = opts.dS ?? 0.3, dL = opts.dL ?? 0.18;
  const hsl = new Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * ch;
      hsl[y * w + x] = rgb2hsl(img.data[i], img.data[i + 1], img.data[i + 2]);
    }
  }
  const seedHsl = seeds.map(([x, y]) => hsl[y * w + x]);
  const mask = new Uint8Array(w * h);
  const q = [];
  for (const [x, y] of seeds) {
    mask[y * w + x] = 1; q.push([x, y]);
  }
  while (q.length) {
    const [x, y] = q.pop();
    const [hh, ss, ll] = hsl[y * w + x];
    let ok = false;
    for (const [sh, sS, sL] of seedHsl) {
      const dh = Math.min(Math.abs(hh - sh), 360 - Math.abs(hh - sh));
      if (dh < dH && Math.abs(ss - sS) < dS && Math.abs(ll - sL) < dL) { ok = true; break; }
    }
    if (!ok) continue;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      if (nx < 70 && ny < 70) continue;               // 角标区排除
      if (!mask[ny * w + nx]) { mask[ny * w + nx] = 1; q.push([nx, ny]); }
    }
  }
  // 边框保护：外沿 11px 环强制清除
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (x < 11 || y < 11 || x >= w - 11 || y >= h - 11) mask[y * w + x] = 0;
    }
  }
  return mask;
}

async function genMount7({ six, seven, out }) {
  const src = await loadRaw(`${CROPS}/${six}`);
  const ref = await loadRaw(`${CROPS}/${seven}`);
  const [tH, tS] = sampleBaseHue(ref);           // 目标底色色相/饱和（普通7级橙黄）
  console.log(`${six}: 目标底色 H=${tH.toFixed(0)} S=${tS.toFixed(2)}`);

  // 种子：内底色带上的确定位置（剖面实测 y=85 行 x20~50 为紫底；避开边框与角标）
  const seeds = [[30, 85], [140, 85], [85, 140], [120, 30], [30, 140], [140, 140]];
  const mask = floodBase(src, seeds, tH);
  let n = 0;
  for (let i = 0; i < mask.length; i++) n += mask[i];
  console.log(`  flood fill 蒙版: ${n} px (${((n / (src.w * src.h)) * 100).toFixed(1)}%)`);
  if (n < 1500) throw new Error(`${six}: 底色蒙版过小 (${n})，种子/阈值需调整`);

  // 底色替换：蒙版内 H→tH, S→max(tS, 原S*0.85), L 保持（保留底色明暗渐变）
  for (let y = 0; y < src.h; y++) {
    for (let x = 0; x < src.w; x++) {
      if (!mask[y * src.w + x]) continue;
      const i = (y * src.w + x) * src.ch;
      const [h, s, l] = rgb2hsl(src.data[i], src.data[i + 1], src.data[i + 2]);
      const [r, g, b] = hsl2rgb(tH, Math.min(1, Math.max(tS * 0.9, s * 0.85)), l);
      src.data[i] = r; src.data[i + 1] = g; src.data[i + 2] = b;
    }
  }

  // 角标移植：普通7级左上角标块 (6,6)-(68,68) 整块覆盖
  const B = 62, OX = 6, OY = 6;
  for (let y = 0; y < B; y++) {
    for (let x = 0; x < B; x++) {
      const si = ((OY + y) * ref.w + (OX + x)) * ref.ch;
      const di = ((OY + y) * src.w + (OX + x)) * src.ch;
      src.data[di] = ref.data[si];
      src.data[di + 1] = ref.data[si + 1];
      src.data[di + 2] = ref.data[si + 2];
      if (src.ch === 4) src.data[di + 3] = 255;
    }
  }

  await sharp(Buffer.from(src.data), { raw: { width: src.w, height: src.h, channels: src.ch } })
    .jpeg({ quality: 92 })
    .toFile(out);
  console.log(`  → ${out}`);
}

(async () => {
  fs.mkdirSync(CROPS, { recursive: true });
  await genMount7({ six: "g_193.jpg", seven: "g_164.jpg", out: `${CROPS}/g_patch_负重坐骑.jpg` });   // 异色-7级巨齿野猪
  await genMount7({ six: "g_222.jpg", seven: "g_208.jpg", out: `${CROPS}/g_patch_速度坐骑.jpg` });   // 异色-7级吞天狼王
})();
