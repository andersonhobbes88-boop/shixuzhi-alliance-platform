import { strict as a } from 'node:assert'
import { resolveDraft } from '../src/lib/parse/supply'
import { ruleBasedParse, pLevelCandidates } from '../src/lib/parse/fuzzy-match'
import { defaults, cities, sources } from '../src/lib/house/shared'
import { importQuotes, suggest, ids, withArchive, status } from '../src/lib/house/ticker'
import { calcCost } from '../src/lib/calc/engine'
import type { Equipment, EquipmentLevel } from '../src/lib/calc/types'
// 模拟原料价与两个游戏条目，离线执行。无账号，无数据库。
const c = { equipment: [{"id": 1, "category": "板甲", "part": "板甲衣服", "name": "远征", "display_name": "远征甲", "alias": "", "material1": "铁", "amount1": 10, "material2": "石", "amount2": 6, "artifact_key": "", "artifact_amount": 0, "sort_order": 1}, {"id": 94, "category": "武器", "part": "斧头", "name": "长斧", "display_name": "长斧", "alias": "", "material1": "木", "amount1": 16, "material2": "铁", "amount2": 8, "artifact_key": "长斧", "artifact_amount": 1, "sort_order": 93}], material_prices: [...'木铁石棉皮'].flatMap(material=>['T2.0','T3.0', ...[4,5,6,7,8].flatMap(i=>[0,1,2,3,4].map(j=>'T'+i+'.'+j))].map((tier,i)=>({material,tier,price:(i+1)*123}))) }
const eq = c.equipment as unknown as Equipment[]
const byId = new Map(eq.map((x) => [x.id, x]))
const axe = eq.find((x) => x.name === '长斧')!
const p8 = ruleBasedParse('帮我买5件平八的转转斧', eq)
a.equal(p8[0].quantity, 5)
a.equal(p8[0].equipmentId, axe.id)
a.equal(p8[0].pLevel, 8)
a.equal(p8[0].level, undefined)
a.deepEqual(pLevelCandidates(8), ['T4.4', 'T5.3', 'T6.2', 'T7.1', 'T8.0'])
for (const l of pLevelCandidates(8)) {
  const t = ruleBasedParse('帮我买5件' + l + '转转斧', eq)[0]
  a.equal(t.level, l)
  a.equal(t.quantity, 5)
}
a.equal(ruleBasedParse('P7远征甲', eq)[0].pLevel, 7)
const base = {
  materialPrices: c.material_prices,
  artifactPrices: [],
  markups: { marketMarkup: 0.6, guildMarkup: 0.3, resellerMarkup: 0.55 },
  memberMarkup: 0.3,
  materialMarkups: {
    __wangdi: 1,
    '__semi:木:T4.4': 100,
    '__semi:铁:T4.4': 300,
    '__semi:木:T8.0': 500,
    '__semi:铁:T8.0': 540,
  },
  rules: { zeroTierBan: false },
  closedLevels: new Set<string>(),
  stock: {} as Record<string, number>,
  canMake: () => true,
}
const priced = (level: EquipmentLevel) => calcCost({ ...base, equipment: axe, level, quantity: 5 })
const ranked = pLevelCandidates(8).sort((x, y) => priced(x).memberPriceTotal - priced(y).memberPriceTotal)
a(ranked.every((x) => !priced(x).notReady))
a.equal(priced('T4.4').artifactCostTotal, 0)
const stocked = (lv: EquipmentLevel) => ({ 木: 0, ['木:' + lv]: 80, ['铁:' + lv]: 40 })
const choose = (cfg: Partial<typeof base>) => resolveDraft(p8, byId, { ...base, ...cfg })[0].level
a.equal(choose({ stock: stocked(ranked[3]) }), ranked[3])
a.equal(choose({}), ranked[0])
a.equal(choose({ stock: stocked('T4.4') }), 'T4.4')
a.notEqual(choose({ stock: stocked('T4.4'), closedLevels: new Set(['T4.4']) }), 'T4.4')
a.notEqual(choose({ stock: stocked('T4.4'), canMake: (_n?: string, t?: string) => t !== 'T4.4' }), 'T4.4')
a.equal(choose({ stock: stocked('T8.0') }), 'T8.0')
a.equal(choose({ closedLevels: new Set(ranked) }), undefined)
const mix = resolveDraft([...p8, { ...p8[0], level: ranked[0] }], byId, {
  ...base,
  stock: { ...stocked(ranked[0]), ...stocked(ranked[1]) },
})
a.equal(mix[0].level, ranked[1])
a.equal(mix[1].level, ranked[0])
console.log(
  'PASS nickname, quantity, P8 five peers, exact levels, full stock, shortage, switch, manual semi, mastery and shared stock',
)
const key = '铁:T4.1',
  id = ids[key],
  now = Date.parse('2026-12-17T02:00:00+08:00')
a.equal(Object.keys(ids).length, 135)
a.equal(Object.keys(withArchive({})[cities[0]]).length, 630)
const x = {
  id,
  avg: 100,
  vol: 20,
  units: 22,
  long: 100,
  at: new Date(now - 1000).toISOString(),
  ask: 120,
  bid: 80,
}
const put = (v = {}, city = cities[0]) => importQuotes({}, city, JSON.stringify([{ ...x, ...v }]), now).state
const pick = (s = put(), config = defaults, price = 100) =>
  suggest(s, config, { [key]: true }, [{ material: '铁', tier: 'T4.1', price }], now).find(
    (i) => i.key === key,
  )!
a.equal(pick().next, 100)
a.equal(pick().why, '')
a.equal(pick(put({ avg: 120 })).why, '')
for (const v of [
  { flag: '暂停' },
  { flag: '复核' },
  { flag: '无效' },
  { flag: '异常' },
  { avg: 121 },
  { avg: 0 },
  { vol: 19 },
  { avg: null },
  { vol: 30 },
  { units: 4 },
  { at: '2026-12-15T01:00:00Z' },
  { long: 45 },
  { at: '2030-12-15T01:00:00Z' },
  { name: '不存在' },
  { tier: '8.1' },
  { bid: 121 },
  { units: null },
  { vol: 0 },
  { vol: -1 },
]) {
  a(pick(put(v)).why, JSON.stringify(v))
}
const last = put({ long: null, units: 0, at: new Date(now - 7 * 3600000).toISOString() })
a(pick(last).why)
const two = importQuotes(last, cities[0], JSON.stringify([{ ...x, avg: 110, long: null, units: null }]), now)
a.equal(pick(two.state).why, '')
a.throws(() =>
  importQuotes(two.state, cities[0], JSON.stringify([{ ...x, avg: 110, long: null, units: null }]), now),
)
const three = put()
a(pick(three, { ...defaults, source: sources[3] }).why)
Object.assign(
  three.data,
  put({ avg: 120 }, cities[1]).data,
  put({ avg: 90, vol: 40, units: 80 }, cities[2]).data,
)
a.equal(pick(three, { ...defaults, source: sources[3] }).next, 100)
const csv =
  '编号,时间,24小时均价,24小时成交量,28天均价,28天成交量,寄售原始最低,求购最高\n' +
  [id.slice(1), x.at, 100, 20, 100, 22, 120, 80].join(',')
const helper = JSON.stringify({ [id.slice(1)]: [[[120, 8]], [[80, 4]], 100, 20, 100, 22, x.at] })
for (const f of [csv, helper]) a.deepEqual(importQuotes({}, cities[0], f, now).state.data, put().data)
console.log(
  'PASS archive, source weighting, review, thresholds, time, strict price checks, CSV/JSON/collector equivalence',
)
