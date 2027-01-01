import { MATERIAL_TIERS, type ArtifactPriceRow, type MaterialPriceRow, type Equipment } from "@/lib/calc/types";
import { calcCost } from "@/lib/calc/engine";
import { computeSemiFinishedPrices } from "@/lib/calc/semi-finished";

type Sheet = Record<string, unknown>;
export const cell = (value: unknown) => String(value ?? "").trim();
export function numberCell(value: unknown, label: string, fallback: number, integer = false) {
  const s = cell(value).replace(/，/g, ",");
  if (s === "") return fallback;
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(s)) throw new Error(label + " 数字格式错误");
  const n = Number(s.replace(/,/g, ""));
  if (!Number.isSafeInteger(Math.round(n * 100)) || (integer && !Number.isInteger(n))) throw new Error(label + " 数量或精度不合法");
  return n;
}
export function unique(seen: Set<string>, key: string) {
  if (!key || seen.has(key)) throw new Error("匹配键为空或重复 " + key);
  seen.add(key);
}
export function planPrices(kind: "materials" | "artifacts", rows: Sheet[], raw: MaterialPriceRow[], artifacts: ArtifactPriceRow[]) {
  const map = new Map(raw.map(r => [r.material + ":" + r.tier, r]));
  const arts = new Map(artifacts.map(r => [r.artifact_key, r]));
  const seen = new Set<string>();
  const changes: string[] = [];
  const materials: MaterialPriceRow[] = [];
  const changedArts: ArtifactPriceRow[] = [];
  let zeros = 0;
  function change(k: string, before: number, next: number) {
    if (before === next) return false;
    if (!next) zeros++;
    changes.push(k + "　" + before + " → " + next);
    return true;
  }
  rows.forEach((row, i) => {
    if (kind === "materials") {
      const tier = "T" + cell(row["档位"] ?? row.tier ?? row["等级"] ?? row["T级"]).toUpperCase().replace(/^T/, "");
      if (!MATERIAL_TIERS.some(t => t === tier)) throw new Error("无法识别档位 " + tier);
      unique(seen, tier);
      for (const material of "木铁石棉皮") {
        if (!cell(row[material])) continue;
        const k = material + ":" + tier;
        const before = Number(map.get(k)?.price ?? 0);
        const price = numberCell(row[material], k, before);
        if (change(k, before, price)) {
          const next = {material, tier, price};
          materials.push(next);
          map.set(k, next);
        }
      }
    } else {
      const k = cell(row["神器KEY"] ?? row.KEY ?? row.key);
      const series = cell(row["系列"] ?? row.series);
      const matches = k ? artifacts.filter(r => r.artifact_key === k) : artifacts.filter(r => series && r.series === series);
      if (matches.length !== 1) throw new Error("第 " + (i + 1) + " 条神器无法唯一匹配，请填写完整 KEY");
      const old = matches[0];
      unique(seen, old.artifact_key);
      const updated = {...old};
      for (const t of [4,5,6,7,8] as const) {
        const col = `price_t${t}` as const;
        const label = old.artifact_key + " T" + t;
        const before = Number(old[col]);
        const price = numberCell(row["T"+t] ?? row["t"+t] ?? row[t+"级"],label,before);
        if (change(label,before,price)) updated[col] = price;
      }
      if (JSON.stringify(updated) !== JSON.stringify(old)) {
        changedArts.push(updated);
        arts.set(old.artifact_key, updated);
      }
    }
  });
  return {changes,zeros,materials,changedArts,afterRaw:[...map.values()],afterArt:[...arts.values()]};
}

export function impact(plan: ReturnType<typeof planPrices>, raw: MaterialPriceRow[], artifacts: ArtifactPriceRow[], equipment: Equipment[], params: Record<string,number>, semiRate: number, rawRate: number) {
  if (!plan.changes.length) return [];
  const semi = (data: MaterialPriceRow[]) => computeSemiFinishedPrices(Object.fromEntries(data.map(r=>[r.material+":"+r.tier,Number(r.price)])),params);
  const a = semi(raw), b = semi(plan.afterRaw);
  const fmt = (v: number) => v>0 ? String(Math.round(v*100)/100) : "待核";
  const extra: string[] = [];
  for (const r of plan.materials) {
    const before = Number(raw.find(x => x.tier === r.tier && x.material === r.material)?.price || 0);
    extra.push("原料回收 "+r.material+r.tier+"　"+fmt(before*rawRate)+" → "+fmt(Number(r.price)*rawRate));
  }
  for (const k in b) if (a[k] !== b[k]) extra.push("半成品 "+k+"　"+fmt(a[k])+" → "+fmt(b[k])+"　回收 "+fmt(a[k]*semiRate)+" → "+fmt(b[k]*semiRate));
  const markups = {guildMarkup:0.3,resellerMarkup:0.3,marketMarkup:0.3};
  for (const e of equipment) for (const level of MATERIAL_TIERS) {
    if (Number(level[1]) < 4 || (e.category === "采集" && !level.endsWith(".0"))) continue;
    if (![e.material1,e.material2].some(m=>m && a[m+":"+level]!==b[m+":"+level]) && !plan.changedArts.some(r=>r.artifact_key===e.artifact_key)) continue;
    const run = (materialPrices: MaterialPriceRow[], artifactPrices: ArtifactPriceRow[]) => calcCost({equipment:e,level,materialPrices,artifactPrices,markups,materialMarkups:params,quantity:1});
    const old=run(raw,artifacts), next=run(plan.afterRaw,plan.afterArt);
    if (old.costPerUnit===next.costPerUnit && old.notReady===next.notReady) continue;
    extra.push(e.display_name+" "+level+"　制造基准 "+fmt(old.costPerUnit)+" → "+fmt(next.costPerUnit)+"　加成30% "+fmt(old.memberPricePerUnit)+" → "+fmt(next.memberPricePerUnit));
  }
  return extra;
}
