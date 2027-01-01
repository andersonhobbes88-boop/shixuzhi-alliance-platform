// 装备库后台管理数据访问层（仅服务端，service_role 绕过 RLS）
import "server-only";
import { operations, operate } from "./operations";
import { getSupabaseClient } from "@/storage/database/supabase-client";
import type { Equipment } from "@/lib/calc/types";

export interface EquipmentInput {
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
  imageUrl?: string;
  /** 可选原始 ID，仅用于核对正在修改的装备 */
  excelId?: number | null;
}

function rowOf(e: EquipmentInput) {
  return {
    category: e.category.trim(),
    part: e.part.trim(),
    name: e.name.trim(),
    display_name: e.displayName.trim(),
    alias: e.alias.trim(),
    material1: e.material1 || null,
    amount1: Math.max(0, Math.round(e.amount1) || 0),
    material2: e.material2 || null,
    amount2: Math.max(0, Math.round(e.amount2) || 0),
    artifact_key: e.artifactKey.trim(),
    // 0 = 无需神器材料；仅对非法负值兜底为 0
    artifact_amount: Math.max(0, Math.min(99, Math.round(e.artifactAmount) || 0)),
    sort_order: Math.round(e.sortOrder) || 0,
    image_url: e.imageUrl ?? "",
  };
}

export async function createEquipment(input: EquipmentInput): Promise<Equipment> {
  const client = getSupabaseClient();
  const { data, error } = await client
    .from("equipment")
    .insert(rowOf(input))
    .select()
    .single();
  if (error) throw new Error(`新增装备失败: ${error.message}`);
  return data as unknown as Equipment;
}

export async function updateEquipment(id: number, input: EquipmentInput): Promise<Equipment> {
  const client = getSupabaseClient();
  const { data, error } = await client
    .from("equipment")
    .update(rowOf(input))
    .eq("id", id)
    .select()
    .single();
  if (error) throw new Error(`修改装备失败: ${error.message}`);
  return data as unknown as Equipment;
}

export async function deleteEquipment(id: number): Promise<void> {
  const client = getSupabaseClient();
  const { error } = await client.from("equipment").delete().eq("id", id);
  if (error) throw new Error(`删除装备失败: ${error.message}`);
}

export interface EquipmentImportResult {
  inserted: number;
  updated: number;
  skipped: string[];
}

/** Excel 批量导入：按 (name + part) → 采集按 name → display_name（需装备名一致）三级匹配更新，否则新增（排序自动防冲突）。 */
export async function upsertEquipmentByKey(rows: EquipmentInput[], original: Equipment[]): Promise<EquipmentImportResult> {
  if (operations) {
    const index = new Map(original.map(e=>[e.id,e]));
    let sort = Math.max(0,...original.map(e=>e.sort_order));
    const batch = rows.map(input=>{
      const before=input.excelId?index.get(input.excelId):null;
      if(input.excelId && !before)throw new Error("装备已变化，请重新预览");
      const row=rowOf(input);
      if (!before && !row.sort_order) row.sort_order=++sort;
      return { before, row };
    });
    return operate<EquipmentImportResult>("equipment",{rows:batch});
  }
  const client = getSupabaseClient();
  const { data: existing, error } = await client.from("equipment").select("*");
  if (error) throw new Error(`读取装备库失败: ${error.message}`);
  const list = (existing ?? []) as unknown as Equipment[];

  const byKey = new Map<string, Equipment>();
  const byDisplay = new Map<string, Equipment>();
  // 采集类装备名全库唯一且无部位后缀，按 name 单独索引（Excel 部位列常被填成「采集装备」与库内「采集工具」不一致）
  const byCaijiName = new Map<string, Equipment>();
  for (const e of list) {
    byKey.set(`${e.name}||${e.part}`, e);
    if (e.display_name) byDisplay.set(e.display_name, e);
    if (e.category === "采集") byCaijiName.set(e.name, e);
  }
  // 新增行排序防冲突：Excel「排序」值无效或与现有行重复时自动追加队尾，防插队导致列表乱序
  const usedSorts = new Set<number>(list.map((e) => e.sort_order ?? 0));
  let maxSort = Math.max(0, ...list.map((e) => e.sort_order ?? 0));

  let inserted = 0;
  let updated = 0;
  const skipped: string[] = [];

  for (const raw of rows) {
    const input: EquipmentInput = {
      ...raw,
      category: raw.category.trim(),
      part: raw.part.trim(),
      name: raw.name.trim(),
      displayName: raw.displayName.trim(),
      alias: raw.alias.trim(),
      artifactKey: raw.artifactKey.trim(),
    };
    if (!input.name) {
      skipped.push("缺少装备名");
      continue;
    }
    // 采集装备「装备全称」列常被填成「采集工具」等占位值，强制归一为装备名（采集工具全称即自身）
    if (input.category === "采集") input.displayName = input.name;
    const payload = rowOf(input);
    let hit: Equipment | undefined =
      byKey.get(`${input.name}||${input.part}`) ??
      (input.category === "采集" ? byCaijiName.get(input.name) : undefined) ??
      (input.displayName ? byDisplay.get(input.displayName) : undefined);
    // display 命中但装备名不同：多为全称列占位值误伤（如同名占位全称吞掉别的行），视为未匹配
    if (hit && hit.name !== input.name) hit = undefined;

    if (input.excelId && hit?.id !== input.excelId) throw new Error("装备已变化，请重新预览");
    if (hit) {
      if (!payload.image_url) payload.image_url = hit.image_url;
      // 更新：保持库内原排序（批量导入不扰动既有顺序，避免 Excel 冲突值把行挤到别的分组）
      payload.sort_order = hit.sort_order ?? 0;
      const { error: uErr } = await client.from("equipment").update(payload).eq("id", hit.id);
      if (uErr) {
        skipped.push(`${input.displayName || input.name}: ${uErr.message}`);
        continue;
      }
      updated += 1;
    } else {
      let sort = input.sortOrder;
      if (!(sort > 0) || usedSorts.has(sort)) {
        // 自动追加队尾：循环递增直到不与现有行/批内新增行撞号
        do {
          maxSort += 1;
          sort = maxSort;
        } while (usedSorts.has(sort));
      }
      usedSorts.add(sort);
      payload.sort_order = sort;
      const { data: created, error: iErr } = await client
        .from("equipment")
        .insert(payload)
        .select()
        .single();
      if (iErr) {
        skipped.push(`${input.displayName || input.name}: ${iErr.message}`);
        continue;
      }
      const newRow = created as unknown as Equipment;
      byKey.set(`${newRow.name}||${newRow.part}`, newRow);
      if (newRow.display_name) byDisplay.set(newRow.display_name, newRow);
      if (newRow.category === "采集") byCaijiName.set(newRow.name, newRow);
      inserted += 1;
    }
  }

  return { inserted, updated, skipped };
}

