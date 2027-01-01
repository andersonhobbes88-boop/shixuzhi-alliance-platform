import { craft, currentTiers } from "@/lib/catalog/craft";
// 装备成本 / 售价计算编排
import {
  computeSemiFinishedPrices,
  isMaterialName,
  materialCost,
  type MaterialMarkupMap,
} from "./semi-finished";
import type {
  ArtifactPriceRow,
  ArtifactTier,
  CostBreakdown,
  Equipment,
  EquipmentLevel,
  MarkupSettings,
  MaterialPriceRow,
} from "./types";

/** 装备等级对应的神器大等级（T4.x→4 … T8.x→8；T2/T3 无神器返回 null） */
function resolveArtifactTier(level: EquipmentLevel): ArtifactTier | null {
  const major = Number(level.slice(1, 2));
  if (major >= 4 && major <= 8) return major as ArtifactTier;
  return null;
}

// 参数配置表中暂无原材料市价 / 半成品递推公式的档位（半成品按 0 计）。
// T8.0~T8.3 已按与 T7 系一致的公式接入（原料系数 5、除数同 T7、引用 T7.0~T7.3）。
const NO_SEMI_FINISHED_TIERS = new Set([
  "T4.4",
  "T5.4",
  "T6.4",
  "T7.4",
  "T8.4",
]);

export function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export interface CalcInput {
  equipment: Equipment;
  level: EquipmentLevel;
  quantity: number;
  materialPrices: MaterialPriceRow[];
  artifactPrices: ArtifactPriceRow[];
  markups: MarkupSettings;
  /** 半成品加成系数表（key `${material}:${tierGroup}`，value 百分比；来自 material_markups 表） */
  materialMarkups?: MaterialMarkupMap;
  /** 当前结算会员等级加成率（不传则按市场价） */
  memberMarkup?: number | null;
  levelName?: string | null;
}

