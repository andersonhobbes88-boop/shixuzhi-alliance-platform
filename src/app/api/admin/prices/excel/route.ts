import {artifactName} from "@/lib/catalog/lookup";
import {currentTiers} from "@/lib/catalog/craft";
import "server-only";
import { planPrices, impact } from "@/lib/catalog/import-plan";
import { preview } from "@/lib/data/import-preview";
import { listEquipment, getMaterialMarkupMap, getRecycleRates } from "@/lib/data/pricing";
import { NextRequest, NextResponse } from "next/server";
import * as XLSX from "xlsx";
import { requirePermission, gateByPolicy } from "@/lib/auth/permissions";
import { getSupabaseClient } from "@/storage/database/supabase-client";
import { listArtifactPrices, listMaterialPrices } from "@/lib/data/pricing";
import { MATERIAL_TIERS } from "@/lib/calc/types";
import { buildStyledWorkbook, sheetToJsonWithHeader } from "@/lib/export-excel";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const MATERIALS = ["木", "铁", "石", "棉", "皮"] as const;

function num(v: unknown): number {
  if (v === null || v === undefined || v === "") return 0;
  const n = typeof v === "number" ? v : Number(String(v).replace(/[,，\s]/g, ""));
  return Number.isFinite(n) ? n : 0;
}

/* ---------------- 导出 ---------------- */

export async function GET(request: NextRequest) {
  try {
    await requirePermission("price");
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message || "无权限" }, { status: 403 });
  }
  try {
    const type = request.nextUrl.searchParams.get("type") === "artifacts" ? "artifacts" : "materials";

    let buf: Buffer;
    if (type === "materials") {
      const rows = await listMaterialPrices();
      const priceMap = new Map(rows.map((r) => [`${r.material}:${r.tier}`, num(r.price)]));
      // 每行一个档位，列为 5 种材料，方便横向维护
      const sheetRows = MATERIAL_TIERS.map((tier) => {
        const row: (string | number)[] = [tier];
        for (const m of MATERIALS) row.push(priceMap.get(`${m}:${tier}`) ?? 0);
        row.push(currentTiers.has(tier) ? "第五版覆盖" : "历史待核");
        return row;
      });
      buf = buildStyledWorkbook([
        {
          sheetName: "原材料价格",
          title: "原材料价格",
          headers: ["档位", ...Array.from(MATERIALS), "第五版覆盖情况"],
          rows: sheetRows,
        },
      ]);
    } else {
      const rows = await listArtifactPrices();
      const sheetRows = rows.map((r) => [
        r.artifact_key,
        r.series ?? "",
        num(r.price_t4),
        num(r.price_t5),
        num(r.price_t6),
        num(r.price_t7),
        num(r.price_t8),
        artifactName(r.artifact_key),
      ]);
      buf = buildStyledWorkbook([
        {
          sheetName: "神器价格",
          title: "神器价格",
          headers: ["神器KEY", "系列", "T4", "T5", "T6", "T7", "T8", "配方神器原名（参考）"],
          rows: sheetRows,
        },
      ]);
    }

    const filename = `${type === "materials" ? "原材料价格" : "神器价格"}-${new Date().toISOString().slice(0, 10)}.xlsx`;
    return new NextResponse(buf as unknown as BodyInit, {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,
      },
    });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "导出失败" }, { status: 500 });
  }
}

/* ---------------- 导入（自动匹配档位/KEY 填写） ---------------- */

export async function POST(request: NextRequest) {
  try {
    await requirePermission("price");
    await gateByPolicy(request, "price.excel");
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message || "无权限" }, { status: 403 });
  }
  try {
    const type = request.nextUrl.searchParams.get("type") === "artifacts" ? "artifacts" : "materials";
    const form = await request.formData();
    const file = form.get("file");
    if (!(file instanceof File)) return NextResponse.json({ error: "请上传 Excel 文件" }, { status: 400 });
    if (file.size > 10*1024*1024) throw new Error("文件上限 10MB");
    const buf = Buffer.from(await file.arrayBuffer());
    const wb = XLSX.read(buf, { type: "buffer" });
    const ws = wb.Sheets[wb.SheetNames[0]];
    if (!ws) return NextResponse.json({ error: "Excel 中没有工作表" }, { status: 400 });
    // 自动定位表头行：兼容导出模板首行大标题与无标题裸表头（sheet_to_json 默认会把标题行当表头导致键名错位）
    const json = sheetToJsonWithHeader(ws, ["档位", "tier", "等级", "T级", "神器KEY", "KEY", "key"]);
    if (json === null) {
      return NextResponse.json(
        { error: "未找到表头行（前 5 行内需含「档位」列或「神器KEY」列；首行大标题会自动跳过）" },
        { status: 400 }
      );
    }
    if (!json.length) return NextResponse.json({ error: "Excel 内容为空" }, { status: 400 });

    const [raw,art,eq,params,rates] = await Promise.all([listMaterialPrices(),listArtifactPrices(),listEquipment(),getMaterialMarkupMap(),getRecycleRates()]);
    const plan=planPrices(type,json,raw,art);
    const effects=impact(plan,raw,art,eq,params,rates.semiRate,rates.rawRate);
    const check=preview(form,[type,raw,art,plan.materials,plan.changedArts],plan.changes,effects,plan.zeros);
    if (check) return check;
    const table = type==="materials" ? "material_prices" : "artifact_prices";
    const updates=type==="materials"?plan.materials:plan.changedArts;
    if (updates.length) {
      const now=new Date().toISOString();
      const {error}=await getSupabaseClient().from(table).upsert(updates.map(r=>({...r,updated_at:now})),{onConflict:type==="materials"?"material,tier":"artifact_key"});
      if (error) throw new Error("写入失败，请核对价格表");
    }
    return NextResponse.json({data:{imported:plan.changes.length,skipped:[]}});
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "导入失败" }, { status: 400 });
  }
}
