'use client'
import { useEffect, useState } from 'react'
import { currentTiers } from '@/lib/catalog/processing'
import {
  extraTiers,
  cities,
  sources,
  dateCN,
  defaults,
  fmt,
  type Board,
  type Rights,
} from '@/lib/house/shared'
import { ensureSensitiveByPolicy } from '@/lib/ui/sensitive'
import { PublicMarket } from '../calculator/public-market'
async function api(view: string, payload?: unknown) {
  const opts: RequestInit = { cache: 'no-store' }
  if (payload) {
    const token = await ensureSensitiveByPolicy('price.write', '请确认集市、权限或站点配置变动')
    if (token === null) throw Error('已取消')
    opts.method = 'POST'
    opts.body = JSON.stringify(payload)
    opts.headers = { 'Content-Type': 'application/json', ...(token ? { 'X-Sensitive-Token': token } : {}) }
  }
  const res = await fetch('/api/bazaar?' + (payload ? 'action=' : 'view=') + view, opts)
  const result = await res.json()
  if (!res.ok) throw Error(result.error || '读取失败')
  return result
}
const pages = ['行情总览', '数据采集', '异常复核', '同步设置', '同步预览', '操作记录', '待核档定价']
type Props = { edit: boolean; start?: number; dirty?: boolean; reload?: () => void }
export function Bazaar({ edit, start = 0, dirty = false, reload }: Props) {
  const [semi, S] = useState<Record<string, number>>({})
  const [board, B] = useState<Board>(),
    [page, P] = useState(start),
    [city, C] = useState(cities[0]),
    [msg, M] = useState(''),
    [text, F] = useState(''),
    [busy, W] = useState(false),
    [keys, K] = useState<string[]>([]),
    [cfg, G] = useState(defaults),
    [q, Q] = useState('')
  async function load() {
    const b: Board = await api('admin')
    B(b)
    S(b.semi)
    G(b.config)
    K(b.rows.filter((r) => r.follow).map((r) => r.key))
  }
  useEffect(() => {
    void load().catch((e) => M(e.message))
  }, [])
  const pending = board?.rows.filter((r) => r.follow && !r.why && r.next && r.next !== r.current) ?? []
  async function save(action: string, payload: object) {
    if (busy || !edit || !board) return
    if (
      action === 'sync' &&
      !window.confirm('确认按预览更新 ' + pending.length + ' 格？手动锁定与异常格不变。')
    )
      return
    W(true)
    try {
      const x = await api(action, { ...payload, rev: board.rev })
      M(x.message)
      if (action === 'upload') F('')
      await load()
      if (action === 'sync') reload?.()
    } catch (e) {
      M((e as Error).message)
    } finally {
      W(false)
    }
  }
  const visible = (board?.rows ?? []).filter((r) => r.key.includes(q.trim()))
  const changed =
    JSON.stringify(cfg) !== JSON.stringify(board?.config) ||
    keys.slice().sort().join() !=
      board?.rows
        .filter((r) => r.follow)
        .map((r) => r.key)
        .sort()
        .join()
  return (
    <section className="space-y-3 text-sm">
      <div className="card space-y-3 p-4">
        <h2 className="text-base font-semibold">集市价格采集</h2>
        <div className="flex flex-wrap gap-1">
          {pages.map((v, i) => (
            <button
              key={v}
              className={
                'min-h-10 rounded-pill px-3 text-[13px] ' +
                (page === i ? 'bg-accent text-white' : 'bg-black/5')
              }
              onClick={() => P(i)}
            >
              {v}
            </button>
          ))}
        </div>
        <p className="text-xs text-ink-2">
          集市仅作参考。跟随已勾选的原料格，手动改价后自动锁定。其他价格和历史单据保持原样。
        </p>
        {msg && (
          <p role="status" className="text-accent">
            {msg}
          </p>
        )}
        {dirty && <p className="text-warning">有未保存的价格修改，请先保存再同步。</p>}
      </div>
      {page === 0 && <PublicMarket />}
      {board && page !== 0 && (
        <div className="card space-y-3 p-4 [overflow-wrap:anywhere]">
          {page === 1 && (
            <>
              <h3 className="font-medium">上传采集批次</h3>
              <select
                aria-label="采集城市"
                className="input"
                value={city}
                onChange={(e) => C(e.target.value)}
              >
                {cities.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
              <input
                aria-label="行情文件"
                type="file"
                className="block w-full"
                disabled={!edit || busy}
                accept=".json,.csv"
                onChange={async (e) => {
                  const f = e.target.files?.[0]
                  if (f) {
                    if (f.size > 3800000) {
                      M('请拆分为 3.8 MB 以内的批次')
                      F('')
                    } else F(await f.text())
                  }
                  e.target.value = ''
                }}
              />
              <textarea
                aria-label="采集内容"
                className="input h-36"
                disabled={!edit}
                placeholder="上传 UTF-8 的 CSV 或 JSON 文件，也可粘贴内容"
                value={text}
                onChange={(e) => F(e.target.value)}
              />
              <button
                disabled={!edit || busy || !text.trim()}
                className="btn-primary"
                onClick={() => save('upload', { city, text })}
              >
                校验并导入集市
              </button>
              <p className="text-xs text-ink-3">
                外部采集器可用专用凭证推送到
                /api/bazaar?action=ingest&amp;city=城市名。时间较早或重复的记录会跳过。
              </p>
            </>
          )}
          {page === 2 && (
            <>
              <h3>导入待核 {board.review.length} 项</h3>
              {board.review.map((x, i) => (
                <p key={i}>
                  {x.city} · {x.id} · {x.why}
                </p>
              ))}
              <h3>当前不可同步 {board.rows.filter((x) => x.why).length} 格</h3>
              {board.rows
                .filter((x) => x.why)
                .map((r) => (
                  <p key={r.key}>
                    {r.key} · {r.why} · 保留 {fmt(r.current)}
                  </p>
                ))}
            </>
          )}
          {page === 3 && (
            <>
              <fieldset disabled={!edit || busy} className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
                <label>
                  同步来源
                  <select
                    className="input"
                    value={cfg.source}
                    onChange={(e) => G({ ...cfg, source: e.target.value })}
                  >
                    {sources.map((c) => (
                      <option key={c}>{c}</option>
                    ))}
                  </select>
                </label>
                <label className="flex flex-wrap items-center gap-2">
                  <input
                    type="checkbox"
                    checked={cfg.auto}
                    onChange={(e) => G({ ...cfg, auto: e.target.checked })}
                  />
                  每日同步 · 北京时间
                  <input
                    type="time"
                    className="input"
                    value={cfg.time}
                    onChange={(e) => G({ ...cfg, time: e.target.value })}
                  />
                </label>
                {(
                  [
                    ['volume', '24 小时最低成交量'],
                    ['monthly', '相对 28 天均价最大偏差 %'],
                    ['daily', '缺 28 天时两次均价最大偏差 %'],
                    ['change', '相对当前材料价最大偏差 %'],
                  ] as const
                ).map(([k, t]) => (
                  <label key={k}>
                    {t}
                    <input
                      type="number"
                      className="input"
                      min={k === 'volume' ? 1 : 0}
                      max={k === 'volume' ? 1000000 : 100}
                      value={cfg[k]}
                      onChange={(e) => G({ ...cfg, [k]: Number(e.target.value) })}
                    />
                  </label>
                ))}
              </fieldset>
              <p className="text-xs leading-relaxed text-ink-2">
                仅采用 24 小时内的采样。无 28 天均价时需两次有效采样相隔至少 6
                小时。三城加权要求三城均合格。开启定时还需要服务端启用调度。
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <b>跟随 {keys.length} / 135</b>
                <button
                  disabled={!edit}
                  className="btn-secondary"
                  onClick={() => K([...new Set([...keys, ...visible.map((r) => r.key)])])}
                >
                  跟随筛选项
                </button>
                <button
                  disabled={!edit}
                  className="btn-secondary"
                  onClick={() => K(keys.filter((k) => !visible.some((r) => r.key === k)))}
                >
                  锁定筛选项
                </button>
                <button
                  disabled={!edit || busy || dirty || !changed}
                  className="btn-primary"
                  onClick={() => save('config', { config: cfg, keys })}
                >
                  保存设置
                </button>
              </div>
            </>
          )}
          {page === 4 && (
            <>
              <p>
                {board.config.source} · 可更新 {pending.length} 格 · 异常保留{' '}
                {board.rows.filter((r) => r.why && r.follow).length} 格 · 手动锁定{' '}
                {board.rows.filter((r) => !r.follow).length} 格
              </p>
              {changed && <p className="text-warning">请先返回同步设置保存修改</p>}
              <button
                className="btn-primary"
                disabled={!edit || busy || !pending.length || dirty || changed}
                onClick={() => save('sync', { hash: board.hash })}
              >
                确认同步 {pending.length} 格
              </button>
              <button className="btn-secondary" onClick={() => load().catch((e) => M(e.message))}>
                重新预览
              </button>
            </>
          )}
          {(page === 3 || page === 4) && (
            <>
              <input
                aria-label="筛选材料"
                className="input"
                placeholder="筛选材料或档位，例如 铁 或 T4.1"
                value={q}
                onChange={(e) => Q(e.target.value)}
              />
              <div className="max-h-[62dvh] divide-y divide-line-soft overflow-y-auto">
                {visible
                  .sort((a, b) => (page === 4 ? Number(b.follow) - Number(a.follow) : 0))
                  .map((r) => (
                    <label key={r.key} className="flex items-center gap-2 py-3">
                      {page === 3 && (
                        <input
                          type="checkbox"
                          disabled={!edit || busy}
                          checked={keys.includes(r.key)}
                          onChange={(e) =>
                            K(e.target.checked ? [...keys, r.key] : keys.filter((k) => k !== r.key))
                          }
                        />
                      )}
                      <span className="min-w-0">
                        <b>{r.key}</b> · {fmt(r.current)} → {fmt(r.next)} ·{' '}
                        {page === 4 && !r.follow ? '手动锁定' : r.why ? '保留原价' : '可跟随'}
                        <span className={'block text-xs ' + (r.why ? 'text-warning' : 'text-ink-2')}>
                          {r.why || '采样合格'} {r.at && dateCN(r.at)} {r.basis}
                        </span>
                      </span>
                    </label>
                  ))}
              </div>
            </>
          )}
          {page === 6 && (
            <>
              <p>
                仅在没有可靠公式或第五版未覆盖的档位，按你核实的半成品单价算装备价。填齐该装备所需材料才可算价，清空则恢复待核。不会开启出售，也不改回收价。
              </p>
              {extraTiers
                .filter((t) => !currentTiers.has(t))
                .map((t) => (
                  <div key={t} className="flex flex-wrap items-center gap-1">
                    <b>{t}</b>
                    {['木', '铁', '石', '棉', '皮'].map((m) => {
                      const k = m + ':' + t
                      return (
                        <label className="w-24" key={k}>
                          {m}
                          <input
                            aria-label={k + ' 半成品单价'}
                            disabled={!edit}
                            className="input"
                            type="number"
                            min="0"
                            value={semi[k] ?? ''}
                            placeholder="待核"
                            onChange={(e) => {
                              const v = { ...semi }
                              if (!e.target.value) delete v[k]
                              else v[k] = Number(e.target.value)
                              S(v)
                            }}
                          />
                        </label>
                      )
                    })}
                  </div>
                ))}
              <button
                disabled={!edit || busy || dirty}
                className="btn-primary"
                onClick={() => {
                  if (window.confirm('按录入的半成品单价更新待核档新报价？')) void save('semi', { semi })
                }}
              >
                保存已核价格
              </button>
            </>
          )}
          {page === 5 &&
            (board.logs.length
              ? board.logs.map((l, i) => (
                  <details key={i} className="text-[13px]">
                    <summary className="cursor-pointer py-1">
                      {dateCN(l.at)} · {l.by} · {l.event}
                    </summary>
                    {l.details.map((v, k) => (
                      <p key={k}>{v}</p>
                    ))}
                  </details>
                ))
              : '暂无操作记录')}
        </div>
      )}
    </section>
  )
}
type Opt = { id: number; name: string }
type Grants = { members: Opt[]; levels: Opt[]; processing: Rights; market: Rights; rev: number; icp: string }
export function ExtraRights() {
  const [g, G] = useState<Grants>(),
    [member, U] = useState(''),
    [days, D] = useState(0),
    [msg, M] = useState(''),
    [busy, W] = useState(false)
  async function load() {
    G(await api('rights'))
  }
  useEffect(() => {
    void load().catch((e) => M(e.message))
  }, [])
  async function save(body: object, site = false) {
    W(true)
    try {
      M((await api(site ? 'site' : 'rights', { ...body, rev: g?.rev })).message)
      await load()
    } catch (e) {
      M((e as Error).message)
    } finally {
      W(false)
    }
  }
  return (
    <section className="card my-4 space-y-3 p-4 text-sm">
      <h3 className="font-semibold">黑市与加工筹备 · 独立授权</h3>
      {msg && (
        <p role="status" className="text-accent">
          {msg}
        </p>
      )}
      {g && (
        <>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={g.processing.enabled}
              onChange={(e) => G({ ...g, processing: { ...g.processing, enabled: e.target.checked } })}
            />
            允许授权用户使用加工筹备
          </label>
          <p>加工筹备免费等级</p>
          <div className="flex flex-wrap gap-2">
            {g.levels.map((l) => (
              <label key={l.id} className="rounded-control bg-black/5 p-2">
                <input
                  type="checkbox"
                  checked={g.processing.levels.includes(l.id)}
                  onChange={(e) =>
                    G({
                      ...g,
                      processing: {
                        ...g.processing,
                        levels: e.target.checked
                          ? [...g.processing.levels, l.id]
                          : g.processing.levels.filter((n) => n !== l.id),
                      },
                    })
                  }
                />{' '}
                {l.name}
              </label>
            ))}
          </div>
          <button
            disabled={busy}
            className="btn-primary"
            onClick={() =>
              save({ key: 'processing', levels: g.processing.levels, enabled: g.processing.enabled })
            }
          >
            保存加工权限
          </button>
          <p className="text-xs text-ink-2">
            个人设置优先于等级，受各功能总开关约束。恢复默认后按等级和原有有效授权判断。
          </p>
          <select className="input" value={member} aria-label="选择会员" onChange={(e) => U(e.target.value)}>
            <option value="">请选择会员</option>
            {g.members.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name} · #{u.id}
              </option>
            ))}
          </select>
          {member && (
            <>
              <label>
                有效天数，0 为永久
                <input
                  className="input"
                  type="number"
                  min="0"
                  max="3650"
                  value={days}
                  onChange={(e) => D(Number(e.target.value))}
                />
              </label>
              {(['market', 'processing'] as const).map((key) => {
                const u = g[key].users[member]
                return (
                  <div key={key} className="flex flex-wrap items-center gap-2">
                    <b>{key === 'market' ? '黑市计算' : '加工筹备'}</b>
                    <span>
                      {!u ? '默认' : u.mode === 'allow' ? '已授权' : '已限制'}{' '}
                      {u?.until ? dateCN(new Date(u.until).toISOString()) : ''}
                    </span>
                    {['allow', 'deny', 'reset'].map((mode, i) => (
                      <button
                        key={mode}
                        disabled={busy}
                        className="btn-secondary"
                        onClick={() => save({ key, member: Number(member), mode, days })}
                      >
                        {['免费开通', '限制', '恢复默认'][i]}
                      </button>
                    ))}
                  </div>
                )
              })}
            </>
          )}
          <div className="space-y-2 border-t border-line-soft pt-3">
            <label>
              ICP 备案号，留空时页脚不显示
              <input className="input" value={g.icp} onChange={(e) => G({ ...g, icp: e.target.value })} />
            </label>
            <button disabled={busy} className="btn-secondary" onClick={() => save({ icp: g.icp }, true)}>
              保存备案号
            </button>
          </div>
        </>
      )}
    </section>
  )
}
