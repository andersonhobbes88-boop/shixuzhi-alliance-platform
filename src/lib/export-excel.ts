import XLSX from "xlsx-js-style";
import type { WorkSheet } from "xlsx";

/** 主题色——参考全站「鎏金 HUD / 深夜金库」黑夜配色 */
const THEME = {
  headerBg: "2A2419", // ink 深金墨
  headerFg: "F6F3EC", // bg 晨金纸
  accentBg: "A8802E", // 鎏金主色
  accentFg: "FFFDF8",
  bodyFg: "2A2419",
  altBg: "F6F3EC",
  border: "E4DDCC",
  mutedFg: "8A8271",
};

interface ExportSheet {
  sheetName: string;
  /** 可选标题行（如「原材料价格」全屏标题，合并整行） */
  title?: string;
  headers: string[];
  rows: (string | number)[][];
}

/**
 * 生成全站统一的、带样式的 Excel 工作簿（黑夜鎏金配色）。
 * 提供：标题行（鎏金沙底）+ 表头（深金墨底+浅色字）+ 斑马纹 + 细边框 + 冻结表头 + 自动列宽。
 */
export function buildStyledWorkbook(sheets: ExportSheet[]): Buffer {
  const wb = XLSX.utils.book_new();

  for (const { sheetName, title, headers, rows } of sheets) {
    const aoa: (string | number)[][] = [];
    const sheet: Record<string, unknown> = {};
    const ncols = headers.length;
    if (title) aoa.push([title]);
    aoa.push(headers);
    for (const r of rows) aoa.push(r);

    const ws = XLSX.utils.aoa_to_sheet(aoa);
    ws["!cols"] = computeColWidths(headers, rows);

    // 单元格样式
    const hasTitle = !!title;
    const rowsTotal = aoa.length;
    for (let R = 0; R < rowsTotal; R++) {
      for (let C = 0; C < ncols; C++) {
        const key = XLSX.utils.encode_cell({ r: R, c: C });
        const cell = ws[key] as XLSX.CellObject & { s?: XLSX.CellStyle };
        if (!cell) continue;
        if (hasTitle && R === 0) {
          // 标题行：鎏金沙底 + 白字加粗，合并整行
          cell.s = { fill: { patternType: "solid", fgColor: { rgb: THEME.accentBg } }, font: { bold: true, color: { rgb: THEME.accentFg }, sz: 13 }, alignment: { horizontal: "center", vertical: "center" } };
        } else if (R === (hasTitle ? 1 : 0)) {
          // 表头：深金墨底 + 浅色字
          cell.s = { fill: { patternType: "solid", fgColor: { rgb: THEME.headerBg } }, font: { bold: true, color: { rgb: THEME.headerFg }, sz: 11 }, alignment: { horizontal: "center", vertical: "center" } };
        } else {
          // 数据行：斑马纹 + 细边框，数值右对齐
          const isNum = typeof cell.v === "number";
          cell.s = {
            fill: { patternType: "solid", fgColor: { rgb: R % 2 === 0 ? THEME.altBg : "FFFFFF" } },
            font: { color: { rgb: THEME.bodyFg }, sz: 10 },
            alignment: { horizontal: isNum ? "right" : "left", vertical: "center" },
            border: { top: { style: "thin", color: { rgb: THEME.border } }, bottom: { style: "thin", color: { rgb: THEME.border } }, left: { style: "thin", color: { rgb: THEME.border } }, right: { style: "thin", color: { rgb: THEME.border } } },
          };
        }
      }
    }
    if (hasTitle) {
      const range: XLSX.Range = { s: { r: 0, c: 0 }, e: { r: 0, c: ncols - 1 } };
      ws["!merges"] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: ncols - 1 } }];
    }
    // 行高：标题/表头加高
    ws["!rows"] = Array(rowsTotal).fill(undefined);
    if (hasTitle) (ws["!rows"] as unknown as { hpx?: number }[])[0] = { hpx: 26 };
    (ws["!rows"] as unknown as { hpx?: number }[])[hasTitle ? 1 : 0] = { hpx: 22 };

    XLSX.utils.book_append_sheet(wb, ws, sheetName);
  }

  return XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
}

function computeColWidths(headers: string[], rows: (string | number)[][]): { wch: number }[] {
  const widths = headers.map((h, i) => {
    let w = String(h).length;
    for (const r of rows) {
      const v = r[i];
      const len = v === null || v === undefined ? 0 : String(v).length;
      if (len > w) w = len;
    }
    return Math.min(Math.max(w + 4, 8), 60);
  });
  return widths.map((wch) => ({ wch }));
}

/**
 * 导入辅助：自动定位表头行并映射为对象数组。
 * 兼容两种格式：本库导出模板（首行大标题 + 第二行表头）与无标题裸表头——
 * 在前 5 行内寻找含任一 headerKeys 的行作为表头行，其后均为数据行。
 * 返回 null = 未找到表头行；[] = 表头后无数据。
 */
export function sheetToJsonWithHeader(
  ws: WorkSheet,
  headerKeys: string[]
): Array<Record<string, unknown>> | null {
  const grid = XLSX.utils.sheet_to_json<unknown[]>(ws as never, { header: 1, defval: "" });
  let headerIdx = -1;
  for (let i = 0; i < Math.min(grid.length, 5); i++) {
    const cells = (grid[i] ?? []).map((c) => String(c ?? "").trim());
    if (cells.some((c) => headerKeys.includes(c))) {
      headerIdx = i;
      break;
    }
  }
  if (headerIdx < 0) return null;
  const headers = (grid[headerIdx] ?? []).map((c) => String(c ?? "").trim());
  const columns=headers.filter(Boolean);
  if (new Set(columns).size !== columns.length) throw new Error("表头重复，请核对列名");
  return grid.slice(headerIdx + 1).map((r,index) => {
    const o: Record<string, unknown> = {};
    headers.forEach((h, i) => {
      if (h) o[h] = r[i];
    });
    Object.defineProperty(o,"__rowNum__",{value:headerIdx+1+index});
    return o;
  }).filter(row=>Object.values(row).some(v=>String(v??"").trim()));
}
