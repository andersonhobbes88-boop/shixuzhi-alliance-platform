import {database} from './database.mjs'
import {readFile} from 'node:fs/promises'
import assert from 'node:assert/strict'
const db=await database()
const sql=name=>readFile('migrations/'+name+'.sql','utf8')
await db.exec("insert into members(name,balance) values ('隔离模拟',-260);insert into artifact_prices(artifact_key,series,price_t4)values('极寒魔晶','模拟',500)")
for(const f of ['checks/00_before','20261219_bazaar','20261220_terms','20261217_frost','20261218_materials','checks/99_after'])await db.exec(await sql(f))
console.log('PASS full pre/post comparison of protected rows and three artifact keys')
await db.exec('begin;update members set balance=0;')
await assert.rejects(db.exec(await sql('checks/99_after')),/protected row changed/)
await db.exec('rollback')
await db.exec(await sql('checks/99_after'))
console.log('PASS simulated drift blocked and transaction rolled back')
await db.close()