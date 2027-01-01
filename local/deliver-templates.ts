import assert from 'node:assert/strict'
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs'
import * as XLSX from 'xlsx'
import {buildStyledWorkbook,sheetToJsonWithHeader} from '../src/lib/export-excel'
import {planPrices} from '../src/lib/catalog/import-plan'
import {MATERIAL_TIERS} from '../src/lib/calc/types'
import {csv} from '../src/lib/house/ticker'
import artnames from '../src/lib/catalog/artifact-names.json'
const base='../dev/staging/reference/'
mkdirSync(base,{recursive:true})
const list=csv(readFileSync(base+'望帝原料65项_本地试算.csv','utf8').replace(/^\uFEFF/,''))
const materials=[...'木铁石棉皮']
assert.equal(list.length,65)
const rows=MATERIAL_TIERS.map(t=>[t,...materials.map(m=>{
 const x=list.find(v=>v.材料===m&&v.档位===t)
 return x?Number(x.单价):''
})])
const name='原材料价格'
const file=buildStyledWorkbook([{sheetName:name,title:'望帝 · 2026-12-12 历史参考试算（空格保留原值）',headers:['档位',...materials],rows}])
const read=(buf:Buffer)=>sheetToJsonWithHeader(XLSX.read(buf,{type:'buffer'}).Sheets[name],['档位'])!
const before=MATERIAL_TIERS.flatMap(t=>materials.map(m=>({material:m,tier:t,price:3})))
const check=planPrices('materials',read(file),before,[])
assert.equal(check.changes.length,65);assert.equal(check.afterRaw.filter(x=>x.price===3).length,70);assert.equal(check.zeros,0)
writeFileSync(base+'望帝原料65项_20261212_仅试算.xlsx',file)
const art=Object.entries(artnames).filter(([key])=>['冰封法印','格里斯法杖','极寒魔晶'].includes(key))
const arts=buildStyledWorkbook([{sheetName:'神器价格',title:'冰霜神器补价表（空格保留，未核价按零参与试算）',headers:['神器KEY','系列','T4','T5','T6','T7','T8','配方神器原名（参考）'],rows:art.map(([key,value])=>[key,'冰霜法杖','','','','','',value])}])
const artrows=sheetToJsonWithHeader(XLSX.read(arts,{type:'buffer'}).Sheets['神器价格'],['神器KEY'])!
const orig=art.map(([artifact_key])=>({artifact_key,series:'冰霜法杖',price_t4:17,price_t5:18,price_t6:19,price_t7:20,price_t8:21}))
assert.equal(artrows.length,3)
assert.equal(planPrices('artifacts',artrows,[],orig).changes.length,0)
assert.equal(planPrices('artifacts',artrows.map(x=>({...x,T4:1,T5:2,T6:3,T7:4,T8:5})),[],orig).changes.length,15)
writeFileSync(base+'冰霜神器15格_空白补价.xlsx',arts)
console.log('PASS original workbook APIs, 65/135 test rows, 70 skipped, 15 artifact cells, blanks retain')
