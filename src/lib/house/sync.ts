import { createHash } from 'node:crypto'
import { listMaterialPrices } from '@/lib/data/pricing'
import { dateCN, defaults, check } from './shared'
import { importQuotes, suggest } from './ticker'
import { read, commit, log, type State } from './store'
export async function preview(s: State<'market'>) {
  const config = { ...defaults, ...s.doc.config }
  const rows = suggest(s.doc, config, s.doc.follow ?? {}, await listMaterialPrices())
  const hash = createHash('sha256')
    .update(JSON.stringify([s.rev, rows]))
    .digest('hex')
  return {
    config,
    semi: s.doc.semi ?? {},
    hash,
    rev: s.rev,
    rows,
    logs: s.doc.logs ?? [],
    review: s.doc.review ?? [],
  }
}
export async function upload(city: string, text: string, by: string) {
  const s = await read('market')
  const r = importQuotes(s.doc, city, text)
  Object.assign(s.doc, r.state)
  log(
    s.doc,
    by,
    city + ' 采集 ' + r.count + ' 项，跳过 ' + r.review + ' 项',
    r.errors.map((x) => x.id + ' ' + x.why),
  )
  await commit(s)
  return { message: '已采集 ' + r.count + ' 项，跳过 ' + r.review + ' 项。材料价未改变。' }
}
export async function apply(s: State<'market'>, by: string, hash?: string) {
  const { config, rows, hash: proof } = await preview(s)
  if (hash !== undefined) check(hash === proof, '预览已过期，请重新预览')
  const changes = rows.flatMap((r) =>
    r.follow && !r.why && r.next && r.next !== r.current
      ? [{ key: r.key, previous: r.current, price: r.next }]
      : [],
  )
  const message =
    config.source +
    ' · 同步 ' +
    changes.length +
    ' 格，保留异常 ' +
    rows.filter((r) => r.follow && r.why).length +
    ' 格'
  log(
    s.doc,
    by,
    message,
    rows
      .filter((r) => r.follow)
      .map(
        (r) =>
          r.key + ' ' + r.current + ' → ' + (r.why ? '保留 ' + r.why : r.next) + ' ' + r.basis + ' ' + r.at,
      ),
  )
  await commit(s, changes)
  return { message }
}
export async function tick(now = Date.now()) {
  const s = await read('market'),
    c = { ...defaults, ...s.doc.config }
  const t = dateCN(new Date(now).toISOString()),
    day = t.slice(0, 10)
  if (!c.auto || t.slice(11) < c.time || (s.doc.lastDay && s.doc.lastDay >= day))
    return { message: '未到执行时间或当日已处理' }
  s.doc.lastDay = day
  return apply(s, '北京时间定时任务')
}