export function calcCost(input: CalcInput): CostBreakdown {
  const { equipment, level, quantity, materialPrices, artifactPrices, markups } = input;
  const localRecipe = input.materialMarkups?.__wangdi === 1;
  const warnings: string[] = [];
  const qty = Math.max(1, Math.floor(quantity) || 1);

  // 1. 原材料市价 -> 半成品价（含后台可调加成系数）
  const rawMap: Record<string, number> = {};
  for (const row of materialPrices) {
    const p = typeof row.price === "number" ? row.price : Number(row.price);
    rawMap[`${row.material}:${row.tier}`] = Number.isFinite(p) && p>0 ? p : 0;
  }
  const semi = computeSemiFinishedPrices(rawMap, input.materialMarkups);

  // 2. 材料部分：所有 27 档装备都按精确档位取半成品价（T6/T7/T8 同样消耗半成品）。
  //    T4.4 / T5.4 / T6.4 / T7.4 / T8.4 表内暂无原料市价与递推公式，半成品按 0 计并告警。
  const materials: CostBreakdown["materials"] = [];
  let materialCostPerUnit = 0;
  const needsOverride=NO_SEMI_FINISHED_TIERS.has(level)||(localRecipe&&!currentTiers.has(level))
  const manual = (mat:string)=>input.materialMarkups?.["__semi:"+mat+":"+level]??0
  const verified=needsOverride&&[equipment.material1,equipment.material2].every((mat,n)=>{
    if(!(n===0?equipment.amount1:equipment.amount2))return true
    return !!mat&&isMaterialName(mat)&&manual(mat)>0&&Number.isFinite(manual(mat))
  })
  const semiMissing=NO_SEMI_FINISHED_TIERS.has(level)&&!verified
  if(verified){
    for(const mat of [equipment.material1,equipment.material2])if(mat)semi[mat+":"+level]=manual(mat)
  }
  // 材料市价未维护：该档无递推公式，或任一消耗材料的本档半成品缺失（递推结果为 0）、
  // 或本档原材料市价未录入（引用档公式在原料缺失时仍会递推出非 0 的低价，必须一并拦截防低价误下单）。
  const known = craft[equipment.display_name];
  const fee = localRecipe ? known?.fees[level] : 0;
  let notReady = semiMissing || (localRecipe && (fee == null || (!verified&&!currentTiers.has(level))));
  if (localRecipe && fee == null) warnings.push("配方需要核对");
  if (localRecipe && !verified&&!currentTiers.has(level)) warnings.push("本档为历史参考，需复核价格");

  if (!semiMissing) {
    for (const [mat, amt] of [
      [equipment.material1, equipment.amount1],
      [equipment.material2, equipment.amount2],
    ] as const) {
      if (!isMaterialName(mat) || !amt || amt <= 0) continue;
      const unit = semi[`${mat}:${level}`] ?? 0;
      const rawUnit = rawMap[`${mat}:${level}`] ?? 0;
      const subtotal = materialCost(semi, mat, amt, level);
      materialCostPerUnit += subtotal;
      materials.push({ material: mat, amount: amt, semiFinishedUnitPrice: round2(unit), subtotal: round2(subtotal) });
      // 半成品递推为 0（无公式/无原料），或本档原材料市价未录入（=0）
      if (!(unit > 0) || (!verified&&!(rawUnit > 0))) {
        notReady = true;
        warnings.push(`材料「${mat}」${level} 暂无半成品市场价，请在后台补充原材料价格`);
      }
    }
  }
  if (semiMissing) {
    warnings.push(`${level} 装备的半成品材料市价暂未维护，请在后台补充原材料价格`);
  }

  if (!materials.length) notReady = true;
  if (fee) materialCostPerUnit += fee;

  // 3. 神器部分：按装备等级对应的大等级取价；神器数量为 0 表示无需神器，成本计 0
  let artifactCostPerUnit = 0;
  const artifactAmount = equipment.artifact_amount ?? 1;
  if (artifactAmount > 0 && !equipment.artifact_key) {
    notReady = true;
    warnings.push("待核对神器名称");
  }
  if (equipment.artifact_key && artifactAmount > 0) {
    const artTier = resolveArtifactTier(level);
    if (artTier !== null) {
      const artRow = artifactPrices.find((a) => a.artifact_key === equipment.artifact_key);
      if (!artRow) {
        warnings.push("神器暂按 0 计价 · "+equipment.artifact_key+" 缺价格行，成本待核");
      } else {
        const col = `price_t${artTier}` as const;
        const raw = artRow[col];
        const p = typeof raw === "number" ? raw : Number(raw);
        const artUnit = Number.isFinite(p) && p>0 ? p : 0;
        if (artUnit <= 0) {
          warnings.push("神器暂按 0 计价 · "+equipment.artifact_key+" T"+artTier+"，成本待核");
        }
        artifactCostPerUnit = artUnit * artifactAmount;
      }
    }
  }

  // 查询状态只展示待询价，避免旧占位金额流入明细、合计与利润排名。
  const placeholder = 0;
  const baseCostPerUnit = notReady ? placeholder : materialCostPerUnit + artifactCostPerUnit;
  const baseMaterialCostPerUnit = notReady ? placeholder : materialCostPerUnit;
  const baseArtifactCostPerUnit = notReady ? 0 : artifactCostPerUnit;
  const baseWithoutArtifact = notReady ? placeholder : materialCostPerUnit;

  const memberMarkup = typeof input.memberMarkup === "number" ? input.memberMarkup : markups.marketMarkup;
  const costPerUnit = baseCostPerUnit;
  const costPerUnitWithoutArtifact = baseWithoutArtifact;
  const materialCostPerUnitOut = baseMaterialCostPerUnit;
  const artifactCostPerUnitOut = baseArtifactCostPerUnit;

  const market = 1 + markups.marketMarkup;
  const marketPricePerUnit = costPerUnit * market;
  const memberPricePerUnit = costPerUnit * (1 + memberMarkup);
  const discountRate = notReady ? null : marketPricePerUnit > 0 ? memberPricePerUnit / marketPricePerUnit : null;

  return {
    equipment,
    level,
    quantity: qty,
    materials,
    materialCostPerUnit: round2(materialCostPerUnitOut),
    artifactCostPerUnit: round2(artifactCostPerUnitOut),
    costPerUnit: round2(costPerUnit),
    costPerUnitWithoutArtifact: round2(costPerUnitWithoutArtifact),
    materialCostTotal: round2(materialCostPerUnitOut * qty),
    artifactCostTotal: round2(artifactCostPerUnitOut * qty),
    costTotal: round2(costPerUnit * qty),
    costTotalWithoutArtifact: round2(costPerUnitWithoutArtifact * qty),
    guildPricePerUnit: round2(costPerUnit * (1 + markups.guildMarkup)),
    guildPriceTotal: round2(costPerUnit * (1 + markups.guildMarkup) * qty),
    resellerPricePerUnit: round2(costPerUnit * (1 + markups.resellerMarkup)),
    resellerPriceTotal: round2(costPerUnit * (1 + markups.resellerMarkup) * qty),
    marketPricePerUnit: round2(marketPricePerUnit),
    marketPriceTotal: round2(marketPricePerUnit * qty),
    memberPricePerUnit: round2(memberPricePerUnit),
    memberPriceTotal: round2(memberPricePerUnit * qty),
    discountRate: discountRate === null ? null : Math.round(discountRate * 1000) / 1000,
    notReady,
    levelName: input.levelName ?? null,
    warnings,
  };
}
