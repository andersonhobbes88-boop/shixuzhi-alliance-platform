import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { database } from './database.mjs'
import { seedAllianceDemo } from './alliance-demo-seed.mjs'

process.env.SX_DEMO_ALLIANCE = '1'
const db = await database()
try {
  await db.exec(await readFile(new URL('../migrations/20270101_alliance_core.sql', import.meta.url), 'utf8'))
  await db.exec(await readFile(new URL('../migrations/20270101_alliance_identity.sql', import.meta.url), 'utf8'))
  const ledger = await readFile(new URL('../migrations/20270101_alliance_ledger_orders.sql', import.meta.url), 'utf8')
  await db.exec(ledger.replace(/grant execute on function public\.alliance_complete_service_order\(text, integer\) to service_role;\s*/g, ''))
  await db.query("insert into member_levels(id,name,markup) values(1,'演示等级',0.3)")
  const seeded = await seedAllianceDemo(db)
  assert.equal(seeded.accounts.length, 4)
  assert.equal(seeded.orderCount, 3)
  assert.equal(seeded.pointEntryCount, 4)
  assert.equal(seeded.ratingCount, 2)
  assert.equal(Number((await db.query('select count(*) from alliance_service_orders')).rows[0].count), 3)
  assert.equal(Number((await db.query('select count(*) from alliance_ratings')).rows[0].count), 2)
  assert.equal(Number((await db.query('select count(*) from alliance_point_entries')).rows[0].count), 4)
  const policy = (await db.query("select allow_multiple_providers,max_providers,min_claim_quantity,status from alliance_service_orders where id='demo-order-wood-001'")).rows[0]
  assert.equal(policy.allow_multiple_providers, true)
  assert.equal(policy.max_providers, 3)
  assert.equal(policy.min_claim_quantity, 30)
  assert.equal(policy.status, 'partially_assigned')
  const balance = (await db.query("select * from public.alliance_point_snapshot('member:' || (select id from members where login_name='demoorg'))")).rows[0]
  assert.equal(Number(balance.balance), 570)
  console.log('PASS alliance demo seed', JSON.stringify({
    checksum: seeded.checksum,
    accounts: seeded.accounts.map(account => ({ loginName: account.loginName, password: account.password, role: account.role })),
    orders: seeded.orderCount,
    ratings: seeded.ratingCount,
    organizationPoints: Number(balance.balance),
  }, null, 2))
} finally {
  await db.close()
}

