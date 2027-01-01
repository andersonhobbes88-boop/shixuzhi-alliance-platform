import { database } from './database.mjs'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
const db = await database()
const load = async (n) => db.exec(await readFile('migrations/' + n + '.sql', 'utf8'))
for (let i = 0; i < 2; i++)
  for (const f of ['20261219_bazaar', '20261220_terms', '20261217_frost', '20261218_materials']) await load(f)
const one = async (sql, params = []) => Object.values((await db.query(sql, params)).rows[0])[0]
const state = async () => one('select public.sx21(\'read\',\'{"bucket":"market"}\')')
const commit = (s, changes) =>
  one("select public.sx21('commit',$1::jsonb)", [JSON.stringify({ ...s, changes })])
const key = '铁:T4.1'
await db.exec("insert into material_prices(material,tier,price) values ('铁','T4.1',100)")
const price = () => one('select price::int from material_prices')
let s = await state()
s.doc.follow = { [key]: true }
await commit(s)
s = await state()
await assert.rejects(
  commit(s, [
    { key, previous: 100, price: 101 },
    { key, previous: 102, price: 120 },
  ]),
)
assert.equal(await price(), 100)
await commit(s, [{ key, previous: 100, price: 108 }])
assert.equal(await price(), 108)
await assert.rejects(commit(s))
s = await state()
assert(s.doc.follow[key])
await db.exec('update material_prices set price=109')
await assert.rejects(commit(s, [{ key, previous: 109, price: 110 }]))
assert.equal((await state()).doc.follow[key], undefined)
assert.equal(await price(), 109)
const join = (v) =>
  one('select public.sx21_join($1::jsonb)', [
    JSON.stringify({
      name: '模拟角色',
      login_name: 'sandboxonly',
      password_hash: 'mock-only',
      register: { version: 1, content: 't' },
      privacy: { version: v, content: 'p' },
    }),
  ])
await assert.rejects(join(22))
assert.equal(await one('select count(*)::int from members'), 0)
await join(1)
assert.equal(await one('select count(*)::int from agreement_signatures'), 2)
assert.equal(await one('select count(*)::int from equipment'), 4)
assert.equal(await one('select count(*)::int from artifact_prices'), 3)
await load('recovery/restore_house_images')
await load('recovery/disable_sx21')
console.log(
  'PASS migrations twice, price CAS, manual lock, atomic rollback, dual consent rollback, image restore and safe stop',
)
await db.close()
