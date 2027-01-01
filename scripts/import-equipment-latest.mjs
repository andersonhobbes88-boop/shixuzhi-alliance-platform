// 装备库 Excel 全量替换导入（CLI 批处理版）
// 用法: node scripts/import-equipment-latest.mjs <xlsx路径> [--mode replace|merge] [--dry-run]
// 与后台导入（POST /api/admin/equipment/excel，见 src/app/api/admin/equipment/excel/route.ts）同构：
//   - replace（默认）：按 Excel A 列「ID」对齐全量替换 + N 列 WPS DISPIMG 图标提取入库（equipment.image_url）
//   - merge：旧的按名比对更新（upsertEquipmentByKey 同口径）
// 图标提取逻辑与路由内 extractDispimgIcons 一致（两处改动需互相同步）
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execSync } from "node:child_process";
import { createClient } from "@supabase/supabase-js";
import * as XLSX from "xlsx";
import JSZip from "jszip";
import sharp from "sharp";

// ---------- 凭证（同 init-admin.mjs：dotenv → workload identity）----------
function loadEnv() {
  try {
    execSync("node -e \"require('dotenv').config()\"", { cwd: process.cwd(), stdio: "pipe" });
  } catch {}
  if (process.env.COZE_SUPABASE_URL) return;
  const py = `
from coze_workload_identity import Client
c = Client()
for e in c.get_project_env_vars():
    print(f"{e.key}={e.value}")
c.close()
`;
  const out = execSync(`python3 -c '${py.replace(/'/g, "'\\\"'\"'")}'`, { encoding: "utf-8", timeout: 15000 });
  for (const line of out.trim().split("\n")) {
    const i = line.indexOf("=");
    if (i > 0 && !process.env[line.slice(0, i)]) process.env[line.slice(0, i)] = line.slice(i + 1);
  }
}

// ---------- CLI ----------
const args = process.argv.slice(2);
const fileArg = args.find((a) => !a.startsWith("--"));
const mode = args.includes("--mode") ? args[args.indexOf("--mode") + 1] : "replace";
const dryRun = args.includes("--dry-run");
if (!fileArg) {
  console.error("用法: node scripts/import-equipment-latest.mjs <xlsx路径> [--mode replace|merge] [--dry-run]");
  process.exit(1);
}
const xlsxPath = path.resolve(fileArg);

function num(v) {
  if (v === null || v === undefined || v === "") return 0;
  const n = typeof v === "number" ? v : Number(String(v).replace(/[,，\s]/g, ""));
  return Number.isFinite(n) ? n : 0;
}
function str(v) {
  return v === null || v === undefined ? "" : String(v).trim();
}

// ---------- N 列图标提取（同 route.ts extractDispimgIcons）----------
async function extractDispimgIcons(buf) {
  const out = new Map();
  try {
    const zip = await JSZip.loadAsync(buf);
    const sheetXml = await zip.file("xl/worksheets/sheet1.xml")?.async("string");
    const ciXml = await zip.file("xl/cellimages.xml")?.async("string");
    const relsXml = await zip.file("xl/_rels/cellimages.xml.rels")?.async("string");
    if (!sheetXml || !ciXml || !relsXml) return out;
    const idToRid = new Map();
    for (const block of ciXml.matchAll(/<etc:cellImage>[\s\S]*?<\/etc:cellImage>/g)) {
      const name = block[0].match(/name="(ID_[0-9A-F]+)"/)?.[1];
      const rid = block[0].match(/r:embed="(rId\d+)"/)?.[1];
      if (name && rid) idToRid.set(name, rid);
    }
    const ridToTarget = new Map();
    for (const m of relsXml.matchAll(/Id="(rId\d+)"[^>]*Target="([^"]+)"/g)) {
      const t = m[2];
      ridToTarget.set(m[1], t.startsWith("/") ? t.slice(1) : `xl/${t}`);
    }
    for (const m of sheetXml.matchAll(/<c r="N(\d+)"[^>]*><f>_xlfn\.DISPIMG\(&quot;(ID_[0-9A-F]+)&quot;,1\)<\/f>/g)) {
      const row = Number(m[1]);
      const mediaPath = ridToTarget.get(idToRid.get(m[2]) ?? "");
      const media = mediaPath ? zip.file(mediaPath) : undefined;
      if (!media) continue;
      const raw = await media.async("nodebuffer");
      const small = await sharp(raw).resize(112, 112, { fit: "inside" }).jpeg({ quality: 82 }).toBuffer();
      out.set(row, `data:image/jpeg;base64,${small.toString("base64")}`);
    }
  } catch (e) {
    console.warn("[warn] 图标提取失败（数据导入不受影响）:", e?.message ?? e);
  }
  return out;
}

// ---------- 解析 Excel ----------
const buf = fs.readFileSync(xlsxPath);
const wb = XLSX.read(buf, { type: "buffer" });
const ws = wb.Sheets[wb.SheetNames[0]];
const grid = XLSX.utils.sheet_to_json(ws, { header: 1, defval: "" });
const headerKeys = ["装备名", "装备全称", "分类", "部位", "name"];
let headerIdx = -1;
for (let i = 0; i < Math.min(grid.length, 5); i++) {
  const cells = (grid[i] ?? []).map((c) => String(c ?? "").trim());
  if (cells.some((c) => headerKeys.includes(c))) {
    headerIdx = i;
    break;
  }
}
if (headerIdx < 0) {
  console.error("未找到表头行");
  process.exit(1);
}
const headers = (grid[headerIdx] ?? []).map((c) => String(c ?? "").trim());
const iconByRow = await extractDispimgIcons(buf);
const firstDataRow = headerIdx + 2;

