import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { calcCost } from "../src/lib/calc/engine";
import { EQUIPMENT_LEVELS, type Equipment, type MaterialPriceRow, type ArtifactPriceRow } from "../src/lib/calc/types";
import { getSalesBlock } from "../src/lib/calc/sales";
import { currentTiers, supplyCheck } from "../src/lib/catalog/craft";
import { standardName, artifactName } from "../src/lib/catalog/lookup";

const catalog: {
  equipment: Equipment[];
  material_prices: MaterialPriceRow[];
  artifact_prices: ArtifactPriceRow[];
  material_markups: { material:string; tier_group:string; markup_pct:number }[];
  tier_sale_switches: {level:string; on_sale:boolean}[];
} = JSON.parse(readFileSync("local/catalog.json","utf8"));
const open = new Set(catalog.tier_sale_switches.filter(r=>r.on_sale).map(r=>r.level));
const materialMarkups = {__wangdi:1,...Object.fromEntries(catalog.material_markups.map(r=>[r.material+":"+r.tier_group,r.markup_pct]))};
const inputs = {
  materialPrices:catalog.material_prices, artifactPrices:catalog.artifact_prices, materialMarkups,
  markups:{guildMarkup:.3,resellerMarkup:.55,marketMarkup:.65}, memberMarkup:.3,quantity:1
};
const rows: (string|number)[][] = [["库内ID","选购名","游戏原名","档位","平级","状态","专精核对","原料口径","神器键","配方神器","单件测算成本","加价30%示例","补核原因"]];
const summary: Record<string,number>={};
for (const equipment of catalog.equipment) {
  for (const level of EQUIPMENT_LEVELS) {
    if(!open.has(level) || getSalesBlock(equipment,level).blocked)continue;
    const result=calcCost({...inputs,equipment,level});
    const name=equipment.display_name;
    const check=supplyCheck(name,level);
    const state=result.notReady?"需询价":"可报价";
    const supply=check?"核实现货或外购":"专精达标";
    const key=state+" "+supply;
    summary[key]=(summary[key]??0)+1;
    rows.push([equipment.id,name,standardName(name),level,Number(level[1])+Number(level[3]),state,supply,
      currentTiers.has(level)?"第五版":"历史待核",equipment.artifact_key,artifactName(equipment.artifact_key),
      result.notReady?"":result.costTotal,result.notReady?"":result.memberPriceTotal,result.warnings.join("，")]);
  }
}
const csv=rows.map(row=>row.map(x=>typeof x==="number"?x:'"'+x.replace(/"/g,'""')+'"').join(",")).join("\r\n");
mkdirSync("../本地验收",{recursive:true});
writeFileSync("../本地验收/开放档位核算.csv","\uFEFF"+csv+"\r\n","utf8");
console.log(rows.length-1,summary);
