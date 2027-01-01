import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

const sql = async name => readFile(new URL(`../migrations/${name}`, import.meta.url), 'utf8')
const db = new PGlite()
try {
  await db.exec("create role service_role")
  for (const name of [
    '20270101_alliance_catalog.sql',
    '20270101_alliance_core.sql',
    '20270101_alliance_identity.sql',
    '20270101_alliance_ledger_orders.sql',
    '20270103_alliance_auth.sql',
  ]) {
    await db.exec(await sql(name))
  }
  const tables = (await db.query("select tablename from pg_tables where schemaname='public' and tablename like 'alliance_%' order by tablename")).rows.map(row => row.tablename)
  assert.ok(tables.includes('alliance_members'))
  assert.ok(tables.includes('alliance_accounts'))
  const authColumns = (await db.query("select column_name from information_schema.columns where table_schema='public' and table_name='alliance_members'")).rows.map(row => row.column_name)
  assert.ok(authColumns.includes('password_hash'))
  assert.ok(authColumns.includes('admin_permissions'))
  assert.ok(tables.includes('alliance_member_levels'))
  assert.ok(tables.includes('alliance_member_consents'))
  await db.query("insert into alliance_members(display_name,login_name) values('独立测试成员','isolated-test')")
  await db.query("insert into alliance_accounts(account_id,member_id) values('member:1',1)")
  const entry = await db.query(`
    select public.alliance_append_point_entry(
      'member:1', 1, 'silver_exchange', 'credit', 10, 1000,
      'isolated:test', 'isolated:test:credit', '独立迁移测试', '{}'::jsonb
    )
  `)
  assert.ok(entry.rows[0])
  const snapshot = (await db.query("select * from public.alliance_point_snapshot('member:1')")).rows[0]
  assert.equal(Number(snapshot.balance), 10)
  await db.exec(`create table members (id integer primary key, name text not null, login_name text, role text, active boolean, created_at timestamptz default now(), updated_at timestamptz default now());`)
  await db.exec(await sql('20270102_alliance_isolation.sql'))
  await db.query("insert into members(id,name,login_name,role,active) values(7,'兼容新成员','legacy-seven','member',true)")
  const mirrored = (await db.query("select id,login_name from alliance_members where id=7")).rows[0]
  assert.equal(mirrored.login_name, 'legacy-seven')
  console.log('PASS independent alliance migrations and shared compatibility trigger')
} finally {
  await db.close()
}
