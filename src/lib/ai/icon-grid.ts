// 仅在浏览器处理 RGBA。特征与本地 20261212 图标对照和仓库校准共用通道顺序及遮罩。
export type Label = [string, number | null, number | null];
export type Choice = { label: Label; score: number };
export type Tile = { status: "空格" | "未知" | "待核" | "较强"; choices: Choice[]; shadow: boolean; quantity: number | null };
export type Layout = { left: number; top: number; width: number; height: number; rows: number; cols: number; gap: number };
export type Box = { x: number; y: number; side: number };

// 选区边界为左上格外沿至右下格外沿。间隔以格子边长的百分比计。
export function boxesFor(g: Layout, w: number, h: number): Box[] {
  const { left, top, width, height, rows, cols, gap } = g;
  if (![left, top, width, height, rows, cols, gap].every(Number.isFinite) ||
      !Number.isInteger(rows) || !Number.isInteger(cols) || rows < 1 || rows > 16 || cols < 1 || cols > 10 ||
      rows * cols > 80 || gap < 0 || gap > 40 || left < 0 || top < 0 || left + width > w || top + height > h)
    throw Error("请框住完整格子，每次最多 80 格");
  const a = width / (cols + (cols - 1) * gap / 100);
  const b = height / (rows + (rows - 1) * gap / 100);
  if (Math.min(a, b) < 36 || Math.abs(a / b - 1) > 0.15) throw Error("请核对行列数，格子需接近正方形且边长至少 36 像素");
  const side = Math.min(a, b);
  return Array.from({ length: rows * cols }, (_, i) => ({
    x: left + (i % cols) * a * (1 + gap / 100) + (a - side) / 2,
    y: top + Math.floor(i / cols) * b * (1 + gap / 100) + (b - side) / 2,
    side,
  }));
}

const N = 843, SMALL = 147, DIGIT = 176;
type Pixels = Uint8ClampedArray | Uint8Array | Float32Array;
type Index = { meta: Uint8Array; red: Float32Array; edge: Float32Array; labels: Label[]; fine: Float32Array; coarse: Float32Array; digits: Float32Array };

function normalize(a: Float32Array, start: number, end: number) {
  let mean = 0, sum = 0;
  for (let i = start; i < end; i++) mean += a[i];
  mean /= (end - start);
  for (let i = start; i < end; i++) { a[i] -= mean; sum += a[i] ** 2; }
  const k = 1 / (Math.sqrt(sum) + 1e-6);
  for (let i = start; i < end; i++) a[i] *= k;
}
function prep(f: Float32Array, c: Float32Array, i: number) {
  const p = i * N, q = i * SMALL;
  normalize(f, p, p + 588);
  normalize(f, p + 588, p + 663);
  normalize(f, p + 663, p + N);
  for (let y = 0; y < 7; y++) for (let x = 0; x < 21; x++) {
    const a = p + y * 84 + Math.floor(x / 3) * 6 + x % 3;
    c[q + y * 21 + x] = f[a] + f[a + 3] + f[a + 42] + f[a + 45];
  }
  normalize(c, q, q + SMALL);
}
export function readBank(bytes: Uint8Array): Index {
  const len = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0, true);
  const head = JSON.parse(new TextDecoder().decode(bytes.subarray(4, len + 4)));
  const labels: Label[] = head.labels;
  if (head.format !== 2 || !Array.isArray(labels) || len + 4 + (N + RED + EDGE + 4) * labels.length + 10 * DIGIT !== bytes.length)
    throw Error("图标库版本不匹配");
  const fine = Float32Array.from(new Int8Array(bytes.buffer, bytes.byteOffset + 4 + len, labels.length * N));
  const coarse = new Float32Array(SMALL * labels.length);
  for (let i = 0; i < labels.length; i++) prep(fine, coarse, i);
  const digits = Float32Array.from(bytes.subarray(-10 * DIGIT));
  for (let i = 0; i < 10; i++) normalize(digits, i * DIGIT, i * DIGIT + DIGIT);
  const count = labels.length;
  const red = Float32Array.from(new Int8Array(bytes.buffer, bytes.byteOffset + 4 + len + count * N, count * RED));
  const edge = Float32Array.from(new Int8Array(bytes.buffer, bytes.byteOffset + 4 + len + count * (N + RED), count * EDGE));
  const meta = bytes.subarray(4 + len + count * (N + RED + EDGE), -10 * DIGIT);
  for (let i = 0; i < count; i++) {
    normalize(red, i * RED, (i + 1) * RED);
    normalize(edge, i * EDGE, (i + 1) * EDGE);
  }
  return { labels, fine, coarse, digits, red, edge, meta };
}

