import "server-only";
import fs from "node:fs";
import path from "node:path";

export interface AllianceCatalogMaterial {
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
  metadata: Record<string, unknown>;
}

export interface AllianceCatalogEquipment {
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
  metadata: Record<string, unknown>;
}

export interface AllianceCatalogImage {
  sourceKey: string;
  itemType: "material" | "equipment";
  itemSourceKey: string;
  imageUrl: string;
  imageKind: "icon";
  sourceName: string;
  sourceUpdatedAt: string | null;
}

export interface AllianceCatalogPrice {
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
  metadata: Record<string, unknown>;
}

export interface AllianceCatalogSnapshot {
  schemaVersion: 1;
  generatedAt: string;
  source: {
    name: string;
    mode: "asset" | "supabase" | "mixed";
    fingerprint: string;
    files: Array<{ path: string; size: number; modifiedAt: string; sha256: string }>;
    remoteTables: string[];
  };
  priceSources: Array<{ table: string; purpose: string; updatedAtField: string; configured: boolean }>;
  materials: AllianceCatalogMaterial[];
  equipment: AllianceCatalogEquipment[];
  images: AllianceCatalogImage[];
  prices: AllianceCatalogPrice[];
  summary: {
    materialCount: number;
    equipmentCount: number;
    imageCount: number;
    priceCount: number;
    materialWithImages: number;
    equipmentWithImages: number;
  };
}

const CATALOG_FILE = path.join(process.cwd(), "local", "catalog", "alliance-catalog.json");
let cached: AllianceCatalogSnapshot | null = null;

export function getAllianceCatalog(): AllianceCatalogSnapshot {
  if (cached) return cached;
  if (!fs.existsSync(CATALOG_FILE)) {
    throw new Error("联盟目录快照不存在，请先运行 pnpm tsx scripts/import-alliance-catalog.ts");
  }
  cached = JSON.parse(fs.readFileSync(CATALOG_FILE, "utf8")) as AllianceCatalogSnapshot;
  return cached;
}

export function listAllianceMaterials(options: { q?: string; tier?: string; category?: string; limit?: number } = {}): AllianceCatalogMaterial[] {
  const catalog = getAllianceCatalog();
  const query = options.q?.trim().toLocaleLowerCase() ?? "";
  const limit = Math.min(Math.max(options.limit ?? 100, 1), 500);
  return catalog.materials
    .filter((material) => !options.tier || material.tier === options.tier)
    .filter((material) => !options.category || material.cat1 === options.category || material.cat2 === options.category)
    .filter((material) => !query || `${material.displayName} ${material.rawName} ${material.cat1} ${material.cat2}`.toLocaleLowerCase().includes(query))
    .slice(0, limit);
}

export function listAllianceEquipment(options: { q?: string; category?: string; limit?: number } = {}): AllianceCatalogEquipment[] {
  const catalog = getAllianceCatalog();
  const query = options.q?.trim().toLocaleLowerCase() ?? "";
  const limit = Math.min(Math.max(options.limit ?? 100, 1), 500);
  return catalog.equipment
    .filter((equipment) => !options.category || equipment.category === options.category || equipment.part === options.category)
    .filter((equipment) => !query || `${equipment.name} ${equipment.displayName} ${equipment.alias} ${equipment.part}`.toLocaleLowerCase().includes(query))
    .slice(0, limit);
}

export function listAlliancePrices(options: { q?: string; limit?: number } = {}): AllianceCatalogPrice[] {
  const catalog = getAllianceCatalog();
  const query = options.q?.trim().toLocaleLowerCase() ?? "";
  const limit = Math.min(Math.max(options.limit ?? 100, 1), 500);
  return catalog.prices
    .filter((price) => !query || `${price.itemName} ${price.itemSourceKey} ${price.tier ?? ""}`.toLocaleLowerCase().includes(query))
    .slice(0, limit);
}

export function getAllianceCatalogSummary() {
  const catalog = getAllianceCatalog();
  return {
    generatedAt: catalog.generatedAt,
    source: catalog.source,
    priceSources: catalog.priceSources,
    summary: catalog.summary,
  };
}
