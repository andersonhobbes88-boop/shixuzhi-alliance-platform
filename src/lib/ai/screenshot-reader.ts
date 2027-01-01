// 仅解析模型返回的字段。拒绝小数截断、缺值补零、任意去逗号和从残缺 JSON 中局部取数。
export function cleanField(v: unknown) {
  return typeof v === "string" ? v.normalize("NFKC").trim() : "";
}
export function integer(v: unknown, min: number, max = Number.MAX_SAFE_INTEGER): number | null {
  let n: number;
  if (typeof v === "number") n = v;
  else {
    const s = cleanField(v);
    if (!/^(?:0|[1-9]\d*|[1-9]\d{0,2}(?:,\d{3})+)$/.test(s)) return null;
    n = Number(s.replaceAll(",", ""));
  }
  return Number.isSafeInteger(n) && n >= min && n <= max ? n : null;
}
export function level(v: unknown) {
  const s = cleanField(v).toUpperCase().replace(/^(?:等级\s*|T)/, "");
  const roman = ["", "I", "II", "III", "IV", "V", "VI", "VII", "VIII"].indexOf(s);
  return roman > 0 ? roman : integer(s || v, 1, 8);
}
export function minor(v: unknown) {
  const s = cleanField(v).replace(/^(?:附魔等级\s*|\+)/, "");
  return integer(s || v, 0, 4);
}
export type OcrRow = Record<string, unknown>;
export function record(v: unknown): OcrRow {
  return v && typeof v === "object" && !Array.isArray(v) ? v as OcrRow : {};
}
export function envelope(text: string): { head: OcrRow; rows: unknown[]; ok: boolean } {
  const src = text.trim().replace(/^｛/, "{").replace(/｝$/, "}").replace(/^【\s*识别结果\s*】/, "").trim();
  const block = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(src);
  try {
    const obj: unknown = JSON.parse(block?.[1] ?? src);
    const head = record(obj);
    const rows = Array.isArray(obj) ? obj : head.items;
    if (Array.isArray(rows) && rows.length <= 500) return { head, rows, ok: true };
  } catch { /* 调用方按图提示，失败不进缓存 */ }
  return { head: {}, rows: [], ok: false };
}

export function uncertain(row: OcrRow) {
  return row.uncertain === true || cleanField(row.uncertain).toLowerCase() === "true" ||
    row.needsReview === true || row.occluded === true;
}

/** 将新图前缀与已有序列尾部核对。允许横向裁切少量格子，但不消耗任意位置的同名堆。 */
export function orderedOverlap(old: string[], keys: string[], min = 3, skip = 2) {
  let start = 0, length = 0;
  for (let a = 0; a <= Math.min(skip, keys.length - min); a++) {
    for (let b = Math.max(0, old.length - 2 * keys.length); b <= old.length - min; b++) {
      if (keys[a] !== old[b]) continue;
      let cursor = b, matched = 0, gaps = 0;
      const distinct = new Set<string>();
      for (let j = a; j < keys.length && cursor < old.length; j++) {
        if (!keys[j] || keys[j].startsWith("\u0000")) break;
        if (old[cursor] !== keys[j]) {
          if (old[cursor + 1] !== keys[j]) break;
          cursor++; gaps++;
        }
        distinct.add(keys[j]);
        cursor++; matched++;
        if (matched >= min && matched > length && distinct.size >= 2 &&
            gaps <= Math.ceil(matched / 4) && (cursor === old.length || (gaps && cursor === old.length - 1))) {
          start = a; length = matched;
        }
      }
    }
  }
  return { start, length };
}
