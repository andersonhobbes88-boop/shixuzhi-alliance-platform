import items from '@/lib/catalog/market-list.json'
export const cities = ['望帝前哨站', '阿图姆', '格里', '丹峰城寨']
export const sources = [...cities.slice(0, 3), '三城成交量加权']
export const listings = items
export type Tick = {
  id: string
  at: string
  ask: number | null
  bid: number | null
  avg: number | null
  vol: number | null
  long: number | null
  units: number | null
  flag: string
}
export const defaults = {
  source: sources[0],
  auto: false,
  time: '09:00',
  volume: 20,
  monthly: 30,
  daily: 10,
  change: 20,
}
export type Config = typeof defaults
export const extraTiers = Array.from({ length: 5 }, (_, i) =>
  Array.from({ length: 5 }, (_, j) => 'T' + (i + 4) + '.' + j),
).flat()
export const closed = '请联系游戏网站管理员开通'
export function dateCN(iso: string) {
  return new Date(Date.parse(iso) + 28800000).toISOString().slice(0, 16).replace('T', ' ')
}
export function fmt(x: number | null | undefined) {
  return x == null ? '—' : x.toLocaleString('zh-CN', { maximumFractionDigits: 2 })
}
export type PlanRow = {
  key: string
  current: number
  next: number | null
  follow: boolean
  why: string
  at: string
  basis: string
}
export type Grant = { mode: 'allow' | 'deny'; until: number }
export type Rights = { levels: number[]; enabled: boolean; users: Record<string, Grant> }
export type Journal = { at: string; by: string; event: string; details: string[] }
export type Board = {
  semi: Record<string, number>
  rows: PlanRow[]
  config: Config
  rev: number
  hash: string
  logs: Journal[]
  review: { city: string; id: string; why: string }[]
}
export type Tape = Record<string, Record<string, Tick[]>>
export function expired(t: Tick) {
  return Date.now() - Date.parse(t.at) > 86400000
}
export function check(ok: unknown, msg: string): asserts ok {
  if (!ok) throw new Error(msg)
}
