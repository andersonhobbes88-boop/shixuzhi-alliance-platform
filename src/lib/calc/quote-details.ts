import type { CostBreakdown } from "./types";
import { round2 } from "./engine";

// 使用已经核定的会员总价。行项目为每件的售价分摊，不能用于直接读取内部成本。
export function quoteDetails(bd:CostBreakdown, markup:number, showFee:boolean) {
  const factor = bd.notReady ? 0 : 1 + markup;
  const materials = bd.materials.map(m=>({
    material: m.material,
    amount: m.amount,
    unitPrice: round2(m.semiFinishedUnitPrice * factor),
    subtotal: round2(m.subtotal * factor)
  }));
  const artifactUnit = round2(bd.artifactCostPerUnit * factor);
  const remainder = round2(bd.memberPricePerUnit - artifactUnit - materials.reduce((s,m)=>s+m.subtotal,0));
  const crafting = showFee && remainder > 0.05 ? remainder : 0;
  if (!crafting && remainder && materials.length) {
    const last = materials[materials.length - 1];
    last.subtotal = round2(last.subtotal + remainder);
  }
  return {materials,artifactUnit,crafting};
}
