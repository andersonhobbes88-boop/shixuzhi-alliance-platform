import { createHash } from 'node:crypto'
import { listings, check, type Config, type Tape, type PlanRow } from './shared'
import archive from './archive.json'
import images from '../catalog/house-images.json'
const index = Object.fromEntries(listings.map((x) => [x.id, x]))
import { cities, sources, type Tick } from './shared'
export type Prices = {
  seen: string[]
  data: Record<string, Record<string, Tick[]>>
  review: { city: string; id: string; why: string }[]
}
type Row = Record<string, unknown>
const val = (x: unknown) => {
  if (x === null || x === undefined || x === '' || x === '—') return null
  if (
    !['string', 'number'].includes(typeof x) ||
    !/^\d+(\.\d+)?$/.test(String(x)) ||
    !Number.isFinite(Number(x)) ||
    Number(x) > 1e13
  )
    throw Error('数值错误')
  return Number(x)
}
export function csv(s: string) {
  const rows: string[][] = []
  let word = '',
    line: string[] = [],
    quoted = false
  for (let i = 0; i <= s.length; i++) {
    const ch = s[i] ?? '\n'
    if (ch === '"') {
      if (quoted && s[i + 1] === '"') {
        word += '"'
        i++
      } else quoted = !quoted
    } else if (!quoted && (ch === ',' || ch === '\n')) {
      line.push(word.trim())
      word = ''
      if (ch === '\n') {
        if (line.some(Boolean)) rows.push(line)
        line = []
      }
    } else word += ch
  }
  check(!quoted && rows.length > 1, 'CSV 格式不完整')
  const names = rows.shift()!
  check(new Set(names).size === names.length, 'CSV 表头重复')
  return rows.map((v) => {
    check(names.length === v.length, 'CSV 列数不一致')
    return Object.fromEntries(names.map((n, i) => [n, v[i]]))
  })
}
export function importQuotes(old: Partial<Prices>, city: string, text: string, now = Date.now()) {
  check(
    cities.some((c) => c === city),
    '请选择城市',
  )
  text = text.replace(/^\uFEFF/, '').trim()
  const key = createHash('sha256')
    .update(city + '\n' + text)
    .digest('hex')
  const s: Prices = {
    seen: old.seen || [],
    data: { ...old.data, [city]: { ...old.data?.[city] } },
    review: old.review || [],
  }
  check(!s.seen.includes(key), '该城市已上传此批文件')
  const obj = /^[{[]/.test(text) ? JSON.parse(text) : csv(text)
  const rows: Row[] = Array.isArray(obj)
    ? obj
    : Object.entries(obj).map(([n, v]) => {
        check(
          Array.isArray(v) && v.length === 7 && Array.isArray(v[0]) && Array.isArray(v[1]),
          '仅支持采集助手记录或行情行数组',
        )
        return {
          编号: n,
          时间: v[6],
          原始最低: v[0].length ? Math.min(...v[0].map((p: number[]) => Number(p[0]))) : null,
          求购最高: v[1].length ? Math.max(...v[1].map((p: number[]) => Number(p[0]))) : null,
          '24小时均价': v[2],
          '24小时量': v[3],
          '28天均价': v[4],
          '28天量': v[5],
        }
      })
  check(rows.length > 0 && rows.length <= 3000, '批次行数不合适')
  const market = s.data[city],
    used = new Set<string>(),
    review: Prices['review'] = []
  let count = 0
  for (const r of rows) {
    check(r && typeof r === 'object', '存在不能识别的记录')
    const id =
      'm' +
      String(r.编号 ?? r.id ?? '')
        .replace(/^m/, '')
        .replace(/^0+(?=\d)/, '')
    check(!used.has(id), '批次内有重复编号，整批取消')
    used.add(id)
    try {
      const known = index[id]
      check(
        known &&
          (!(r.城市 ?? r.city) || (r.城市 ?? r.city) === city) &&
          (!(r.类别 ?? r.kind) || (r.类别 ?? r.kind) === known.kind),
        '城市或物品无法对应',
      )
      const name = r.原名 ?? r.商品名 ?? r.name
      check(name === undefined || name === known.name, '名称与编号不符')
      const tier = r.tier ?? (r.等级 !== undefined ? String(r.等级) + '.' + (r.附魔 || 0) : undefined)
      check(tier === undefined || known.tiers.includes(String(tier).replace(/^T/, '')), '档位不符')
      const t = String(r.时间 ?? r.采集时间 ?? r.at).replace(' ', 'T')
      check(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|\+08:00)?$/.test(t), '采集时间格式错误')
      const stamp = Date.parse(/Z|\+08:00/.test(t) ? t : t + '+08:00')
      check(
        Number.isFinite(stamp) &&
          stamp <= now &&
          new Date(stamp + (t.endsWith('Z') ? 0 : 28800000)).toISOString().startsWith(t.slice(0, 19)),
        '采集时间无效',
      )
      const series = market[id] ? [...market[id]] : city === cities[0] && baseline[id] ? [baseline[id]] : []
      check(!series.length || stamp > Date.parse(series[0].at), '过期或重复采样')
      const x: Tick = {
        id,
        at: new Date(stamp).toISOString(),
        ask: val(r.寄售原始最低 ?? r.原始最低 ?? r.ask),
        bid: val(r.求购最高 ?? r.bid),
        avg: val(r['24小时均价'] ?? r.avg),
        vol: val(r['24小时成交量'] ?? r['24小时量'] ?? r.vol),
        long: val(r['28天均价'] ?? r.long),
        units: val(r['28天成交量'] ?? r['28天量'] ?? r.units),
        flag: '',
      }
      check(
        [x.ask, x.bid, x.avg, x.long].some((v) => v !== null) && ![x.ask, x.bid, x.avg, x.long].includes(0),
        '无可靠价格',
      )
      check(
        [x.units, x.vol].every((v) => v === null || Number.isSafeInteger(v)),
        '成交量必须是整数',
      )
      check(!x.ask || !x.bid || x.bid < x.ask, '买卖价冲突')
      check(
        (!x.vol || !!x.avg) &&
          (!x.units || !!x.long) &&
          (!x.vol || (!x.units && !x.long) || x.units == null || x.units >= x.vol),
        '成交口径冲突',
      )
      check(!['异常', '拒绝'].includes(String(r.状态 ?? r.flag)) && r.invalid !== true, '采集异常')
      const sourceFlag = String(r.状态 ?? r.flag ?? '')
      x.flag = !['', '正常', '观察', '活跃', '成交活跃', '已采集'].includes(sourceFlag)
        ? '采集待核'
        : !x.avg || !x.vol
          ? '成交不足'
          : '已采集'
      market[id] = series
      series.unshift(x)
      series.length = Math.min(28, series.length)
      count++
    } catch (e) {
      review.push({ id: index[id] ? id : '未知', city, why: e instanceof Error ? e.message : '行格式有误' })
    }
  }
  // 只有至少一条记录真正进入行情序列才记入批次指纹。
  // 全部无价/待核的批次允许管理员修正源文件后重试，避免 count=0 后被永久锁死。
  if (count > 0) s.seen = [key, ...s.seen].slice(0, 128)
  // A stale row cannot clear a newer review. Keep at most one reason per city and item.
  const untouched = new Set(review.filter((r) => r.why === '过期或重复采样').map((r) => r.id))
  const rejected = review.filter((r) => r.why !== '过期或重复采样')
  s.review = [
    ...new Map(rejected.map((r) => [r.id, r])).values(),
    ...s.review.filter((v) => v.city !== city || (!used.has(v.id) && v.id !== '未知') || untouched.has(v.id)),
  ]
  check(count > 0 || review.some((x) => x.why !== '过期或重复采样'), '没有较新的采样')
  return { state: s, count, review: review.length, errors: review }
}

const baseline: Record<string, Tick> = Object.fromEntries(archive.map((x) => [x.id, x]))
export const ids: Record<string, string> = Object.fromEntries(
  Object.entries(images.mat)
    .filter(([k]) => k.startsWith('raw'))
    .map(([k, v]) => [k.slice(3, 4) + ':' + k.slice(4), v]),
)
export function withArchive(s: Partial<Prices>): Tape {
  const a = Object.fromEntries(archive.map((x) => [x.id, [x]]))
  return { ...s.data, [cities[0]]: { ...a, ...s.data?.[cities[0]] } }
}
const day = 86400000
const over = (x: number, y: number, p: number) => Math.abs(x - y) * 100 > y * p + 1e-7
export function status(t: Tick[], cfg: Config, now = Date.now()) {
  const a = t[0],
    b = t[1]
  if (!a) return '未采集'
  if (now - Date.parse(a.at) > day || Date.parse(a.at) > now) return '采样过期'
  if (['采集待核', '复核', '暂停'].includes(a.flag)) return '采集待核'
  if (!a.avg || !a.vol || a.vol < cfg.volume) return '24小时成交不足'
  if (a.long != null || a.units) {
    if (!a.long || !a.units || a.units < a.vol) return '28天数据不全'
    if (over(a.avg, a.long, cfg.monthly)) return '偏离28天均价'
  } else {
    if (
      !b?.avg ||
      !b.vol ||
      ['采集待核', '复核', '暂停'].includes(b.flag) ||
      (b.long != null && (!b.units || b.units < b.vol || over(b.avg, b.long, cfg.monthly))) ||
      b.vol < cfg.volume ||
      now - Date.parse(b.at) > day ||
      Date.parse(a.at) - Date.parse(b.at) < 21600000
    )
      return '缺28天均价，需间隔6小时的两次有效采样'
    if (over(a.avg, b.avg, cfg.daily)) return '相邻均价异常'
  }
  return ''
}
export function suggest(
  s: Partial<Prices>,
  cfg: Config,
  follow: Record<string, boolean>,
  raw: { material: string; tier: string; price: number | string }[],
  now = Date.now(),
): PlanRow[] {
  const tape = withArchive(s),
    selected = cfg.source === sources[3] ? cities.slice(0, 3) : [cfg.source]
  const lookup = new Map(raw.map((r) => [r.material + ':' + r.tier, Number(r.price)]))
  return Object.entries(ids).map(([key, id]) => {
    const current = lookup.get(key) ?? 0
    let num = 0,
      den = 0,
      at = '',
      why = ''
    const details: string[] = []
    for (const c of selected) {
      const q = tape[c]?.[id] ?? [],
        a = q[0]
      const msg = s.review?.find((r) => r.id === id && r.city === c)?.why || status(q, cfg, now)
      if (msg && !why) why = c + ' · ' + msg
      if (a) {
        if (!at || Date.parse(a.at) < Date.parse(at)) at = a.at
        details.push(c + ' ' + (a.avg ?? '—') + ' × ' + (a.vol ?? '—'))
        if (a.avg && a.vol) {
          num += a.avg * a.vol
          den += a.vol
        }
      }
    }
    const next = why || !den ? null : Math.round(num / den)
    if (!why && (!current || !next)) why = '缺有效基准'
    if (!why && next && over(next, current, cfg.change)) why = '偏离材料价超过 ' + cfg.change + '%'
    return { key, current, next, why, follow: !!follow[key], at, basis: details.join(' / ') }
  })
}
