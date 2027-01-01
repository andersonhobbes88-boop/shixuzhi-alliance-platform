/**
 * 广告位规格清单（基于 IAB 标准横幅尺寸 + 本站布局定制）
 *
 * 后台「广告位」上传图片时，前端会按此表校验：
 * 不再强制像素与推荐尺寸完全一致，只要满足
 *   1) 方向（横图 / 竖图）正确；
 *   2) 宽高比 w/h 落在 [ratioMin, ratioMax] 区间（允许小幅偏差）；
 *   3) 宽高均不超过 maxWidth / maxHeight（过大的图前台会等比缩小展示）；
 *   4) 文件大小 ≤ maxKB。
 * 即「等比例上传」：同比例的高清大图也可上传，前台按容器等比缩放，不裁剪。
 */

export type AdSlotKey = "calculator" | "cart" | "float";

export interface AdSize {
  w: number;
  h: number;
}

export interface AdSlotSpec {
  key: AdSlotKey;
  label: string;
  description: string;
  /** 推荐尺寸（仅作参考，命中最佳；不强制像素完全一致） */
  recommended: AdSize[];
  /** 允许的宽高比下限（w/h），含少量容差 */
  ratioMin: number;
  /** 允许的宽高比上限（w/h） */
  ratioMax: number;
  /** 所需图片方向：landscape 横图（宽≥高）/ portrait 竖图（高≥宽）/ any 任意 */
  orientation: "landscape" | "portrait" | "any";
  /** 最大允许宽度（超过则拒绝；同比例大图在该尺寸内即可） */
  maxWidth: number;
  /** 最大允许高度 */
  maxHeight: number;
  /** 文件大小上限（KB） */
  maxKB: number;
  /** 展示范围（渲染容器约束） */
  previewHint: string;
}

export const AD_SLOT_SPECS: AdSlotSpec[] = [
  {
    key: "calculator",
    label: "内容区 · 中矩形",
    description: "内容区右下角横向中矩形，固定 300×250（Medium Rectangle 1.2:1），嵌于右侧不遮正文",
    recommended: [
      { w: 300, h: 250 },
    ],
    // 固定比例 300×250 = 1.2:1，允许 ±4% 容差（同比例高清大图可传，前台等比缩放）
    ratioMin: 1.15,
    ratioMax: 1.25,
    orientation: "landscape",
    maxWidth: 1200,
    maxHeight: 1000,
    maxKB: 400,
    previewHint: "固定 300×250（1.2:1），右侧中矩形，等比缩放不裁剪",
  },
  {
    key: "cart",
    label: "内容区 · 顶部通栏",
    description: "内容区顶部全宽通栏，固定 728×90（Leaderboard 亘长条 8:1），高度极小铺顶部不压正文",
    recommended: [
      { w: 728, h: 90 },
    ],
    // 固定比例 728×90 ≈ 8.09:1，允许 ±5% 容差
    ratioMin: 7.7,
    ratioMax: 8.5,
    orientation: "landscape",
    maxWidth: 2000,
    maxHeight: 260,
    maxKB: 400,
    previewHint: "固定 728×90（8:1），顶部通栏，等比缩放不裁剪",
  },
  {
    key: "float",
    label: "全局 · 右下浮窗",
    description: "页面右下角悬浮窗，固定 240×400（3:5 竖版），宽度适中不遮核心功能",
    recommended: [
      { w: 240, h: 400 },
    ],
    // 固定比例 240×400 = 0.6:1，允许 ±5% 容差
    ratioMin: 0.57,
    ratioMax: 0.63,
    orientation: "portrait",
    maxWidth: 640,
    maxHeight: 1066,
    maxKB: 400,
    previewHint: "固定 240×400（3:5），竖浮窗，桌面≤320×420·移动≤76vw×46vh，等比缩放",
  },
];

export function getSlotSpec(key: string): AdSlotSpec | undefined {
  return AD_SLOT_SPECS.find((s) => s.key === key);
}

/** 固定推荐尺寸（单一）的人类可读文案 */
export function recommendedText(spec: AdSlotSpec): string {
  return spec.recommended.map((a) => `${a.w}×${a.h}`).join(" / ");
}

/** 固定宽高比的人类可读文案 */
export function ratioText(spec: AdSlotSpec): string {
  const fmt = (n: number) => (Math.abs(n - Math.round(n)) < 0.06 ? String(Math.round(n)) : n.toFixed(2));
  return `${fmt(spec.ratioMin)}:1 ~ ${fmt(spec.ratioMax)}:1（宽/高）`;
}

/** 固定比例的直观文案（如 8:1）：由唯一推荐尺寸化简，宽:高取整 */
export function fixedRatioText(spec: AdSlotSpec): string {
  const a = spec.recommended[0];
  if (!a || !a.w || !a.h) return ratioText(spec);
  // 等比化简得到最简整数比
  let x = a.w;
  let y = a.h;
  const g = gcd(x, y);
  x /= g;
  y /= g;
  // 特大整数（如 8）直接展示，避免 728:90 这种复杂形式
  const sx = x >= 1 && x <= 20 ? String(x) : ((a.w / a.h).toFixed(1));
  const sy = y >= 1 && y <= 20 ? String(y) : "1";
  return `${sx}:${sy}`;
}
function gcd(a: number, b: number): number {
  while (b) {
    const t = a % b;
    a = b;
    b = t;
  }
  return a || 1;
}

/**
 * 校验某尺寸是否符合某广告位（等比例规则）：
 * 方向正确 + 宽高比在允许区间 + 不超最大尺寸。
 */
export function validateAdSize(
  key: string,
  w: number,
  h: number
): { ok: boolean; msg?: string } {
  const spec = getSlotSpec(key);
  if (!spec) return { ok: true };
  if (!w || !h || w <= 0 || h <= 0) {
    return { ok: false, msg: `【${spec.label}】图片尺寸读取失败，请重新选择图片` };
  }
  // 方向
  if (spec.orientation === "landscape" && w < h) {
    return { ok: false, msg: `【${spec.label}】请使用横图（宽≥高），当前 ${w}×${h}` };
  }
  if (spec.orientation === "portrait" && w > h) {
    return { ok: false, msg: `【${spec.label}】请使用竖图（高≥宽），当前 ${w}×${h}` };
  }
  // 最大尺寸
  if (w > spec.maxWidth || h > spec.maxHeight) {
    return {
      ok: false,
      msg: `【${spec.label}】尺寸需 ≤ ${spec.maxWidth}×${spec.maxHeight}，当前 ${w}×${h}`,
    };
  }
  // 宽高比（加 2% 容差，避免四舍五入误判）
  const tol = 1.02;
  const r = w / h;
  if (r < spec.ratioMin / tol || r > spec.ratioMax * tol) {
    return {
      ok: false,
      msg: `【${spec.label}】图片比例需在 ${ratioText(spec)}（参考 ${recommendedText(spec)}），当前 ${w}×${h}`,
    };
  }
  return { ok: true };
}