const rows = [];
grid.slice(headerIdx + 1).forEach((r, i) => {
  const get = (names) => {
    for (const h of names) {
      const idx = headers.indexOf(h);
      if (idx >= 0) return r[idx];
    }
    return undefined;
  };
  const name = str(get(["装备名", "name"]));
  if (!name) return;
  const category = str(get(["分类", "category"]));
  rows.push({
    excelId: Number(get(["ID", "id"])) > 0 ? Math.round(Number(get(["ID", "id"]))) : null,
    category,
    part: str(get(["部位", "part"])),
    name,
    displayName: category === "采集" ? name : str(get(["装备全称", "display_name"])),
    alias: str(get(["别称", "alias"])),
    material1: str(get(["材料1", "material1"])) || null,
    amount1: num(get(["用量1", "amount1"])),
    material2: str(get(["材料2", "material2"])) || null,
    amount2: num(get(["用量2", "amount2"])),
    artifactKey: str(get(["神器KEY", "artifact_key"])),
    artifactAmount: Math.max(0, Math.min(99, num(get(["神器数量", "artifact_amount"])))),
    sortOrder: num(get(["排序", "sort_order"])),
    imageUrl: iconByRow.get(firstDataRow + i) ?? "",
  });
});
console.log(`解析 ${rows.length} 行（图标 ${rows.filter((r) => r.imageUrl).length} 张） mode=${mode}${dryRun ? " [dry-run]" : ""}`);
if (dryRun) {
  for (const r of rows.slice(0, 5)) {
    console.log(`  ID${r.excelId} ${r.displayName} | icon:${r.imageUrl ? r.imageUrl.length + "B" : "-"} | ${r.material1}x${r.amount1}+${r.material2 ?? "-"}x${r.amount2} 神器:${r.artifactKey || "-"}x${r.artifactAmount}`);
  }
  process.exit(0);
}

// ---------- 数据库操作 ----------
loadEnv();
const url = process.env.COZE_SUPABASE_URL;
const key = process.env.COZE_SUPABASE_SERVICE_ROLE_KEY || process.env.COZE_SUPABASE_ANON_KEY;
if (!url || !key) {
  console.error("缺少 COZE_SUPABASE_URL / COZE_SUPABASE_SERVICE_ROLE_KEY");
  process.exit(1);
}
const db = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });

function rowOf(r) {
  return {
    category: r.category.trim(),
    part: r.part.trim(),
    name: r.name.trim(),
    display_name: r.displayName.trim(),
    alias: r.alias.trim(),
    material1: r.material1 || null,
    amount1: Math.max(0, Math.round(r.amount1) || 0),
    material2: r.material2 || null,
    amount2: Math.max(0, Math.round(r.amount2) || 0),
    artifact_key: r.artifactKey.trim(),
    artifact_amount: Math.max(0, Math.min(99, Math.round(r.artifactAmount) || 0)),
    sort_order: r.sortOrder > 0 ? Math.round(r.sortOrder) : r.excelId || 0,
    image_url: r.imageUrl ?? "",
  };
}

const { data: existing, error: eErr } = await db.from("equipment").select("id, name, display_name, image_url");
if (eErr) {
  console.error("读取装备库失败:", eErr.message);
  process.exit(1);
}
const existingById = new Map((existing ?? []).map((e) => [e.id, e]));

// 1) 删除库内多余行
const excelIds = new Set(rows.map((r) => r.excelId).filter(Boolean));
let deleted = 0;
const deleteBlocked = [];
for (const e of existing ?? []) {
  if (excelIds.has(e.id)) continue;
  const { error } = await db.from("equipment").delete().eq("id", e.id);
  if (error) deleteBlocked.push({ id: e.id, name: e.display_name || e.name, reason: error.message });
  else {
    existingById.delete(e.id);
    deleted += 1;
  }
}

// 2) 更新 / 新增
let updated = 0;
let inserted = 0;
const failed = [];
for (const r of rows) {
  const payload = rowOf(r);
  const hit = r.excelId ? existingById.get(r.excelId) : undefined;
  if (hit && !payload.image_url) payload.image_url = hit.image_url ?? "";
  if (hit) {
    const { error } = await db.from("equipment").update(payload).eq("id", hit.id);
    if (error) failed.push(`ID${hit.id} ${payload.display_name}: ${error.message}`);
    else updated += 1;
  } else {
    const body = r.excelId ? { id: r.excelId, ...payload } : payload;
    const { error } = await db.from("equipment").insert(body);
    if (error) failed.push(`${payload.display_name}: ${error.message}`);
    else {
      if (r.excelId) existingById.set(r.excelId, { id: r.excelId, ...body });
      inserted += 1;
    }
  }
}

console.log(`完成: 更新 ${updated} | 新增 ${inserted} | 删除 ${deleted}`);
if (deleteBlocked.length) {
  console.log(`删不掉 ${deleteBlocked.length} 行（被订单等引用）:`);
  for (const b of deleteBlocked) console.log(`  ID${b.id} ${b.name}: ${b.reason}`);
}
if (failed.length) {
  console.log(`失败 ${failed.length} 行:`);
  for (const f of failed) console.log("  " + f);
}
const { count } = await db.from("equipment").select("id", { count: "exact", head: true });
console.log(`库内装备总数: ${count}`);
