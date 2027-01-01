import { readFile } from 'node:fs/promises'
import { createHash, scryptSync, randomBytes } from 'node:crypto'

const fixtureUrl = new URL('./alliance-demo-fixtures.json', import.meta.url)

function hashPassword(password) {
  const salt = randomBytes(16).toString('hex')
  return `${salt}:${scryptSync(password, salt, 64).toString('hex')}`
}

/**
 * Insert a deterministic, local-only alliance scenario into the isolated PGlite database.
 * The caller must only invoke this from local/demo.mjs with SX_DEMO_ALLIANCE=1.
 */
export async function seedAllianceDemo(db) {
  if (process.env.SX_DEMO_ALLIANCE !== '1') return null
  const fixture = JSON.parse(await readFile(fixtureUrl, 'utf8'))
  if (!fixture.demoOnly) throw new Error('拒绝加载非 demoOnly fixtures')

  const accounts = new Map()
  for (const account of fixture.accounts) {
    const row = (await db.query(
      `insert into members(name, note, login_name, password_hash, plain_password, level_id, role, guild, active, level_manual, is_super_admin, can_recycle, balance)
       values($1,$2,$3,$4,$5,1,$6,$7,true,true,$8,true,$9)
       returning id,name,login_name,role,guild`,
      [
        account.displayName,
        `DEMO_ONLY:${account.key}`,
        account.loginName,
        hashPassword(account.password),
        account.password,
        account.role,
        account.guild,
        account.role === 'admin',
        account.key === 'organization' ? 2500000 : 1000000,
      ],
    )).rows[0]
    accounts.set(account.key, row)
  }

  for (const row of accounts.values()) {
    await db.query(
      `insert into alliance_members(id,display_name,login_name,role,active)
       values($1,$2,$3,$4,true)
       on conflict (id) do update set display_name=excluded.display_name, login_name=excluded.login_name, role=excluded.role, active=true`,
      [row.id, row.name, row.login_name, row.role],
    )
    await db.query(
      `insert into alliance_accounts(account_id,member_id,account_kind)
       values($1,$2,'member')
       on conflict (account_id) do update set member_id=excluded.member_id, status='active'`,
      [`member:${row.id}`, row.id],
    )
  }

  const accountId = key => `member:${accounts.get(key).id}`
  const memberId = key => accounts.get(key).id

  for (const entry of fixture.pointEntries) {
    await db.query(
      `insert into alliance_point_entries(account_id,member_id,kind,direction,points,silver_value,source_ref,idempotency_key,memo,metadata)
       values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb)`,
      [accountId(entry.accountKey), memberId(entry.accountKey), entry.kind, entry.direction, entry.points, entry.silverValue, entry.sourceRef, entry.idempotencyKey, entry.memo, JSON.stringify({ demo: true })],
    )
  }

  for (const order of fixture.orders) {
    const assignments = order.assignments.map(item => ({ ...item, providerId: memberId(item.providerKey), providerKey: undefined }))
    const cleanAssignments = assignments.map(({ providerKey: _ignored, ...item }) => item)
    await db.query(
      `insert into alliance_service_orders(id,order_no,buyer_id,buyer_member_id,lines,goods_silver,service_fee_bps,service_fee_silver,service_fee_points,settlement_method,silver_due,points_due,settlement_warning,status,assignments,allow_multiple_providers,max_providers,min_claim_quantity,revision)
       values($1,$2,$3,$4,$5::jsonb,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15::jsonb,$16,$17,$18,1)`,
      [order.id, order.orderNo, accountId(order.buyerKey), memberId(order.buyerKey), JSON.stringify(order.lines), order.goodsSilver, order.serviceFeeBps, order.serviceFeeSilver, order.serviceFeePoints, order.settlementMethod, order.silverDue, order.pointsDue, order.settlementMethod === 'points' ? '本订单使用积分结算，不要再次支付银币' : '', order.status, JSON.stringify(cleanAssignments), order.allowMultipleProviders, order.maxProviders, order.minClaimQuantity],
    )
  }

  for (const rating of fixture.ratings) {
    await db.query(
      `insert into alliance_ratings(id,order_id,rater_id,rater_member_id,rater_display_name,target_id,target_role,stars,selected_templates)
       values($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb)`,
      [rating.id, rating.orderId, accountId(rating.raterKey), memberId(rating.raterKey), accounts.get(rating.raterKey).name, accountId(rating.targetKey), rating.targetRole, rating.stars, JSON.stringify(rating.selectedTemplates)],
    )
  }

  return {
    fixtureVersion: fixture.version,
    accounts: fixture.accounts.map(account => ({ ...account, id: accounts.get(account.key).id })),
    orderCount: fixture.orders.length,
    pointEntryCount: fixture.pointEntries.length,
    ratingCount: fixture.ratings.length,
    checksum: createHash('sha256').update(JSON.stringify(fixture)).digest('hex'),
  }
}
