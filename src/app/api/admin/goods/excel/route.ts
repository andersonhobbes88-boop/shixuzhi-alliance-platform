import {itemName} from "@/lib/catalog/goods";
import "server-only";
import { preview } from "@/lib/data/import-preview";
import { numberCell, unique } from "@/lib/catalog/import-plan";
import { NextRequest, NextResponse } from "next/server";
import * as XLSX from "xlsx";
import JSZip from "jszip";
import sharp from "sharp";
import { requirePermission, gateByPolicy, writeAuditLog } from "@/lib/auth/permissions";
import {
  listGoods,
  upsertGoodsBatch,
  type GoodsInput,
} from "@/lib/data/goods-admin";
import { buildStyledWorkbook, sheetToJsonWithHeader } from "@/lib/export-excel";
import { parseName } from "@/lib/parse/goods-name";
import { extractDispimgIcons, extractFloatingIcons } from "@/lib/xlsx/dispimg";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const EXPORT_HEADERS = ["序号", "一级分类", "二级分类", "完整名称", "纯名称", "等级", "品质", "来源", "ID", "游戏原名（参考）", "待核"];
const HEADER_KEYS = ["一级分类", "二级分类", "完整名称", "纯名称", "等级", "品质", "来源"];

function num(v: unknown): number {
  if (v === null || v === undefined || v === "") return 0;
  const n = typeof v === "number" ? v : Number(String(v).replace(/[,，\s]/g, ""));
  return Number.isFinite(n) ? n : 0;
}

function str(v: unknown): string {
  return v === null || v === undefined ? "" : String(v).trim();
}

