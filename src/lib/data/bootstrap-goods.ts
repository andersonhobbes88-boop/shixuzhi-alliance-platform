// 后台数据自动引导（管理员访问 /admin 时触发，幂等）：
// ① goods_items 为空 → 读内置 assets/goods-seed.json 自动初始化物品库（生产首次部署即生效）
// ② equipment 存在缺图行 → 从内置 assets/equipment-icon-filled.xlsx 提取 DISPIMG 图标回灌
// 全程 try-catch 不阻塞后台渲染；每次访问做两个轻量检查（count + 缺图行查询），无 once 标志——
// 数据不齐自动补，补齐后空转成本可忽略，且避免"首访跳过后永不重试"的标志位陷阱
import "server-only";
import fs from "fs";
import path from "path";
import * as XLSX from "xlsx";
import { getSupabaseClient } from "@/storage/database/supabase-client";
import { upsertGoodsBatch, type GoodsInput } from "@/lib/data/goods-admin";
import { extractDispimgIcons } from "@/lib/xlsx/dispimg";
import { writeAuditLog } from "@/lib/auth/permissions";

interface SeedItem {
  cat1: string;
  cat2: string;
  raw: string;
  name: string;
  level: number | null;
  quality: string;
  iconUrl: string;
  source: string;
  sort: number;
}

interface EquipmentRowLite {
  id: number;
  category: string;
  part: string;
  name: string;
  display_name: string;
}

export async function bootstrapGoodsAndEquipmentIcons(): Promise<void> {
  try {
    await ensureGoodsSeeded();
  } catch (err) {
    console.error("[bootstrap] 物品库自动初始化失败:", err);
  }
  try {
    await syncEquipmentIconsFromExcel();
  } catch (err) {
    console.error("[bootstrap] 装备图标自动回灌失败:", err);
  }
}

async function ensureGoodsSeeded(): Promise<void> {
  const client = getSupabaseClient();
  const { count, error } = await client.from("goods_items").select("id", { count: "exact", head: true });
  if (error) throw new Error(error.message);
  if ((count ?? 0) > 0) return; // 已有数据，跳过

  const seedPath = path.join(process.cwd(), "assets", "goods-seed.json");
  if (!fs.existsSync(seedPath)) {
    console.warn("[bootstrap] goods-seed.json 不存在，跳过物品库初始化");
    return;
  }
  const parsed = JSON.parse(fs.readFileSync(seedPath, "utf8")) as { items: SeedItem[] };
  if (!parsed.items?.length) return;
  const inputs: GoodsInput[] = parsed.items.map((it) => ({
    cat1: it.cat1,
    cat2: it.cat2,
    raw: it.raw,
    name: it.name,
    level: it.level == null ? null : Number(it.level),
    quality: it.quality ?? "",
    iconUrl: it.iconUrl ?? "",
    source: it.source ?? "",
    sort: it.sort ?? 0,
  }));
  const res = await upsertGoodsBatch(inputs);
  await writeAuditLog({ admin: { id: 1, name: "系统" }, action: "goods.seed.auto", detail: { total: res.total, withIcons: parsed.items.filter((i) => i.iconUrl).length } }).catch(() => {});
  console.log(`[bootstrap] 物品库自动初始化完成：${res.total} 条`);
}

async function syncEquipmentIconsFromExcel(): Promise<void> {
  const client = getSupabaseClient();
  const { data: empties, error } = await client
    .from("equipment")
    .select("id,category,part,name,display_name")
    .eq("image_url", "")
    .limit(800);
  if (error) throw new Error(error.message);
  if (!empties?.length) return;

  const xlsxPath = path.join(process.cwd(), "assets", "equipment-icon-filled.xlsx");
  if (!fs.existsSync(xlsxPath)) {
    console.warn("[bootstrap] equipment-icon-filled.xlsx 不存在，跳过装备图标回灌");
    return;
  }
  const buf = fs.readFileSync(xlsxPath);
  const iconByRow = await extractDispimgIcons(buf);
  if (!iconByRow.size) return;

  // 行号 → 装备身份键。xlsx：B 分类 C 部位 D 装备名 E 装备全称
  // 注意：xlsx 的 E 列可能是占位全称（如 6 件采集工具全写「采集工具」），不能当唯一键——
  // 生产库里采集工具全称是各自名字，必须靠「分类|部位|装备名」三元组命中
  const wb = XLSX.read(buf, { type: "buffer" });
  const grid = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: "" });
  const byQuadruple = new Map<string, string>();
  const byNameKey = new Map<string, string>();
  const byDisplay = new Map<string, string>();
  for (const [rowStr, uri] of iconByRow) {
    const i = Number(rowStr) - 1;
    const cells = grid[i] ?? [];
    const category = String(cells[1] ?? "").trim();
    const part = String(cells[2] ?? "").trim();
    const name = String(cells[3] ?? "").trim();
    const display = String(cells[4] ?? "").trim();
    if (!name) continue;
    byQuadruple.set(`${category}|${part}|${name}|${display}`, uri);
    const nameKey = `${category}|${part}|${name}`;
    // 同键异图（占位名撞行）时保守丢弃该键，宁可不匹配也不误配
    if (byNameKey.has(nameKey) && byNameKey.get(nameKey) !== uri) byNameKey.delete(nameKey);
    else byNameKey.set(nameKey, uri);
    if (display && !byDisplay.has(display)) byDisplay.set(display, uri);
  }

  let updated = 0;
  for (const row of empties as EquipmentRowLite[]) {
    const uri =
      byQuadruple.get(`${row.category}|${row.part}|${row.name}|${row.display_name}`) ??
      byNameKey.get(`${row.category}|${row.part}|${row.name}`) ??
      byDisplay.get(row.display_name);
    if (!uri) continue;
    const { error: ue } = await client.from("equipment").update({ image_url: uri }).eq("id", row.id);
    if (!ue) updated += 1;
  }
  if (updated > 0) {
    await writeAuditLog({ admin: { id: 1, name: "系统" }, action: "equipment.icons.autoSync", detail: { updated, empty: empties.length } }).catch(() => {});
    console.log(`[bootstrap] 装备图标回灌完成：${updated}/${empties.length}`);
  }
}
