import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { calcCost } from '../src/lib/calc/engine';
import { EQUIPMENT_LEVELS, type EquipmentLevel, type Equipment, type MaterialPriceRow, type ArtifactPriceRow } from '../src/lib/calc/types';
import { getSalesBlock } from '../src/lib/calc/sales';
import { operatingWindow, type OperatingItem } from '../src/lib/calc/operating-windows';
import { analyzeMarketItems, summarizeMarketItems } from '../src/lib/calc/market';
import { matchEquipment, pLevelCandidates } from '../src/lib/parse/fuzzy-match';
import { currentTiers } from '../src/lib/catalog/craft';
import { itemName,goodsLabel } from '../src/lib/catalog/goods';
import { planPrices, impact } from '../src/lib/catalog/import-plan';

const catalog: {equipment:Equipment[];material_prices:MaterialPriceRow[];artifact_prices:ArtifactPriceRow[];
  material_markups:{material:string;tier_group:string;markup_pct:number}[];tier_sale_switches:{level:string;on_sale:boolean}[]}
  =JSON.parse(readFileSync('local/catalog.json','utf8'));
const {equipment,material_prices:materialPrices,artifact_prices:artifactPrices}=catalog;
const markups={guildMarkup:.3,resellerMarkup:.55,marketMarkup:.65};
const materialMarkups={__wangdi:1,...Object.fromEntries(catalog.material_markups.map(r=>[r.material+':'+r.tier_group,r.markup_pct]))};
const inputs={materialPrices,artifactPrices,markups,materialMarkups};
const find=(name:string)=>equipment.find(e=>e.display_name===name)!;
const quote=(name:string,level:EquipmentLevel)=>calcCost({...inputs,equipment:find(name),level,quantity:1});
assert.equal(equipment.length,152);
assert.equal(materialPrices.filter(p=>currentTiers.has(p.tier)).length,65);
assert.equal(materialPrices.filter(p=>!currentTiers.has(p.tier)).length,70);
assert.equal(matchEquipment("无敌头",equipment).equipment?.id,3);
assert.equal(matchEquipment("远征骑士头盔",equipment).equipment?.id,3);
assert.equal(matchEquipment("远征",equipment).equipment,undefined);
assert.equal(itemName("7级深渊钥匙").pending,true);
assert.equal(goodsLabel("稀有4级金洞地图"),"4级金洞地图 · 稀有");
assert.equal(quote("远征头","T6.2").costTotal,395305.70);
assert.equal(quote("猎弓","T6.2").costTotal,945902.36);
assert(getSalesBlock(find("远征头"),"T6.0").blocked);
assert(!quote("断罪斧","T7.2").notReady);
assert.equal(quote("断罪斧","T7.2").artifactCostTotal,0);
assert(quote("远征头","T7.3").notReady);
assert(quote("远征头","T6.0").notReady);
assert(quote("远征头","T6.4").notReady);
for (const [n,levels] of [[7,['T4.3','T5.2','T6.1']],[8,['T5.3','T6.2','T7.1']]] as const) {
  for (const lv of levels) assert(pLevelCandidates(n).includes(lv));
}
const plan=planPrices('materials',[{'档位':'4.2',铁:0,木:''}],materialPrices,artifactPrices);
assert.equal(plan.materials.length,1);
assert.equal(plan.zeros,1);
assert(impact(plan,materialPrices,artifactPrices,equipment,materialMarkups,1,.8).some(x=>x.includes('铁:T6.2')));
assert(calcCost({...inputs,equipment:find("远征头"),level:"T6.2",materialPrices:plan.afterRaw,quantity:1}).notReady);
for(const rows of [[{档位:'T6.2',铁:'-1'}],[{档位:'T6.2'},{档位:'6.2'}],[{档位:'T4.1',木:'23元'}]]){
  assert.throws(()=>planPrices('materials',rows,materialPrices,artifactPrices));
}
assert.throws(()=>planPrices('artifacts',[{KEY:'无此神器'}],materialPrices,artifactPrices));
const restored=planPrices('artifacts',[{KEY:'断罪斧',T7:1000,T6:''}],materialPrices,artifactPrices);
assert.equal(restored.changedArts.length,1);
assert.equal(restored.changedArts[0].price_t6,artifactPrices.find(a=>a.artifact_key==='断罪斧')?.price_t6);
const market=analyzeMarketItems([
  {name:'断罪斧',equipmentId:96,baseLevel:7,enchant:2,quantity:50,unitPrice:10000000},
  {name:'远征头',equipmentId:3,baseLevel:6,enchant:2,quantity:3,unitPrice:400000}
],{...inputs,equipment});
assert(market[0].profitRate!==null);
const report=summarizeMarketItems(market);
assert.equal(report.ok,2);
assert.equal(report.notReady,0);
assert.equal(report.weightedRate,Math.round(10000*market.reduce((n,i)=>n+i.profit!*i.quantity,0)/market.reduce((n,i)=>n+i.cost!*i.quantity,0))/100);
const now=Date.UTC(2026,11,16);
const line:OperatingItem={order_id:1,item_id:1,order_no:'A',equipment_name:'模拟',level:'T6.2',quantity:1,price_total:100,
  promo_reward:6,phase:'made',delivered_at:new Date(now-86400000).toISOString(),status:'active',note:null,actual:70,reserve_loss:0,review:false,picks:[]};
const sample=[line,{...line,item_id:2},{...line,item_id:3,status:'cancelled'},{...line,order_id:2,actual:null},
  {...line,order_id:3,delivered_at:new Date(now-9*86400000).toISOString(),actual:120},{...line,order_id:4,delivered_at:null,reserve_loss:5}];
const week=operatingWindow(sample,7,now),month=operatingWindow(sample,28,now);
assert.equal(week.profit,54);
assert.equal(week.unpriced,100);
assert.equal(week.rate,.245);
assert.equal(month.loss,26);
assert(month.red);
const preflight=operatingWindow([{...line,order_id:10,actual:125,delivered_at:null,reserve_loss:5},
  {...line,order_id:11,actual:20,recorded_at:line.delivered_at,status:"cancelled"}],7,now);
assert.equal(preflight.reserved,25);
assert.equal(preflight.writeoffs,20);
assert.equal(preflight.profit,-20);
assert(preflight.red);
const open=new Set(catalog.tier_sale_switches.filter(r=>r.on_sale).map(r=>r.level));
let priced=0,check=0,disabled=0;
for(const eq of equipment)for (const level of EQUIPMENT_LEVELS) {
 const r=calcCost({...inputs,equipment:eq,level,quantity:1});
 assert(Number.isFinite(r.costTotal)&&Number.isFinite(r.memberPriceTotal));
 assert(r.notReady ? r.costTotal===0 && r.memberPriceTotal===0 : r.costTotal>0);
 if(!open.has(level)||getSalesBlock(eq,level).blocked) disabled++;
 else if(r.notReady)check++;
 else priced++;
}
console.log('PASS names, fees, zero artifact fallback, levels, import impact, black market, 7/28 days');
console.log({priced,check,disabled,total:priced+check+disabled});
