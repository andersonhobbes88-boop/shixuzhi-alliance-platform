import { getSupabaseClient } from '@/storage/database/supabase-client'
import type { Rights, Journal, Config } from './shared'
import type { Prices } from './ticker'
export type MarketDoc = Partial<Prices> & {
  semi?: Record<string, number>
  config?: Config
  follow?: Record<string, boolean>
  logs?: Journal[]
  lastDay?: string
}
type Documents = {
  mastery: import('./mastery').Mastery
  market: MarketDoc
  rights: { processing?: Rights; market?: Rights; logs?: Journal[] }
  site: { icp?: string }
}
export type State<K extends keyof Documents> = { bucket: K; rev: number; doc: Documents[K] }
export async function read<K extends keyof Documents>(bucket: K): Promise<State<K>> {
  const { data, error } = await getSupabaseClient().rpc('sx21', { p_action: 'read', p: { bucket } })
  if (error || !data) throw Error('请检查增量脚本及数据库连接')
  return data as State<K>
}
export async function commit<K extends keyof Documents>(
  s: State<K>,
  changes?: { key: string; previous: number; price: number }[],
) {
  const { data, error } = await getSupabaseClient().rpc('sx21', { p_action: 'commit', p: { ...s, changes } })
  if (error || !data) throw Error('保存失败，数据可能已更新，请刷新后重新预览')
}
export function log(doc: { logs?: Journal[] }, by: string, event: string, details: string[]) {
  doc.logs = [{ at: new Date().toISOString(), event, details, by }, ...(doc.logs ?? [])].slice(0, 120)
}
export function emptyRights(): Rights {
  return { enabled: true, levels: [], users: {} }
}
export async function exception(key: 'processing' | 'market', id: number, level?: number | null) {
  const r = (await read('rights')).doc[key] ?? emptyRights()
  if (!r.enabled) return false
  const u = r.users[id]
  if (u && (!u.until || Date.now() < u.until)) return u.mode === 'allow'
  if (key === 'processing') return level != null && r.levels.includes(level)
  return null
}
