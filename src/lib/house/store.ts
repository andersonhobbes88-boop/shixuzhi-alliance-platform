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

function isState<K extends keyof Documents>(value: unknown, bucket: K): value is State<K> {
  if (!value || typeof value !== 'object') return false
  const x = value as { bucket?: unknown; rev?: unknown; doc?: unknown }
  return x.bucket === bucket && Number.isFinite(x.rev) && !!x.doc && typeof x.doc === 'object'
}

/**
 * 将存储层故障转换成可执行的提示。
 * 过去所有 RPC/环境/权限错误都被压成“请检查增量脚本及数据库连接”，
 * 管理员无法判断是没有配置 Supabase、没有部署 sx21，还是 RLS 拒绝了请求。
 * 原始错误只写服务端日志，不把 URL、密钥或 SQL 细节返回给浏览器。
 */
function storageError(bucket: keyof Documents, error: unknown): Error {
  const value = error && typeof error === 'object' ? error as { code?: unknown; message?: unknown; details?: unknown } : {}
  const code = typeof value.code === 'string' ? value.code : ''
  const message = typeof value.message === 'string' ? value.message : error instanceof Error ? error.message : ''
  const lower = `${code} ${message}`.toLowerCase()
  const hint = lower.includes('not set') || lower.includes('environment')
    ? '生产环境缺少 Supabase 连接配置'
    : lower.includes('function') && lower.includes('sx21')
      ? '数据库未部署 sx21 增量存储函数'
      : code === '42501' || lower.includes('permission denied') || lower.includes('row-level security')
        ? '数据库权限或 RLS 策略拒绝访问'
        : lower.includes('fetch failed') || lower.includes('timeout') || lower.includes('network')
          ? '数据库网络连接失败或超时'
          : lower.includes('structure') || lower.includes('结构不兼容')
            ? '数据库返回结构不兼容'
          : '数据库读取失败'
  console.error('house store RPC failed', { bucket, code: code || undefined, message: message || undefined })
  return Error(`${hint}（数据源：${bucket}，请查看管理端健康检查）`)
}

export async function read<K extends keyof Documents>(bucket: K): Promise<State<K>> {
  try {
    const { data, error } = await getSupabaseClient().rpc('sx21', { p_action: 'read', p: { bucket } })
    if (error || !data) throw error ?? Error('empty response')
    if (!isState(data, bucket)) throw Error('sx21 返回结构不兼容')
    return data as State<K>
  } catch (error) {
    throw storageError(bucket, error)
  }
}
export async function commit<K extends keyof Documents>(
  s: State<K>,
  changes?: { key: string; previous: number; price: number }[],
) {
  try {
    const { data, error } = await getSupabaseClient().rpc('sx21', { p_action: 'commit', p: { ...s, changes } })
    if (error || !data) throw error ?? Error('empty response')
  } catch (error) {
    if (error instanceof Error && error.message.includes('数据源：')) throw error
    throw storageError(s.bucket, error)
  }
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
