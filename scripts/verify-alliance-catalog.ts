import fs from "node:fs";
import path from "node:path";

const file = path.join(process.cwd(), "local", "catalog", "alliance-catalog.json");
if (!fs.existsSync(file)) throw new Error("alliance-catalog.json 不存在");
const catalog = JSON.parse(fs.readFileSync(file, "utf8")) as {
  schemaVersion: number;
  materials: Array<{ sourceKey: string; displayName: string }>;
  equipment: Array<{ sourceKey: string; name: string; imageUrl: string }>;
  images: Array<{ sourceKey: string; itemType: string; itemSourceKey: string; imageUrl: string }>;
  prices: unknown[];
  source: { fingerprint: string; files: Array<{ sha256: string }> };
  summary: { materialCount: number; equipmentCount: number; imageCount: number; priceCount: number; equipmentWithImages: number };
};

const assert = (condition: unknown, message: string) => {
  if (!condition) throw new Error(message);
};
const unique = <T>(values: T[]) => new Set(values).size === values.length;

assert(catalog.schemaVersion === 1, "schemaVersion 必须为 1");
assert(catalog.materials.length === catalog.summary.materialCount, "材料数量摘要不一致");
assert(catalog.equipment.length === catalog.summary.equipmentCount, "装备数量摘要不一致");
assert(catalog.images.length === catalog.summary.imageCount, "图像数量摘要不一致");
assert(catalog.prices.length === catalog.summary.priceCount, "价格数量摘要不一致");
assert(catalog.materials.length > 500, "材料候选数量不足");
assert(catalog.equipment.length >= 100, "装备候选数量不足");
assert(catalog.summary.equipmentWithImages === catalog.equipment.length, "装备图像未完整映射");
assert(unique(catalog.materials.map((row) => row.sourceKey)), "材料 sourceKey 重复");
assert(unique(catalog.equipment.map((row) => row.sourceKey)), "装备 sourceKey 重复");
assert(unique(catalog.images.map((row) => row.sourceKey)), "图像 sourceKey 重复");
assert(catalog.source.fingerprint.length === 64, "source fingerprint 格式异常");
assert(catalog.source.files.every((row) => row.sha256.length === 64), "源文件哈希缺失");

console.log(JSON.stringify({ ok: true, summary: catalog.summary, fingerprint: catalog.source.fingerprint }, null, 2));
