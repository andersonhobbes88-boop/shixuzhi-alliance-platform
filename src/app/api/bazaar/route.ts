import { NextRequest, NextResponse } from 'next/server'
import { timingSafeEqual } from 'node:crypto'
import { z } from 'zod'
import {
  ADMIN_PERMISSIONS as A,
  requireAnyPermission,
  requireSuperAdmin,
  gateByPolicy,
} from '@/lib/auth/permissions'
import { getSupabaseClient } from '@/storage/database/supabase-client'
import { check, sources, defaults, cities, type Tape } from '@/lib/house/shared'
import { read, commit, log, emptyRights } from '@/lib/house/store'
import { ids, withArchive, status } from '@/lib/house/ticker'
import { preview, apply, tick, upload } from '@/lib/house/sync'
export const dynamic = 'force-dynamic'
const send = (data: unknown, status = 200, extraHeaders?: Record<string, string>) =>
  NextResponse.json(data, {
    status,
    headers: { 'Cache-Control': 'private, no-store', ...extraHeaders },
  })
const edit = () => requireAnyPermission([A.price, A.priceEdit])
const view = () => requireAnyPermission([A.price, A.priceEdit, A.priceView, A.priceMarkupEdit])
function denied(e: unknown) {
  const code =
    (e as { status?: number })?.status ?? (e instanceof Error && e.name === 'AdminAuthError' ? 401 : 400)
  return send(
    {
      error:
        code === 401 || code === 403
          ? '无权操作或需要敏感验证'
          : e instanceof Error &&
              !(e instanceof z.ZodError) &&
              !(e instanceof SyntaxError) &&
              e.message.length < 70
            ? e.message
            : '请求或数据格式错误',
    },
    code && code >= 400 && code < 600 ? code : 400,
  )
}
export async function GET(req: NextRequest) {
  try {
    const k = req.nextUrl.searchParams.get('view')
    if (k === 'site') return send({ icp: (await read('site')).doc.icp ?? '' })
    if (k === 'rights') {
      await requireSuperAdmin()
      const s = await read('rights')
      const client = getSupabaseClient()
      const [levels, members] = await Promise.all([
        client.from('member_levels').select('id,name'),
        client.from('members').select('id,name').eq('active', true).order('id'),
      ])
      check(!levels.error && !members.error, '读取名单失败')
      return send({
        rev: s.rev,
        market: s.doc.market ?? emptyRights(),
        processing: s.doc.processing ?? emptyRights(),
        levels: levels.data,
        members: members.data,
        icp: (await read('site')).doc.icp ?? '',
      })
    }
    if (k === 'references') {
      await view()
      const { data, error } = await getSupabaseClient()
        .from('equipment')
        .select('artifact_key,artifact_amount')
      check(!error, '装备读取失败')
      return send([
        ...new Set(
          (data ?? []).filter((x) => x.artifact_amount > 0 && x.artifact_key).map((x) => x.artifact_key),
        ),
      ])
    }
    if (k === 'admin') {
      await view()
      return send(await preview(await read('market')))
    }
    check(!k || k === 'quotes', '未知查询')
    let degraded = false
    const doc = await read('market')
      .then((x) => x.doc)
      .catch(() => {
        degraded = true
        return { data: {}, review: [] }
      })
    // 读到文档不等于读到可用行情。公共页面如果只有 archive 或超过 24 小时的
    // 样本，必须显式标记降级，避免把历史参考数据伪装成实时盘查结果。
    const freshCutoff = Date.now() - 86400000
    const hasFreshSample = Object.values(doc.data ?? {}).some((cityData) =>
      Object.values(cityData ?? {}).some((series) => {
        const at = Array.isArray(series) ? series[0]?.at : undefined
        return typeof at === 'string' && Number.isFinite(Date.parse(at)) && Date.parse(at) >= freshCutoff
      }),
    )
    const degradedReason = degraded ? 'storage' : hasFreshSample ? '' : 'stale'
    degraded = degraded || !hasFreshSample
    const tape: Tape = withArchive(doc)
    const result: Tape = {}
    for (const c of cities) {
      result[c] = {}
      for (const [id, q] of Object.entries(tape[c] ?? {})) {
        const issue = doc.review?.some((x) => x.city === c && x.id === id)
        const label = issue ? '新采样待核' : status(q, defaults) || '成交活跃'
        result[c][id] = q.map(({ id, at, ask, bid, avg, vol, long, units }, i) => ({
          id,
          at,
          ask,
          bid,
          avg,
          vol,
          long,
          units,
          flag: i === 0 ? label : '',
        }))
      }
    }
    return send(result, 200, {
      'X-Alliance-Data-Source': degraded ? 'archive' : 'live',
      'X-Alliance-Data-Degraded': degraded ? '1' : '0',
      'X-Alliance-Data-Degraded-Reason': degradedReason,
    })
  } catch (e) {
    return denied(e)
  }
}
function authorized(req: NextRequest, key: string | undefined) {
  if (
    !key ||
    key.length < 32 ||
    key === process.env.SX21_MASTERY_TOKEN ||
    process.env.SX21_INGEST_TOKEN === process.env.SX21_CRON_TOKEN
  )
    return false
  const a = Buffer.from('Bearer ' + key),
    b = Buffer.from(req.headers.get('authorization') || '')
  return a.length === b.length && timingSafeEqual(a, b)
}
const config = z.object({
  source: z.string().refine((v) => sources.includes(v)),
  auto: z.boolean(),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  volume: z.number().int().min(1).max(1000000),
  monthly: z.number().min(0).max(100),
  daily: z.number().min(0).max(100),
  change: z.number().min(0).max(100),
})
const rights = z.object({
  key: z.enum(['market', 'processing']),
  member: z.number().int().positive().optional(),
  mode: z.enum(['allow', 'deny', 'reset']).optional(),
  days: z.number().int().min(0).max(3650).default(0),
  levels: z.array(z.number().int().positive()).max(100).optional(),
  enabled: z.boolean().optional(),
})
export async function POST(req: NextRequest) {
  try {
    const action = req.nextUrl.searchParams.get('action')
    if (action === 'tick')
      return authorized(req, process.env.SX21_CRON_TOKEN)
        ? send(await tick())
        : send({ error: '调度凭证无效' }, 403)
    if (action === 'ingest' && !authorized(req, process.env.SX21_INGEST_TOKEN))
      return send({ error: '采集凭证无效' }, 403)
    const superOnly = action === 'rights' || action === 'site'
    const admin = action === 'ingest' ? null : superOnly ? await requireSuperAdmin() : await edit()
    if (admin) {
      if (
        req.headers.get('sec-fetch-site') === 'cross-site' ||
        !req.headers.get('content-type')?.startsWith('application/json')
      )
        return send({ error: '不支持的来源' }, 403)
      await gateByPolicy(req, 'price.write')
    }
    check(Number(req.headers.get('content-length') || 0) <= 4000000, '文件过大')
    const text = await req.text()
    check(text.length <= 4000000, '文件过大')
    const by = admin ? '管理员 #' + admin.id : '采集接口'
    if (action === 'ingest') return send(await upload(req.nextUrl.searchParams.get('city') || '', text, by))
    const body = JSON.parse(text)
    if (action === 'upload')
      return send(await upload(z.string().parse(body.city), z.string().parse(body.text), by))
    if (action === 'site') {
      const s = await read('site')
      s.doc.icp = z
        .string()
        .trim()
        .max(48)
        .regex(/^[\u4e00-\u9fa5a-zA-Z0-9\-号 ]*$/)
        .parse(body.icp)
      await commit(s)
      return send({ message: '已保存备案信息' })
    }
    if (action === 'rights') {
      const s = await read('rights')
      check(s.rev === body.rev, '授权有更新，请刷新')
      const x = rights.parse(body),
        r = s.doc[x.key] ?? emptyRights()
      if (x.member && x.mode) {
        const { data } = await getSupabaseClient()
          .from('members')
          .select('id')
          .eq('id', x.member)
          .maybeSingle()
        check(data, '会员不存在')
        if (x.mode === 'reset') delete r.users[x.member]
        else r.users[x.member] = { mode: x.mode, until: x.days ? Date.now() + x.days * 86400000 : 0 }
      } else if (x.key === 'processing' && x.levels && x.enabled !== undefined) {
        r.levels = x.levels
        r.enabled = x.enabled
      } else throw Error('授权参数错误')
      s.doc[x.key] = r
      log(s.doc, by, '更新权限', [JSON.stringify(x)])
      await commit(s)
      return send({ message: '权限已保存' })
    }
    const s = await read('market')
    check(body.rev === s.rev, '行情或价格已变动，请刷新')
    if (action === 'sync') return send(await apply(s, by, z.string().length(64).parse(body.hash)))
    if (action === 'semi') {
      const prices = z
        .record(
          z.string().regex(/^[木铁石棉皮]:T[4-8]\.[0-4]$/),
          z.number().finite().positive().max(1000000000),
        )
        .parse(body.semi)
      log(s.doc, by, '待核档位的半成品单价', [JSON.stringify(s.doc.semi ?? {}), JSON.stringify(prices)])
      s.doc.semi = prices
      await commit(s)
      return send({ message: '已更新备用单价，请另行核对出售开关' })
    }
    if (action === 'config') {
      const keys = z
        .array(z.string().refine((k) => Object.hasOwn(ids, k)))
        .max(135)
        .parse(body.keys)
      s.doc.config = config.parse(body.config)
      s.doc.follow = Object.fromEntries(keys.map((k) => [k, true]))
      log(s.doc, by, '设置跟随 ' + keys.length + ' 格', [JSON.stringify(s.doc.config), ...keys])
      await commit(s)
      return send({ message: '已保存，未勾选的材料保持手动定价' })
    }
    return send({ error: '操作不存在' }, 400)
  } catch (e) {
    return denied(e)
  }
}
