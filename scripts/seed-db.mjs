// 将 scripts/seed-data.json 灌入 Supabase（幂等：全量替换）
// 用法：node --import tsx scripts/seed-db.mjs  或  pnpm tsx scripts/seed-db.mjs
import { readFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { createClient } from "@supabase/supabase-js";
import { config } from "dotenv";

config({ path: ".env" });

// dotenv 未注入时，通过 workload identity 拉取环境变量（与 supabase-client.ts 同机制）
if (!process.env.COZE_SUPABASE_URL) {
  const py = `
from coze_workload_identity import Client
c = Client()
for e in c.get_project_env_vars():
    print(f"{e.key}={e.value}")
c.close()
`;
  try {
    const out = execSync(`python3 -c '${py.replace(/'/g, "'\"'\"'")}'`, { encoding: "utf-8", timeout: 15000 });
    for (const line of out.trim().split("\n")) {
      const i = line.indexOf("=");
      if (i > 0) process.env[line.slice(0, i)] = line.slice(i + 1);
    }
  } catch (e) {
    console.error("workload identity 获取凭证失败", e?.message ?? e);
  }
}

const url = process.env.COZE_SUPABASE_URL;
const serviceKey = process.env.COZE_SUPABASE_SERVICE_ROLE_KEY ?? process.env.COZE_SUPABASE_ANON_KEY;
if (!url || !serviceKey) {
  throw new Error("缺少 COZE_SUPABASE_URL / COZE_SUPABASE_SERVICE_ROLE_KEY 环境变量");
}

const client = createClient(url, serviceKey, {
  auth: { persistSession: false },
});

const seed = JSON.parse(readFileSync(new URL("./seed-data.json", import.meta.url), "utf-8"));

const CHUNK = 200;

async function bulkInsert(table, rows) {
  for (let i = 0; i < rows.length; i += CHUNK) {
    const { error } = await client.from(table).insert(rows.slice(i, i + CHUNK));
    if (error) throw new Error(`写入 ${table} 失败: ${error.message}`);
  }
}

// 1. equipment：按 sort_order 对齐既有行做幂等更新（首次为插入），补齐 display_name
{
  const { data: existing, error } = await client
    .from("equipment")
    .select("id,sort_order")
    .order("sort_order", { ascending: true });
  if (error) throw new Error(`查询 equipment 失败: ${error.message}`);
  if (!existing || existing.length === 0) {
    await bulkInsert("equipment", seed.equipment);
  } else {
    const bySort = new Map(existing.map((e) => [e.sort_order, e.id]));
    const updates = seed.equipment
      .map((row, idx) => {
        const id = bySort.get(idx);
        return id ? { id, ...row } : null;
      })
      .filter(Boolean);
    for (let i = 0; i < updates.length; i += CHUNK) {
      const { error } = await client.from("equipment").upsert(updates.slice(i, i + CHUNK), { onConflict: "id" });
      if (error) throw new Error(`更新 equipment 失败: ${error.message}`);
    }
  }
}
console.log(`equipment: ${seed.equipment.length} rows`);

// 2. 价格/设置表：upsert（依赖主键/唯一约束，天然幂等）
for (let i = 0; i < seed.materialPrices.length; i += CHUNK) {
  const { error } = await client
    .from("material_prices")
    .upsert(seed.materialPrices.slice(i, i + CHUNK), { onConflict: "material,tier" });
  if (error) throw new Error(`写入 material_prices 失败: ${error.message}`);
}
console.log(`material_prices: ${seed.materialPrices.length} rows`);

{
  const { data: existingArts, error: qErr } = await client
    .from("artifact_prices")
    .select("artifact_key");
  if (qErr) throw new Error(`查询 artifact_prices 失败: ${qErr.message}`);
  const have = new Set((existingArts ?? []).map((r) => r.artifact_key));
  const fresh = seed.artifactPrices.filter((a) => !have.has(a.artifact_key));
  const refresh = seed.artifactPrices
    .filter((a) => have.has(a.artifact_key))
    .map(({ artifact_key, series, price_t4, price_t5, price_t6 }) => ({
      artifact_key, series, price_t4, price_t5, price_t6, // 不覆盖后台维护的 T7/T8
    }));
  for (const rows of [fresh, refresh]) {
    for (let i = 0; i < rows.length; i += CHUNK) {
      const { error } = await client
        .from("artifact_prices")
        .upsert(rows.slice(i, i + CHUNK), { onConflict: "artifact_key" });
      if (error) throw new Error(`写入 artifact_prices 失败: ${error.message}`);
    }
  }
}
console.log(`artifact_prices: ${seed.artifactPrices.length} rows`);

{
  const { error } = await client.from("app_settings").upsert(seed.settings, { onConflict: "key" });
  if (error) throw new Error(`写入 app_settings 失败: ${error.message}`);
}
console.log(`app_settings: ${seed.settings.length} rows`);
console.log("seed done");
