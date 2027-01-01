#!/usr/bin/env tsx

/**
 * 独立联盟目录导入器。
 *
 * 默认只读取新站 assets 中由原万事屋复制的只读资料，写入 local/catalog。
 * 设置 ALLIANCE_SOURCE_SUPABASE_URL 和 ALLIANCE_SOURCE_SUPABASE_SERVICE_ROLE_KEY
 * 后，可额外读取原数据库的 material_prices、artifact_prices、material_images 和
 * equipment。远程源只读，不执行 insert、update、delete。
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import JSZip from "jszip";
import sharp from "sharp";
import * as XLSX from "xlsx";

const ROOT = path.resolve(__dirname, "..");
const ASSETS = path.join(ROOT, "assets");
const OUTPUT = path.join(ROOT, "local", "catalog");
const LEGACY_CATALOG = path.join(ROOT, "local", "catalog.json");
const now = new Date().toISOString();

type JsonRecord = Record<string, unknown>;

interface MaterialRow {
  sourceKey: string;
  cat1: string;
  cat2: string;
  rawName: string;
  displayName: string;
  tier: string | null;
  level: number | null;
  quality: string;
  iconUrl: string;
  sourceName: string;
  sourceUpdatedAt: string | null;
  metadata: JsonRecord;
}

interface EquipmentRow {
  sourceKey: string;
  sourceId: number | null;
  category: string;
  part: string;
  name: string;
  displayName: string;
  alias: string;
  material1: string | null;
  amount1: number;
  material2: string | null;
  amount2: number;
  artifactKey: string;
  artifactAmount: number;
  sortOrder: number;
  imageUrl: string;
  sourceName: string;
  sourceUpdatedAt: string | null;
  metadata: JsonRecord;
}

interface ImageRow {
  sourceKey: string;
  itemType: "material" | "equipment";
  itemSourceKey: string;
  imageUrl: string;
  imageKind: "icon";
  sourceName: string;
  sourceUpdatedAt: string | null;
}

interface PriceRow {
  sourceKey: string;
  itemType: "material" | "artifact" | "market";
  itemSourceKey: string;
  itemName: string;
  tier: string | null;
  price: number | null;
  currency: string;
  sourceTable: string;
  sourceName: string;
  observedAt: string | null;
  sourceUpdatedAt: string | null;
  metadata: JsonRecord;
}

interface SourceFile {
  path: string;
  size: number;
  modifiedAt: string;
  sha256: string;
}

interface CatalogSnapshot {
  schemaVersion: 1;
  generatedAt: string;
  source: {
    name: string;
    mode: "asset" | "supabase" | "mixed";
    fingerprint: string;
    files: SourceFile[];
    remoteTables: string[];
  };
  priceSources: Array<{
    table: string;
    purpose: string;
    updatedAtField: string;
    configured: boolean;
  }>;
  materials: MaterialRow[];
  equipment: EquipmentRow[];
  images: ImageRow[];
  prices: PriceRow[];
  summary: {
    materialCount: number;
    equipmentCount: number;
    imageCount: number;
    priceCount: number;
    materialWithImages: number;
    equipmentWithImages: number;
  };
}

function readJson<T>(file: string): T {
  return JSON.parse(fs.readFileSync(file, "utf8")) as T;
}

function sha256(data: Buffer | string): string {
  return crypto.createHash("sha256").update(data).digest("hex");
}

function fileInfo(file: string): SourceFile {
  const stat = fs.statSync(file);
  return {
    path: path.relative(ROOT, file).replaceAll("\\", "/"),
    size: stat.size,
    modifiedAt: stat.mtime.toISOString(),
    sha256: sha256(fs.readFileSync(file)),
  };
}

function numberOrNull(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function clean(value: unknown): string {
  return String(value ?? "").trim();
}

function normalizeName(value: string): string {
  return value.replace(/[\s·.·_\-]/g, "").toLocaleLowerCase();
}

function tierLevel(tier: string | null): number | null {
  if (!tier) return null;
  const number = Number.parseInt(tier, 10);
  return Number.isFinite(number) ? number : null;
}

function sourceTimestamp(file: string, generated?: string): string {
  if (generated && !Number.isNaN(Date.parse(generated))) return new Date(generated).toISOString();
  return fs.statSync(file).mtime.toISOString();
}

function createMaterialKey(name: string, tier: string | null): string {
  return `material:${normalizeName(name)}:${tier ?? ""}`;
}

function legacyMaterialNameForPart(part: string): string | null {
  const map: Record<string, string> = {
    矿石: "铁",
    矿锭: "铁",
    原石: "石",
    晶石: "石",
    木头: "木",
    木板: "木",
    棉花: "棉",
    布匹: "棉",
    兽皮: "皮",
    皮革: "皮",
  };
  return map[part] ?? null;
}

function legacyTier(tier: string | null): string | null {
  return tier ? `T${tier}` : null;
}

function parseLegacyPrices(materials: MaterialRow[], equipment: EquipmentRow[]): { prices: PriceRow[]; sourceFile: SourceFile | null; sourceUpdatedAt: string | null } {
  if (!fs.existsSync(LEGACY_CATALOG)) return { prices: [], sourceFile: null, sourceUpdatedAt: null };
  const legacy = readJson<{
    material_prices?: Array<{ tier?: unknown; material?: unknown; price?: unknown }>;
    artifact_prices?: Array<Record<string, unknown>>;
  }>(LEGACY_CATALOG);
  const sourceFile = fileInfo(LEGACY_CATALOG);
  const sourceUpdatedAt = sourceFile.modifiedAt;
  const materialPriceMap = new Map<string, number | null>();
  for (const row of legacy.material_prices ?? []) {
    const material = clean(row.material);
    const tier = clean(row.tier);
    if (!material || !tier) continue;
    const value = numberOrNull(row.price);
    materialPriceMap.set(`${material}:${tier}`, value && value > 0 ? value : null);
  }

  const prices: PriceRow[] = [];
  for (const material of materials) {
    const base = legacyMaterialNameForPart(material.cat2);
    const tier = legacyTier(material.tier);
    if (!base || !tier) continue;
    const value = materialPriceMap.get(`${base}:${tier}`);
    prices.push({
      sourceKey: `price:legacy:${material.sourceKey}`,
      itemType: "material",
      itemSourceKey: material.sourceKey,
      itemName: material.displayName,
      tier: material.tier,
      price: value ?? null,
      currency: "silver",
      sourceTable: "legacy_local_catalog.material_prices",
      sourceName: "原万事屋离线目录快照（历史参考价）",
      observedAt: sourceUpdatedAt,
      sourceUpdatedAt,
      metadata: { provenance: "legacy-local-snapshot", historical: true, legacyMaterial: base, snapshotFile: "local/catalog.json" },
    });
  }

  const artifactRows = legacy.artifact_prices ?? [];
  const artifactMap = new Map<string, JsonRecord>();
  for (const row of artifactRows) {
    const key = clean(row.artifact_key);
    if (key) artifactMap.set(normalizeName(key), row);
  }
  for (const item of equipment) {
    if (!item.artifactKey) continue;
    const row = artifactMap.get(normalizeName(item.artifactKey))
      ?? artifactRows.find((candidate) => normalizeName(clean(candidate.artifact_key)).startsWith(normalizeName(item.artifactKey)));
    if (!row) continue;
    for (const tier of ["4.0", "5.0", "6.0", "7.0", "8.0"]) {
      const value = numberOrNull(row[`price_t${tier[0]}`]);
      prices.push({
        sourceKey: `price:legacy:artifact:${normalizeName(item.artifactKey)}:${tier}`,
        itemType: "artifact",
        itemSourceKey: `material:${normalizeName(item.artifactKey)}:${tier}`,
        itemName: item.artifactKey,
        tier,
        price: value && value > 0 ? value : null,
        currency: "silver",
        sourceTable: "legacy_local_catalog.artifact_prices",
        sourceName: "原万事屋离线目录快照（历史参考价）",
        observedAt: sourceUpdatedAt,
        sourceUpdatedAt,
        metadata: { provenance: "legacy-local-snapshot", historical: true, snapshotFile: "local/catalog.json" },
      });
    }
  }
  return { prices, sourceFile, sourceUpdatedAt };
}

function parseGoodsMaterials(seedFile: string, marketFile: string): {
  materials: MaterialRow[];
  iconByNameTier: Map<string, string>;
  sourceTimestamp: string;
} {
  const seed = readJson<{ generated?: string; items: Array<JsonRecord> }>(seedFile);
  const generatedAt = sourceTimestamp(seedFile, seed.generated);
  const iconByNameTier = new Map<string, string>();

  for (const item of seed.items ?? []) {
    const name = clean(item.name);
    const level = numberOrNull(item.level);
    const icon = clean(item.iconUrl);
    if (name && icon) iconByNameTier.set(`${normalizeName(name)}:${level ?? ""}`, icon);
  }

  const market = readJson<Array<JsonRecord>>(marketFile);
  const materials: MaterialRow[] = [];
  const seen = new Set<string>();
  const allowedKinds = new Set(["原材料", "半成品", "神器"]);

  for (const entry of market) {
    const kind = clean(entry.kind);
    if (!allowedKinds.has(kind)) continue;
    const name = clean(entry.name);
    const part = clean(entry.part);
    const tiers = Array.isArray(entry.tiers) ? entry.tiers.map(clean) : [];
    for (const tier of tiers) {
      const sourceKey = createMaterialKey(name, tier);
      if (seen.has(sourceKey)) continue;
      seen.add(sourceKey);
      const level = tierLevel(tier);
      const icon = iconByNameTier.get(`${normalizeName(name)}:${level ?? ""}`) ?? "";
      materials.push({
        sourceKey,
        cat1: kind,
        cat2: part,
        rawName: name,
        displayName: name,
        tier: tier || null,
        level,
        quality: "",
        iconUrl: icon,
        sourceName: "原万事屋 market-list.json",
        sourceUpdatedAt: generatedAt,
        metadata: { marketListId: clean(entry.id), kind },
      });
    }
  }

  // 物品种子中存在市场列表没有的材料图像项，保留这些图像作为候选目录。
  for (const item of seed.items ?? []) {
    if (clean(item.cat1) !== "基础材料") continue;
    const name = clean(item.name);
    const level = numberOrNull(item.level);
    const tier = level == null ? null : `${level}.0`;
    const sourceKey = createMaterialKey(name, tier);
    if (seen.has(sourceKey)) continue;
    seen.add(sourceKey);
    materials.push({
      sourceKey,
      cat1: clean(item.cat1),
      cat2: clean(item.cat2),
      rawName: clean(item.raw),
      displayName: name,
      tier,
      level,
      quality: clean(item.quality),
      iconUrl: clean(item.iconUrl),
      sourceName: "原万事屋 goods-seed.json",
      sourceUpdatedAt: generatedAt,
      metadata: { sort: numberOrNull(item.sort), source: clean(item.source) },
    });
  }

  return { materials, iconByNameTier, sourceTimestamp: generatedAt };
}

async function extractDispimgIcons(buffer: Buffer): Promise<Map<number, string>> {
  const out = new Map<number, string>();
  const zip = await JSZip.loadAsync(buffer);
  const sheetXml = await zip.file("xl/worksheets/sheet1.xml")?.async("string");
  const cellImagesXml = await zip.file("xl/cellimages.xml")?.async("string");
  const relsXml = await zip.file("xl/_rels/cellimages.xml.rels")?.async("string");
  if (!sheetXml || !cellImagesXml || !relsXml) return out;

  const idToRid = new Map<string, string>();
  for (const block of cellImagesXml.matchAll(/<(?:etc:)?cellImage>[\s\S]*?<\/(?:etc:)?cellImage>/g)) {
    const blockText = block[0];
    const name = blockText.match(/name="(ID_[0-9A-F]+)"/)?.[1];
    const rid = blockText.match(/r:embed="(rId\d+)"/)?.[1];
    if (name && rid) idToRid.set(name, rid);
  }

  const ridToTarget = new Map<string, string>();
  for (const match of relsXml.matchAll(/Id="(rId\d+)"[^>]*Target="([^"]+)"/g)) {
    const target = match[2].startsWith("/") ? match[2].slice(1) : `xl/${match[2]}`;
    ridToTarget.set(match[1], target);
  }

  for (const match of sheetXml.matchAll(/<c r="N(\d+)"[^>]*><f>_xlfn\.DISPIMG\(&quot;(ID_[0-9A-F]+)&quot;,1\)<\/f>/g)) {
    const row = Number(match[1]);
    const target = ridToTarget.get(idToRid.get(match[2]) ?? "");
    const file = target ? zip.file(target) : undefined;
    if (!file) continue;
    try {
      const raw = await file.async("nodebuffer");
      const resized = await sharp(raw).resize(112, 112, { fit: "inside" }).jpeg({ quality: 82 }).toBuffer();
      out.set(row, `data:image/jpeg;base64,${resized.toString("base64")}`);
    } catch {
      // 单个图标解析失败不阻止其余装备导入。
    }
  }
  return out;
}

async function parseEquipment(workbookFile: string): Promise<{ equipment: EquipmentRow[]; imageRows: ImageRow[]; sourceTimestamp: string }> {
  const buffer = fs.readFileSync(workbookFile);
  const workbook = XLSX.read(buffer, { type: "buffer", cellFormula: true });
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  const grid = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: "" });
  const icons = await extractDispimgIcons(buffer).catch(() => new Map<number, string>());
  const sourceUpdatedAt = fs.statSync(workbookFile).mtime.toISOString();
  const equipment: EquipmentRow[] = [];
  const imageRows: ImageRow[] = [];

  for (let index = 2; index < grid.length; index += 1) {
    const row = grid[index] ?? [];
    const sourceId = numberOrNull(row[0]);
    const category = clean(row[1]);
    const part = clean(row[2]);
    const name = clean(row[3]);
    if (!name || !category) continue;
    const displayName = clean(row[4]) || name;
    const imageUrl = icons.get(index + 1) ?? "";
    const sourceKey = `equipment:${sourceId ?? sha256(JSON.stringify(row)).slice(0, 16)}`;
    equipment.push({
      sourceKey,
      sourceId,
      category,
      part,
      name,
      displayName,
      alias: clean(row[5]),
      material1: clean(row[6]) || null,
      amount1: numberOrNull(row[7]) ?? 0,
      material2: clean(row[8]) || null,
      amount2: numberOrNull(row[9]) ?? 0,
      artifactKey: clean(row[10]),
      artifactAmount: numberOrNull(row[11]) ?? 0,
      sortOrder: numberOrNull(row[12]) ?? sourceId ?? index,
      imageUrl,
      sourceName: "原万事屋 equipment-icon-filled.xlsx",
      sourceUpdatedAt,
      metadata: { workbookRow: index + 1 },
    });
    if (imageUrl) {
      imageRows.push({
        sourceKey: `image:equipment:${sourceKey}`,
        itemType: "equipment",
        itemSourceKey: sourceKey,
        imageUrl,
        imageKind: "icon",
        sourceName: "原万事屋 equipment-icon-filled.xlsx",
        sourceUpdatedAt,
      });
    }
  }
  return { equipment, imageRows, sourceTimestamp: sourceUpdatedAt };
}

async function fetchSourceTable(table: string): Promise<JsonRecord[]> {
  const rawUrl = process.env.ALLIANCE_SOURCE_SUPABASE_URL;
  const key = process.env.ALLIANCE_SOURCE_SUPABASE_SERVICE_ROLE_KEY;
  if (!rawUrl || !key) return [];
  let url: string;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.username || parsed.password || parsed.search || parsed.hash) throw new Error("源库 URL 不应包含凭据或查询参数");
    if (parsed.protocol !== "https:" && process.env.ALLIANCE_ALLOW_INSECURE_SOURCE_URL !== "1") {
      throw new Error("源库 URL 必须使用 HTTPS（本地临时测试可设置 ALLIANCE_ALLOW_INSECURE_SOURCE_URL=1）");
    }
    url = parsed.origin;
  } catch (error) {
    throw new Error(`源库 URL 不安全：${error instanceof Error ? error.message : "格式无效"}`);
  }
  const rows: JsonRecord[] = [];
  const pageSize = 1000;
  const maxRows = 100_000;
  for (let offset = 0; ; offset += pageSize) {
    const response = await fetch(`${url.replace(/\/$/, "")}/rest/v1/${table}?select=*`, {
      headers: { apikey: key, Authorization: `Bearer ${key}`, Range: `${offset}-${offset + pageSize - 1}`, Prefer: "count=exact" },
    });
    if (!response.ok) throw new Error(`读取源表 ${table} 失败: HTTP ${response.status}`);
    const page = (await response.json()) as JsonRecord[];
    rows.push(...page);
    if (rows.length > maxRows) throw new Error(`源表 ${table} 超过 ${maxRows} 行导入上限`);
    if (page.length < pageSize) break;
  }
  return rows;
}

function toPriceRows(table: string, rows: JsonRecord[]): PriceRow[] {
  const output: PriceRow[] = [];
  if (table === "material_prices") {
    for (const row of rows) {
      const material = clean(row.material);
      const tier = clean(row.tier) || null;
      const sourceKey = createMaterialKey(material, tier);
      output.push({
        sourceKey: `price:${sourceKey}`,
        itemType: "material",
        itemSourceKey: sourceKey,
        itemName: material,
        tier,
        price: numberOrNull(row.price),
        currency: "silver",
        sourceTable: table,
        sourceName: "原万事屋 Supabase material_prices",
        observedAt: clean(row.updated_at) || null,
        sourceUpdatedAt: clean(row.updated_at) || null,
        metadata: {},
      });
    }
  }
  if (table === "artifact_prices") {
    const tiers = ["4.0", "5.0", "6.0", "7.0", "8.0"] as const;
    for (const row of rows) {
      const artifact = clean(row.artifact_key);
      for (const tier of tiers) {
        const price = numberOrNull(row[`price_t${tier[0]}`]);
        if (price === null) continue;
        output.push({
          sourceKey: `price:artifact:${normalizeName(artifact)}:${tier}`,
          itemType: "artifact",
          itemSourceKey: `material:${normalizeName(artifact)}:${tier}`,
          itemName: artifact,
          tier,
          price,
          currency: "silver",
          sourceTable: table,
          sourceName: "原万事屋 Supabase artifact_prices",
          observedAt: clean(row.updated_at) || null,
          sourceUpdatedAt: clean(row.updated_at) || null,
          metadata: { series: clean(row.series) },
        });
      }
    }
  }
  return output;
}

async function main(): Promise<void> {
  const seedFile = path.join(ASSETS, "goods-seed.json");
  const marketFile = path.join(ROOT, "src", "lib", "catalog", "market-list.json");
  const workbookFile = path.join(ASSETS, "equipment-icon-filled.xlsx");
  for (const file of [seedFile, marketFile, workbookFile]) {
    if (!fs.existsSync(file)) throw new Error(`缺少导入源文件: ${file}`);
  }

  const materialData = parseGoodsMaterials(seedFile, marketFile);
  const equipmentData = await parseEquipment(workbookFile);
  const images: ImageRow[] = equipmentData.imageRows;
  for (const material of materialData.materials) {
    if (!material.iconUrl) continue;
    images.push({
      sourceKey: `image:${material.sourceKey}`,
      itemType: "material",
      itemSourceKey: material.sourceKey,
      imageUrl: material.iconUrl,
      imageKind: "icon",
      sourceName: material.sourceName,
      sourceUpdatedAt: material.sourceUpdatedAt,
    });
  }

  const remoteTables: string[] = [];
  const legacyPriceData = parseLegacyPrices(materialData.materials, equipmentData.equipment);
  const prices: PriceRow[] = [...legacyPriceData.prices];
  if (process.env.ALLIANCE_SOURCE_SUPABASE_URL && process.env.ALLIANCE_SOURCE_SUPABASE_SERVICE_ROLE_KEY) {
    for (const table of ["material_prices", "artifact_prices"]) {
      try {
        const rows = await fetchSourceTable(table);
        remoteTables.push(table);
        prices.push(...toPriceRows(table, rows));
      } catch (error) {
        console.warn(`[catalog] 远程表 ${table} 读取失败，继续保留资产目录:`, error instanceof Error ? error.message : error);
      }
    }
    try {
      const materialImages = await fetchSourceTable("material_images");
      remoteTables.push("material_images");
      for (const row of materialImages) {
        const material = clean(row.material);
        const tier = clean(row.tier) || null;
        const imageUrl = clean(row.image_url);
        if (!material || !imageUrl) continue;
        const itemSourceKey = createMaterialKey(material, tier);
        images.push({
          sourceKey: `image:remote:${clean(row.kind)}:${itemSourceKey}`,
          itemType: "material",
          itemSourceKey,
          imageUrl,
          imageKind: "icon",
          sourceName: "原万事屋 Supabase material_images",
          sourceUpdatedAt: clean(row.updated_at) || null,
        });
      }
    } catch (error) {
      console.warn("[catalog] 远程材料图像读取失败，继续保留资产图像:", error instanceof Error ? error.message : error);
    }
  }

  const files = [seedFile, marketFile, workbookFile, ...(legacyPriceData.sourceFile ? [LEGACY_CATALOG] : [])].map(fileInfo);
  const fingerprint = sha256(JSON.stringify({ files, remoteTables, priceKeys: prices.map((row) => row.sourceKey) }));
  const hasRemote = remoteTables.length > 0;
  const snapshot: CatalogSnapshot = {
    schemaVersion: 1,
    generatedAt: now,
    source: {
      name: "原万事屋目录只读副本",
      mode: hasRemote ? "mixed" : "asset",
      fingerprint,
      files,
      remoteTables,
    },
    priceSources: [
      { table: "material_prices", purpose: "原材料和半成品参考价", updatedAtField: "updated_at", configured: remoteTables.includes("material_prices") },
      { table: "artifact_prices", purpose: "神器材料各等级参考价", updatedAtField: "updated_at", configured: remoteTables.includes("artifact_prices") },
      { table: "material_images", purpose: "材料图标与识别参考图", updatedAtField: "updated_at", configured: remoteTables.includes("material_images") },
      { table: "legacy_local_catalog", purpose: "原万事屋离线价格快照，仅用于历史参考和开发联调", updatedAtField: "文件修改时间", configured: Boolean(legacyPriceData.sourceFile) },
    ],
    materials: materialData.materials,
    equipment: equipmentData.equipment,
    images,
    prices,
    summary: {
      materialCount: materialData.materials.length,
      equipmentCount: equipmentData.equipment.length,
      imageCount: images.length,
      priceCount: prices.length,
      materialWithImages: new Set(images.filter((row) => row.itemType === "material").map((row) => row.itemSourceKey)).size,
      equipmentWithImages: new Set(images.filter((row) => row.itemType === "equipment").map((row) => row.itemSourceKey)).size,
    },
  };

  fs.mkdirSync(OUTPUT, { recursive: true });
  fs.writeFileSync(path.join(OUTPUT, "alliance-catalog.json"), `${JSON.stringify(snapshot, null, 2)}\n`, "utf8");
  fs.writeFileSync(path.join(OUTPUT, "import-manifest.json"), `${JSON.stringify({ ...snapshot.source, summary: snapshot.summary, generatedAt: snapshot.generatedAt }, null, 2)}\n`, "utf8");

  console.log(JSON.stringify({ ok: true, output: path.relative(ROOT, OUTPUT), source: snapshot.source, summary: snapshot.summary }, null, 2));
}

main().catch((error) => {
  console.error("[catalog] 导入失败:", error instanceof Error ? error.stack ?? error.message : error);
  process.exitCode = 1;
});