// 面积采样，输入为 RGBA 或 BGR，输出为 BGR。缩放时保留细小的角标。
function sample(src: Pixels, stride: number, channels: 3 | 4, x: number, y: number, w: number, h: number, dw: number, dh: number) {
  const dst = new Float32Array(dw * dh * 3);
  const sw = w / dw, sh = h / dh;
  for (let j = 0; j < dh; j++) for (let i = 0; i < dw; i++) {
    const l = x + i * sw, t = y + j * sh, p = (j * dw + i) * 3;
    for (let r = Math.floor(t); r < Math.min(y + h, t + sh); r++)
      for (let c = Math.floor(l); c < Math.min(x + w, l + sw); c++) {
        const weight = (Math.min(l + sw, c + 1) - Math.max(l, c)) *
          (Math.min(t + sh, r + 1) - Math.max(t, r)) / (sw * sh);
        const k = (r * stride + c) * channels;
        for (let z = 0; z < 3; z++) dst[p + z] += weight * src[k + (channels === 4 ? 2 - z : z)];
      }
  }
  return dst;
}

// 仅图标中心大面积偏红的参考项容许红通道补偿。压暗和红色遮罩分开处理。
const RED = 361, EDGE = 324;
function outline(a: Float32Array) {
  const w = 28, h = 27, d = new Float32Array(w * h);
  const kernel = Array.from({ length: 7 }, (_, i) => Math.exp(-((i - 3) ** 2) / (2 * 1.6 ** 2)));
  const sum = kernel.reduce((n, v) => n + v, 0);
  const reflect = (x: number, len: number) => x < 0 ? -x : x >= len ? 2 * len - x - 2 : x;
  const red = (x: number, y: number) => a[((y + 2) * 32 + x + 2) * 3 + 2];
  for (let y = 0; y < 21; y++) for (let x = 0; x < w; x++) {
    if ((y < 7 && x < 7) || (y < 5 && x >= 21)) continue;
    let local = 0;
    for (let j = 0; j < 7; j++) for (let i = 0; i < 7; i++)
      local += kernel[j] * kernel[i] * red(reflect(x + i - 3, w), reflect(y + j - 3, h));
    d[y * w + x] = red(x, y) - local / (sum * sum);
  }
  const rgb = Float32Array.from({ length: d.length * 3 }, (_, i) => d[Math.floor(i / 3)]);
  const edge = sample(rgb, w, 3, 0, 0, w, h, 18, 18).filter((_, i) => i % 3 === 0);
  normalize(edge, 0, EDGE);
  return edge;
}
function detail(a: Float32Array) {
  const edge = outline(a), red = new Float32Array(RED);
  const badge = sample(a, 32, 3, 1, 1, 7, 7, 1, 1);
  const im = a.slice();
  for (let y = 1; y < 30; y++) for (let x = 2; x < 30; x++)
    if ((x >= 22 && y >= 23) || (x >= 24 && y < 6)) im[(y * 32 + x) * 3 + 2] = 0;
  const body = sample(im, 32, 3, 2, 1, 28, 29, 19, 19);
  for (let i = 0; i < RED; i++) red[i] = Math.round(body[i * 3 + 2]);
  normalize(red, 0, RED);
  return { red, badge, edge };
}

function feature(rgba: Pixels, side: number, trim: number, gain: number) {
  const a = sample(rgba, side, 4, trim, trim, side - 2 * trim, side - 2 * trim, 32, 32);
  for (let i = 0; i < a.length; i++) a[i] = Math.min(255, Math.round(a[i] * gain));
  const parts = detail(a);
  const f = new Float32Array(N), c = new Float32Array(SMALL);
  f.set(sample(a, 32, 3, 0, 0, 10, 10, 5, 5), 588);
  f.set(sample(a, 32, 3, 0, 23, 23, 9, 12, 5), 663);
  for (let y = 2; y < 29; y++) for (let x = 2; x < 30; x++) {
    if ((x >= 22 && y >= 22) || (x >= 24 && y < 7)) a.fill(0, (y * 32 + x) * 3, (y * 32 + x + 1) * 3);
  }
  f.set(sample(a, 32, 3, 2, 2, 28, 27, 14, 14));
  prep(f, c, 0);
  return { f, c, ...parts };
}
function dot(f: Float32Array, samples: Float32Array, offset: number, from: number, to: number) {
  let v = 0;
  for (let j = from; j < to; j++) v += f[j] * samples[offset + j];
  return v;
}

