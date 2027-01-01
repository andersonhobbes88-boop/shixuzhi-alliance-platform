import {standardName} from "@/lib/catalog/lookup";
import "server-only";
import { preview } from "@/lib/data/import-preview";
import { numberCell, unique } from "@/lib/catalog/import-plan";
import { NextRequest, NextResponse } from "next/server";
import * as XLSX from "xlsx";
import { requirePermission, gateByPolicy, writeAuditLog } from "@/lib/auth/permissions";
import { listEquipment } from "@/lib/data/pricing";
import { upsertEquipmentByKey, type EquipmentInput } from "@/lib/data/equipment-admin";
import { buildStyledWorkbook, sheetToJsonWithHeader } from "@/lib/export-excel";
import { extractDispimgIcons } from "@/lib/xlsx/dispimg";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

async function ensureEquipmentAdmin(request?: NextRequest, withGate = false) {
  const admin = await requirePermission("equipment");
  if (withGate && request) await gateByPolicy(request, "equipment.excel");
  return admin;
}



function str(v: unknown): string {
  return v === null || v === undefined ? "" : String(v).trim();
}

/* 导出装备库模板/全量 */
export async function GET() {
  try { await ensureEquipmentAdmin(); } catch { return NextResponse.json({error:"无权限"},{status:403}); }
  try {
    const rows = await listEquipment();
    const sheetRows = rows.map((e) => [
      e.id,
      e.category,
      e.part,
      e.name,
      e.display_name,
      e.alias ?? "",
      e.material1 ?? "",
      e.amount1,
      e.material2 ?? "",
      e.amount2,
      e.artifact_key,
      e.artifact_amount ?? 0,
      e.sort_order,
      "",
      standardName(e.display_name),
    ]);
    const wb = buildStyledWorkbook([
      {
        sheetName: "装备库",
        title: "装备库",
        headers: ["ID", "分类", "部位", "装备名", "装备全称", "别称", "材料1", "用量1", "材料2", "用量2", "神器KEY", "神器数量", "排序","装备图标","游戏原名（参考）"],
        rows: sheetRows,
      },
    ]);
    const buf = wb;
    const filename = `装备库-${new Date().toISOString().slice(0, 10)}.xlsx`;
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

/* 只允许差异预览和增量合并，表中缺行保留。 */
export async function POST(request: NextRequest) {
  let admin;
  try { admin = await ensureEquipmentAdmin(request, true); } catch { return NextResponse.json({error:"需要装备库导入权限及对应验证"},{status:403}); }
  try {
    const form = await request.formData();
    const file = form.get("file");
    if (!(file instanceof File)) {
      return NextResponse.json({ error: "请上传 Excel 文件" }, { status: 400 });
    }
    if (file.size > 15*1024*1024) throw new Error("文件上限 15MB");
    const buf = Buffer.from(await file.arrayBuffer());
    const wb = XLSX.read(buf, { type: "buffer" });
    const sheetName = wb.SheetNames[0];
    if (!sheetName) return NextResponse.json({ error: "Excel 内容为空" }, { status: 400 });
    // 自动定位表头行：兼容导出模板首行大标题（「装备库」）与无标题裸表头
    const headerKeys = ["装备名", "装备全称", "分类", "部位", "name"];
    const grid = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[sheetName], { header: 1, defval: "" });
    let headerIdx = -1;
    for (let i = 0; i < Math.min(grid.length, 5); i++) {
      const cells = (grid[i] ?? []).map((c) => String(c ?? "").trim());
      if (cells.some((c) => headerKeys.includes(c))) {
        headerIdx = i;
        break;
      }
    }
    if (headerIdx < 0) {
      return NextResponse.json(
        { error: "未找到表头行（前 5 行内需含「装备名」或「装备全称」列；首行大标题会自动跳过）" },
        { status: 400 }
      );
    }
    const json = sheetToJsonWithHeader(wb.Sheets[sheetName], headerKeys);
    if (!json || !json.length) return NextResponse.json({ error: "Excel 内容为空" }, { status: 400 });

    // N 列图标：WPS DISPIMG 引用（ID_xxx）→ cellimages.xml(rId) → media 二进制 → 压缩 data URI
    // json[i] 的 sheet 行号 = headerIdx + 2 + i（headerIdx 为 0 基 → sheet 行号 1 基）
    const firstDataRow = headerIdx + 2;
    const iconByRow = await extractDispimgIcons(buf);

    const existing=await listEquipment();
    const inputs:EquipmentInput[]=[];
    const seen=new Set<string>(), labels=new Set<string>();
    const changes:string[]=[], notes:string[]=[];
    let zeros=0;
    for(const [i,r] of json.entries()){
      const line=Number(r.__rowNum__??(firstDataRow+i-1))+1;
      const fail=(text:string)=>{throw new Error("第 "+line+" 行 "+text)};
      const id=numberCell(r.ID??r.id,"ID",0,true);
      const name=str(r["装备名"]??r.name), part=str(r["部位"]??r.part);
      const found=existing.filter(e=>e.name===name && (e.part===part || e.category==="采集"));
      if(found.length>1) fail("装备名和部位不唯一");
      const old=id?existing.find(e=>e.id===id):found[0];
      if(id && (!old || (name && old.name!==name) || (part && old.part!==part))) fail("ID 和原有装备不符，请核对后单独编辑");
      const displayName=str(r["装备全称"]??r.display_name)||old?.display_name||name;
      const label=old?.display_name||displayName;
      const count=(value:unknown, fallback=0)=>{
        const n=numberCell(value,label,fallback,true);
        return n;
      };
      const entry:EquipmentInput={
        name:name||old?.name||"",part:part||old?.part||"",
        displayName,category:str(r["分类"]??r.category)||old?.category||"",
        alias:str(r["别称"]??r.alias)||old?.alias||"",
        material1:str(r["材料1"]??r.material1)||old?.material1||null,
        amount1:count(r["用量1"]??r.amount1,old?.amount1),
        material2:str(r["材料2"]??r.material2)||old?.material2||null,
        amount2:count(r["用量2"]??r.amount2,old?.amount2),
        artifactKey:str(r["神器KEY"]??r.artifact_key)||old?.artifact_key||"",
        artifactAmount:count(r["神器数量"]??r.artifact_amount,old?.artifact_amount),
        sortOrder:old?.sort_order??count(r["排序"]??r.sort_order),
        imageUrl:iconByRow.get(Number(r.__rowNum__??(line-1))+1)||old?.image_url||"",
        excelId:old?.id
      };
      if(!entry.name||!entry.part||!entry.category||!entry.displayName)fail("缺少必填字段");
      if(entry.category==="采集")entry.displayName=entry.name;
      unique(seen,entry.name+"|"+entry.part);
      unique(labels,entry.displayName);
      if(existing.some(e=>e.id!==old?.id && e.display_name===entry.displayName))fail("全称与其他装备冲突");
      if(old && old.display_name!==entry.displayName)fail("改名请在单件编辑中核对原昵称、配装和 ID");
      // 有些旧表把唯一用料放在第二栏，或仅交换两栏。等价配方沿用原来的栏位。
      const m1=str(r["材料1"]??r.material1), m2=str(r["材料2"]??r.material2);
      if (old && m2 && m2===old.material1 && m1===(old.material2??"") &&
          entry.amount1===old.amount2 && entry.amount2===old.amount1 &&
          (m1 || str(r["用量1"]??r.amount1)==="0")) {
        entry.material1=old.material1;
        entry.amount1=old.amount1;
        entry.material2=old.material2;
        entry.amount2=old.amount2;
      }
      if (old && !entry.material2 && entry.amount2>0 && !old.material2 && !old.amount2) {
        notes.push("第 "+line+" 行 "+label+" 用量2为 "+entry.amount2+" 但无材料名，忽略该格并保留原值");
        entry.amount2=old.amount2;
      }
      if (old) {
        if (old.amount1 && !entry.amount1) zeros++;
        if (old.amount2 && !entry.amount2) zeros++;
        if (old.artifact_amount && !entry.artifactAmount) zeros++;
      }
      const diff = [
        ["分类",old?.category,entry.category], ["别称",old?.alias,entry.alias],
        ["材料1",old?.material1,entry.material1],["用量1",old?.amount1,entry.amount1],
        ["材料2",old?.material2,entry.material2],["用量2",old?.amount2,entry.amount2],
        ["神器",old?.artifact_key,entry.artifactKey],["数量",old?.artifact_amount,entry.artifactAmount],
      ].filter(([,a,b])=>a!==b).map(([k,a,b])=>k+" "+(a??"空")+" → "+(b??"空"));
      if(entry.imageUrl!==old?.image_url)diff.push("图标更新");
      if(old && !diff.length)continue;
      for(const [material,amount] of [[entry.material1,entry.amount1],[entry.material2,entry.amount2]] as const)
        if((material && !["木","铁","石","棉","皮"].includes(material)) || (!material && amount>0))fail("材料与用量不匹配");
      if(!entry.amount1 || entry.artifactAmount>99 || (entry.artifactAmount>0&&!entry.artifactKey)) fail("用量或神器关联不合法");
      inputs.push(entry);
      changes.push((old?"更新 ":"新增 ")+label+"　"+diff.join("，"));
    }
    const check=preview(form,[existing,inputs],changes,notes,zeros);
    if(check)return check;
    const result=await upsertEquipmentByKey(inputs,existing);
    await writeAuditLog({admin,action:"equipment.import.merge",detail:{...result},req:request}).catch(()=>{});
    return NextResponse.json({data:{...result,mode:"merge"}});
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "导入失败" }, { status: 400 });
  }
}

/* ---------- N 列 DISPIMG 图标提取 ---------- */

/**
 * 从装备库 xlsx 提取 N 列（装备图标）的 WPS 嵌入图。返回 Map<sheet行号, dataURI>。
 * 无 cellimages 部件（普通 xlsx）时返回空 Map，不阻断数据导入。
 * 实现要点：xlsx 库读不到 WPS 私有部件 cellimages.xml，需 JSZip 直接解包：
 *   sheet N 列公式 DISPIMG("ID_x",1) → cellimages.xml 中 ID→rId → rels 中 rId→media 路径 → bytes
 * （CLI 批量导入 scripts/import-equipment-latest.mjs 内联了同构逻辑，两处改动需互相同步）
 */

