import { NextRequest, NextResponse as R } from 'next/server'
import { timingSafeEqual } from 'node:crypto'
import { requireSuperAdmin, gateByPolicy } from '@/lib/auth/permissions'
import { read } from '@/lib/house/store'
import { rowsForDisplay, updateSkills } from '@/lib/house/mastery'
export const dynamic = 'force-dynamic'
export async function GET() {
  try {
    await requireSuperAdmin()
    const s = await read('mastery')
    return R.json({ ...rowsForDisplay(s.doc), rev: s.rev }, { headers: { 'Cache-Control': 'no-store' } })
  } catch {
    return R.json({ error: '需要核心管理员权限并完成增量初始化' }, { status: 403 })
  }
}
export async function POST(req: NextRequest) {
  const q = req.nextUrl.searchParams,
    external = q.get('action') === 'ingest'
  let by = '专精采集器'
  if (external) {
    const token = process.env.SX21_MASTERY_TOKEN,
      a = Buffer.from('Bearer ' + token),
      b = Buffer.from(req.headers.get('authorization') || '')
    if (
      !token ||
      token.length < 32 ||
      [process.env.SX21_CRON_TOKEN, process.env.SX21_INGEST_TOKEN].includes(token) ||
      a.length !== b.length ||
      !timingSafeEqual(a, b)
    )
      return R.json({ error: '采集凭证无效' }, { status: 403 })
  } else
    try {
      if (
        req.headers.get('sec-fetch-site') === 'cross-site' ||
        !req.headers.get('content-type')?.startsWith('application/json')
      )
        throw Error()
      by = '管理员 #' + (await requireSuperAdmin()).id
      if (q.get('action') !== 'preview') await gateByPolicy(req, 'price.write')
    } catch {
      return R.json({ error: '请确认权限与敏感验证' }, { status: 403 })
    }
  try {
    if (Number(req.headers.get('content-length')) > 4000000) throw Error('批次过大')
    const text = await req.text()
    if (text.length > 4000000) throw Error('批次过大')
    const body = external ? { at: q.get('at') ?? '', text } : JSON.parse(text)
    return R.json(await updateSkills(body, by, external, !external && q.get('action') === 'preview'))
  } catch (e) {
    return R.json(
      {
        error:
          e instanceof Error && /^[\u4e00-\u9fff，、 ]+$/.test(e.message)
            ? e.message
            : '格式不符或数据有更新',
      },
      { status: 400 },
    )
  }
}
