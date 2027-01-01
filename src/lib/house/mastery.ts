import seed from '@/lib/catalog/mastery.json'
import { csv } from './ticker'
import { check, type Journal } from './shared'
import { commit, read, log } from './store'
import { supplyCheck } from '@/lib/catalog/craft'
export type Mastery = {
  values?: Record<string, { level: number; at: number; lock: boolean }>
  logs?: Journal[]
}
const valid = new Set(seed.flatMap((e) => ['主:' + e.group, '分:' + e.name]))
export function list(d: Mastery) {
  const groups = Array.from(new Map(seed.map((e) => [e.group, e])).values())
  return [
    ...groups.map((e) => ({ key: '主:' + e.group, label: e.group, base: e.level, group: e.group })),
    ...seed.map((e) => ({ key: '分:' + e.name, label: e.name, base: e.branch, group: e.group })),
  ].map((x) => ({ ...x, level: x.base, lock: false, at: 0, ...d.values?.[x.key] }))
}
export function canMake(d: Mastery, key: string, tier: string) {
  const x = seed.find((x) => x.key === key || x.name === key)
  if (!x) return !supplyCheck(key, tier)
  const v = d.values?.['主:' + x.group]?.level ?? x.level
  return x.tiers.includes(tier) && v >= (Number(tier[1]) - 4) * 25
}
export async function ability() {
  return (await read('mastery')).doc
}
export function rowsForDisplay(d: Mastery) {
  return {
    list: list(d),
    logs: d.logs ?? [],
    equipment: seed.map((e) => ({
      name: e.name,
      group: e.group,
      levels: e.tiers.filter((t) => canMake(d, e.key, t)),
    })),
  }
}
export function parseSkills(text: string) {
  const input = text.replace(/^\uFEFF/, '').trim()
  const a = input.startsWith('[') ? JSON.parse(input) : csv(input)
  check(Array.isArray(a) && a.length && a.length <= 6000, '请提供主专精或分支记录')
  const m = new Map<string, number>()
  function put(k: string, v: unknown) {
    check(
      valid.has(k) &&
        ['string', 'number'].includes(typeof v) &&
        /^\d{1,3}$/.test(String(v)) &&
        Number(v) <= 100,
      '专精名称或等级错误',
    )
    check(!m.has(k) || m.get(k) === Number(v), '同一专精出现冲突等级')
    m.set(k, Number(v))
  }
  for (const x of a) {
    if (x.key) put(x.key, x.level)
    else {
      const group = x.主专精
      if (x.分支) {
        check(
          seed.some((z) => z.name === x.分支 && (!group || group === z.group)),
          '分支与主专精不符',
        )
        put('分:' + x.分支, x.分支等级)
      } else check(group, '缺主专精')
      if (group) put('主:' + group, x.主等级 ?? x.等级)
    }
  }
  return m
}
export async function updateSkills(
  body: { text?: string; at?: string; key?: string; level?: number; lock?: boolean; rev?: number },
  by: string,
  external = false,
  preview = false,
) {
  const s = await read('mastery')
  if (!external) check(s.rev === body.rev, '数据有更新，请刷新')
  const old = s.doc.values ?? {},
    values = { ...old }
  const manual = !external && !body.text
  const stamp = manual ? Date.now() : Date.parse(body.at ?? '')
  check(Number.isFinite(stamp) && stamp <= Date.now() && stamp > 0, '请填写实际采集时间')
  const batch = manual
    ? parseSkills(JSON.stringify([{ key: body.key, level: body.level }]))
    : parseSkills(body.text ?? '')
  const previous = new Map(list(s.doc).map((x) => [x.key, x.level]))
  const details: string[] = []
  let count = 0
  for (const [key, level] of batch) {
    const prev = old[key]
    if (!manual && prev && (prev.lock || stamp <= prev.at)) {
      details.push(key + (prev.lock ? ' 手动锁定' : ' 旧采样'))
      continue
    }
    check(manual || level >= (prev?.level ?? previous.get(key)!), '采集等级回退，请用手动更正确认')
    values[key] = { level, at: stamp, lock: manual && body.lock !== false }
    details.push(key + ' ' + (previous.get(key) ?? '—') + ' → ' + level + (values[key].lock ? ' 已锁定' : ''))
    count++
  }
  const message = '更新 ' + count + ' 项，保留 ' + (batch.size - count) + ' 项'
  if (preview || !count) return { message, details }
  s.doc.values = values
  log(s.doc, by, message, details)
  await commit(s)
  return { message }
}