function readStack(src: Pixels, templates: Float32Array, gain: number): number | null {
  // 数字在描边圆底内居中。逐个试排 1 至 3 位，比较字形和未覆盖的亮笔画。
  const ink = new Float32Array(46 * 26);
  for (let y = 0; y < 26; y++) for (let x = 0; x < 46; x++) {
    const p = ((72 + y) * 102 + x + 56) * 4;
    ink[y * 46 + x] = Math.max(0, Math.min(1, (Math.min(src[p], src[p + 1], src[p + 2]) * gain - 100) / 135));
  }
  let score = -1, answer = 0;
  const cut = new Float32Array(DIGIT);
  for (let length = 1; length <= 3; length++) {
    for (let dx = -3; dx <= 3; dx++) for (let dy = -3; dy <= 3; dy++) {
      let total = 0, value = 0;
      for (let k = 0; k < length; k++) {
        const x0 = Math.round(27 + dx + (k - (length - 1) / 2) * 10.6) - 5;
        let mass = 0;
        for (let y = 0; y < 16; y++) for (let x = 0; x < 11; x++) {
          const col = x + x0;
          const val = col < 46 ? ink[(5 + dy + y) * 46 + col] : 0;
          cut[y * 11 + x] = val;
          mass += val;
        }
        if (mass < 14 || mass > 116) { total = -10; break; }
        normalize(cut, 0, DIGIT);
        let first = -1, second = -1, digit = -1;
        for (let d = 0; d < 10; d++) {
          const v = dot(cut, templates, d * DIGIT, 0, DIGIT);
          if (v > first) { second = first; first = v; digit = d; }
          else if (v > second) second = v;
        }
        if (first < 0.64 || first - second < 0.025 || (k === 0 && digit === 0)) { total = -10; break; }
        value = 10 * value + digit;
        total += first;
      }
      if (total <= 0) continue;
      let extra = 0;
      for (let y = 7; y <= 19; y++) for (let x = 11; x < 43; x++)
        if (Math.abs(x - 27 - dx) > length * 5.3 + 1) extra += ink[y * 46 + x];
      const v = total / length - Math.min(0.5, extra / 85);
      if (v > score) { score = v; answer = value; }
    }
  }
  return score >= 0.73 && answer > 0 && answer <= 999 ? answer : null;
}

export function inspectTile(index: Index, rgba: Pixels, side = 102): Tile {
  if (side < 32 || side > 512 || side ** 2 * 4 !== rgba.length) throw Error("请先将图标裁成正方形");
  const histogram = new Uint32Array(256);
  for (let i = 0; i < rgba.length; i += 4) histogram[Math.max(rgba[i], rgba[i + 1], rgba[i + 2])]++;
  let hi = 255, count = 0;
  while (hi > 0 && (count += histogram[hi]) < side ** 2 * 0.01) hi--;
  if (hi < 55) return { status: "空格", shadow: false, quantity: null, choices: [] };
  const shadow = hi <= 165;
  const gain = shadow ? 1.74 : 1;
  const quantity = side === 102 ? readStack(rgba, index.digits, gain) : null;
  const { labels, fine, coarse } = index;
  const ranks = new Float32Array(labels.length);
  const ids = Uint32Array.from(labels, (_, i) => i);
  const best = new Map<string, Choice>();
  for (const trim of side === 32 ? [0] : [0, 2, 5]) {
    const { f, c, edge, red, badge } = feature(rgba, side, trim, gain);
    for (let i = 0; i < ids.length; i++) {
      const similarity = dot(c, coarse, i * SMALL, 0, SMALL);
      const r = index.meta[i * 4] === 2 ? dot(red, index.red, i * RED, 0, RED) - .005 : -1;
      const edges = dot(edge, index.edge, i * EDGE, 0, EDGE);
      ranks[i] = .65 * Math.max(similarity, r) + .35 * edges;
    }
    ids.sort((a, b) => ranks[b] - ranks[a]);
    for (let i = 0; i < Math.min(ids.length, 160); i++) {
      const id = ids[i], p = id * N;
      const body = dot(f, fine, p, 0, 588), corner = dot(f, fine, p, 588, 663), gems = dot(f, fine, p, 663, N);
      let color = (body * .88 ** 2 + corner * .25 ** 2 + gems * .4 ** 2) / (.88 ** 2 + .25 ** 2 + .4 ** 2);
      const mode = index.meta[id * 4];
      if (mode === 2) {
        const mono = dot(red, index.red, id * RED, 0, RED);
        color = Math.max(color, (.78 ** 2 * mono + .32 ** 2 * corner + .46 ** 2 * gems) /
          (.78 ** 2 + .32 ** 2 + .46 ** 2) - .005);
      }
      if (mode) for (let j = 0; j < 3; j++) {
        const diff = Math.abs(badge[j] - index.meta[id * 4 + 1 + j]);
        color -= Math.min(100, Math.max(diff - 16, 0)) * .0035;
      }
      const contour = dot(edge, index.edge, id * EDGE, 0, EDGE);
      // 仓库原型已由悬停名称核验，但没有绝对徽章均色。近似形状再看左上与底边。
      const score = mode ? color * .70 + contour * .30
        : body * .56 + corner * .13 + gems * .18 + contour * .13 - .018;
      const label = labels[id], key = JSON.stringify(label);
      if ((best.get(key)?.score ?? -2) < score) best.set(key, { label, score });
    }
  }
  const choices = [...best.values()].sort((a, b) => b.score - a.score).slice(0, 3);
  const top = choices[0]?.score ?? -1, gap = top - (choices[1]?.score ?? 0);
  const status = top < 0.65 ? "未知" : top >= 0.87 && gap >= 0.025 ? "较强" : "待核";
  return { status, shadow, choices, quantity };
}