/* 导出物品库（Excel，样式与其他后台导出一致；图标为 data URI 体量大，导出仅含数据列） */
export async function GET() {
  await requirePermission("equipment");
  try {
    const rows = await listGoods();
    const sheetRows = rows.map((g, i) => [
      i + 1,
      g.cat1,
      g.cat2,
      g.raw,
      g.name,
      g.level ?? "",
      g.quality,
      g.source,
      g.id,
      itemName(g.raw).name,
      itemName(g.raw).pending?"待核":"",
    ]);
    const wbBuffer = buildStyledWorkbook([
      { sheetName: "物品库", headers: EXPORT_HEADERS, rows: sheetRows },
    ]);
    const filename = encodeURIComponent("品货库-物品库.xlsx");
    return new NextResponse(new Uint8Array(wbBuffer), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename*=UTF-8''${filename}`,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "导出失败" }, { status: 500 });
  }
}

/* 品货表多为浮动图标（无单元格映射），仅支持「图标」列为 data URI 的表；缺图不阻断导入（merge 模式保留库内原图） */
async function extractIconDataUri(buf: Buffer): Promise<Map<number, string>> {
  const out = new Map<number, string>();
  try {
    const zip = await JSZip.loadAsync(buf);
    let sheetXml = "";
    for (const name of Object.keys(zip.files)) {
      if (/worksheets\/sheet\d+\.xml$/.test(name)) {
        sheetXml = await zip.files[name].async("string");
        break;
      }
    }
    if (!sheetXml) return out;
    for (const m of sheetXml.matchAll(/<c r="H(\d+)"[^>]*>[\s\S]*?<v>(data:image\/(?:png|jpe?g|webp);base64,[^<]{100,})<\/v>/g)) {
      const row = Number(m[1]);
      const uri = m[2];
      try {
        const b64 = uri.split(",")[1] ?? "";
        const raw = Buffer.from(b64, "base64");
        if (!raw.length) continue;
        const small = await sharp(raw).resize(170, 170, { fit: "inside" }).jpeg({ quality: 85 }).toBuffer();
        out.set(row, `data:image/jpeg;base64,${small.toString("base64")}`);
      } catch {
        // 单格图标损坏不阻断
      }
    }
  } catch {
    // 整体解析失败不阻断数据导入
  }
  return out;
}

/* 导入物品库：mode=merge（按 一级分类+二级分类+完整名称 upsert，缺图保留库内原图）/ replace（整库替换） */
export async function POST(request: NextRequest) {
  let admin;
  try {
    admin = await requirePermission("equipment");
    await gateByPolicy(request, "equipment.excel");
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message || "无权限，如需请联系铁铁" }, { status: 403 });
  }
  try {
    const form = await request.formData();
    const file = form.get("file");
    if (!(file instanceof File)) return NextResponse.json({ error: "缺少 Excel 文件" }, { status: 400 });
    const mode = "merge";
    let zeros = 0;
    if (file.size > 10 * 1024 * 1024) return NextResponse.json({ error: "文件过大（上限 10MB）" }, { status: 400 });

    const buf = Buffer.from(await file.arrayBuffer());
    const wb = XLSX.read(buf, { type: "buffer" });
    const sheetName = wb.SheetNames[0];
    const sheet = wb.Sheets[sheetName];
    if (!sheet) return NextResponse.json({ error: "Excel 无工作表" }, { status: 400 });

    // 表头定位：前 5 行内找含关键字段的行（跳过首行大标题）
    const matrix: unknown[][] = XLSX.utils.sheet_to_json(sheet, { header: 1, blankrows: false, defval: "" });
    let headerIdx = -1;
    for (let i = 0; i < Math.min(5, matrix.length); i += 1) {
      const cells = (matrix[i] ?? []).map((c) => str(c));
      if (cells.some((c) => HEADER_KEYS.includes(c))) {
        headerIdx = i;
        break;
      }
    }
    if (headerIdx < 0) {
      return NextResponse.json(
        { error: "未找到表头行（前 5 行内需含「一级分类/二级分类/完整名称」列；首行大标题会自动跳过）" },
        { status: 400 }
      );
    }
    const json = sheetToJsonWithHeader(sheet, HEADER_KEYS);
    if (!json || !json.length) return NextResponse.json({ error: "Excel 内容为空" }, { status: 400 });

    // 图标三级提取：H 列 data URI 单元格 → 品货表浮动图（drawing anchor）→ WPS DISPIMG（cellimages）
    let iconByRow = await extractIconDataUri(buf);
    if (!iconByRow.size) iconByRow = await extractFloatingIcons(buf);
    if (!iconByRow.size) iconByRow = await extractDispimgIcons(buf);
    const firstDataRow = headerIdx + 2;

    // 先收集行，merge 场景回填库内已有图标
    const current = await listGoods();
    const seen = new Set<string>();
    const changes:string[]=[];
    const staged: (GoodsInput & { key: string })[] = [];
    for (let i = 0; i < json.length; i += 1) {
      const r = json[i];
      const raw = str(r["完整名称"] ?? r["raw"]);
      const cat1 = str(r["一级分类"] ?? r["cat1"]);
      const cat2 = str(r["二级分类"] ?? r["cat2"]);
      if (!raw || !cat1 || !cat2) throw new Error("请补齐第 "+(firstDataRow+i)+" 行分类和完整名称");
      unique(seen,JSON.stringify([cat1,cat2,raw]));
      const old=current.find(g=>g.cat1===cat1&&g.cat2===cat2&&g.raw===raw);
      if(str(r.ID)&&numberCell(r.ID,"ID",0,true)!==old?.id) throw new Error(raw+" 的 ID 与名称冲突，请在单件编辑核对");
      const parsed = parseName(raw);
      const name = str(r["纯名称"] ?? r["name"]) || (old ? old.name : parsed.name);
      const quality = str(r["品质"] ?? r["quality"]) || (old ? old.quality : (parsed.variant === "异色" ? "异色" : parsed.quality));
      const levelCell = str(r["等级"] ?? r["level"]);
      const level = levelCell !== "" ? numberCell(levelCell,raw,0,true) : old ? old.level : parsed.level;
      const iconCell = str(r["图标"] ?? r["icon"] ?? r["iconUrl"]);
      const dataUri = /^data:image\/(?:png|jpe?g|webp);base64,/i.test(iconCell) ? iconCell : iconByRow.get(Number(r.__rowNum__??(firstDataRow+i-1))+1) ?? "";
      const source=str(r["来源"] ?? r["source"])||old?.source||"";
      const diff: string[]=[];
      if (old && old.name!==name)diff.push(old.name+" → "+name);
      if (old && old.quality!==quality)diff.push("品质 "+old.quality+" → "+quality);
      if (old?.level && level===0)zeros++;
      if (old && old.level!==level)diff.push("等级 "+(old.level??"空")+" → "+(level??"空"));
      if (old && old.source!==source)diff.push("来源变化");
      if (dataUri && old?.icon_url!==dataUri)diff.push("图标更新");
      if (old && !diff.length) continue;
      changes.push((old?"更新 ":"新增 ")+cat1+" / "+cat2+" / "+raw+"　"+diff.join("，"));
      staged.push({
        cat1,
        cat2,
        raw,
        name,
        level: level ?? null,
        quality,
        iconUrl: dataUri || old?.icon_url || "",
        source,
        sort: old?.sort ?? (num(r["序号"] ?? r["sort"]) || i + 1),
        key: `${cat1}|${cat2}|${raw}`,
      });
    }
    const check=preview(form,[current,staged],changes,[],zeros);
    if(check) return check;
    const result=staged.length?await upsertGoodsBatch(staged):{total:0};
    await writeAuditLog({ admin, action: "goods.import.merge", detail: { ...result, mode }, req: request }).catch(() => {});
    return NextResponse.json({ data: { ...result, mode } });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "导入失败" }, { status: 500 });
  }
}
