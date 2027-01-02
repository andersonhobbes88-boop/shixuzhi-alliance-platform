'use client'
import { useState, useEffect, useMemo } from 'react'
import { cities, listings, type Tape, type Tick, dateCN, fmt, expired } from '@/lib/house/shared'
import { ArrowLeftRight, Search, ChartNoAxesCombined } from 'lucide-react'
const kinds = Array.from(new Set(listings.map((i) => i.kind)))
const title = ['寄售最低', '求购最高', '24 小时均价', '24 小时数量', '28 天均价', '28 天数量']
const values = (x?: Tick) => [x?.ask, x?.bid, x?.avg, x?.vol, x?.long, x?.units]
function Trend({ samples }: { samples: Tick[] }) {
  const v = samples
    .filter((x) => x.avg != null)
    .slice()
    .reverse()
  if (v.length < 2) return <p className="py-2 text-[12px] text-ink-3">有两次有效均价后显示走势。</p>
  const nums = v.map((x) => x.avg!),
    lo = Math.min(...nums),
    hi = Math.max(...nums)
  const coords = nums.map((n, i) => [6 + (i * 288) / (v.length - 1), 58 - ((n - lo) * 48) / (hi - lo || 1)])
  return (
    <div className="mt-3 text-[12px] text-ink-2">
      <p>
        24 小时成交均价走势 · 按采样顺序 · {fmt(lo)} 至 {fmt(hi)}
      </p>
      <svg
        viewBox="0 0 300 68"
        className="w-full max-w-md text-accent"
        role="img"
        aria-label="近 28 次采样走势"
      >
        <path d="M5 10H295 M5 34H295 M5 58H295" stroke="currentColor" strokeOpacity=".2" />
        <polyline
          fill="none"
          points={coords.map((x) => x.join(',')).join(' ')}
          stroke="currentColor"
          strokeWidth="1.75"
        />
        {coords.map(([x, y], i) => (
          <circle key={i} cx={x} cy={y} r="2.5" fill="currentColor">
            <title>
              {dateCN(v[i].at)} · {fmt(nums[i])}
            </title>
          </circle>
        ))}
      </svg>
      <div className="flex max-w-md flex-wrap justify-between gap-2">
        <span>{dateCN(v[0].at)}</span>
        <span>{dateCN(v[v.length - 1].at)}</span>
      </div>
    </div>
  )
}
export function PublicMarket() {
  const [city, C] = useState(cities[0]),
    [data, D] = useState<Tape>(),
    [error, E] = useState(false),
    [degraded, G] = useState(false),
    [query, Q] = useState(''),
    [kind, K] = useState(''),
    [tier, T] = useState(''),
    [open, O] = useState(''),
    [page, P] = useState(0),
    [version, V] = useState(0)
  useEffect(() => {
    const ac = new AbortController()
    E(false)
    G(false)
    fetch('/api/bazaar', { signal: ac.signal, cache: 'no-store' })
      .then(async (r) => {
        if (!r.ok) throw Error()
        G(r.headers.get('X-Alliance-Data-Degraded') === '1')
        D(await r.json())
      })
      .catch(() => {
        if (!ac.signal.aborted) E(true)
      })
    return () => ac.abort()
  }, [version])
  const current = data?.[city]
  const list = useMemo(
    () =>
      listings.filter(
        (x) =>
          current?.[x.id]?.length &&
          (!kind || x.kind === kind) &&
          (!tier || x.tiers.some((t) => t.startsWith(tier + '.'))) &&
          [x.name, x.part, x.id].some((y) => y.includes(query.trim())),
      ),
    [query, kind, tier, current],
  )
  const qs = Object.values(current ?? {})
    .map((x) => x[0])
    .filter(Boolean)
  const last = qs.slice().sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0]
  function reset() {
    P(0)
    O('')
  }
  return (
    <section className="mx-auto max-w-5xl space-y-4">
      <div className="card space-y-3 p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-lg font-semibold">
            <ChartNoAxesCombined size={19} className="text-accent" />
            市场价格
          </h2>
          <button className="text-[13px] text-accent" onClick={() => V((v) => v + 1)}>
            刷新行情
          </button>
        </div>
        <div className="grid grid-cols-2 gap-1 sm:flex">
          {cities.map((c) => (
            <button
              key={c}
              className={
                'min-h-10 rounded-pill px-3 text-[13px] font-medium ' +
                (c === city ? 'bg-accent text-white' : 'bg-black/5 text-ink-2')
              }
              aria-pressed={city === c}
              onClick={() => {
                C(c)
                reset()
              }}
            >
              {c}
            </button>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-[1fr_150px_130px]">
          <div className="relative col-span-2 min-w-0 sm:col-span-1">
            <Search size={16} className="pointer-events-none absolute left-3 top-3 text-ink-3" />
            <input
              className="input pl-9"
              value={query}
              aria-label="搜索行情"
              placeholder="物品名、分类或编号"
              onChange={(e) => {
                Q(e.target.value)
                reset()
              }}
            />
          </div>
          <select
            className="input"
            aria-label="行情分类"
            value={kind}
            onChange={(e) => {
              K(e.target.value)
              reset()
            }}
          >
            <option value="">全部分类</option>
            {kinds.map((k) => (
              <option key={k}>{k}</option>
            ))}
          </select>
          <select
            className="input"
            aria-label="行情等级"
            value={tier}
            onChange={(e) => {
              T(e.target.value)
              reset()
            }}
          >
            <option value="">全部等级</option>
            {[2, 3, 4, 5, 6, 7, 8].map((n) => (
              <option key={n} value={n}>
                T{n}
              </option>
            ))}
          </select>
        </div>
        <div className="text-[12px] leading-relaxed text-ink-2">
          {degraded && (
            <p role="status" className="mb-1 text-warning">
              当前显示历史参考数据。采集数据库不可用或没有可用的新样本，页面报价不会直接用于后台同步。
            </p>
          )}
          {last && (
            <p>
              {expired(last) ? '历史采样' : '最近采样'} {dateCN(last.at)} · 已采集 {qs.length}/
              {listings.length} 项 · 24 小时均价 {qs.filter((q) => q.avg != null).length} 项
            </p>
          )}
          游戏集市采样 · 北京时间 · 单价为游戏银币，缺失值以「—」表示。点开物品可查看跨城比价与走势。
        </div>
      </div>
      {error ? (
        <p role="alert">读取行情失败，请重试</p>
      ) : !data ? (
        <p>正在加载行情…</p>
      ) : !list.length ? (
        <p className="card p-8 text-center text-sm text-ink-2">
          {qs.length ? '没有匹配的物品' : '该城暂无采样'}
        </p>
      ) : (
        <div className="card divide-y divide-line-soft p-3 sm:p-5">
          {list.slice(12 * page, 12 * page + 12).map((i) => {
            const q = current![i.id][0],
              shown = open === i.id
            return (
              <article key={i.id} className="py-3">
                <button
                  className="block w-full text-left"
                  aria-expanded={shown}
                  onClick={() => O(shown ? '' : i.id)}
                >
                  <span className="flex items-center gap-2">
                    <img
                      alt=""
                      src={'/house/' + i.id + '.webp'}
                      className="h-10 w-10 shrink-0 rounded-control object-cover"
                    />
                    <span className="min-w-0 flex-1 text-[14px] font-medium">
                      {i.name} <span className="text-[12px] text-ink-2">T{i.tiers[0]}</span>
                      <span className="block text-[11px] font-normal text-ink-3">
                        {i.kind} · {dateCN(q.at)}
                      </span>
                    </span>
                    <span className="flex shrink-0 items-center gap-1 text-[12px] text-accent">
                      <ArrowLeftRight size={13} />
                      {shown ? '收起' : '比价'}
                    </span>
                  </span>
                  <span className="mt-3 grid grid-cols-2 gap-2 text-[12px] min-[370px]:grid-cols-3 md:grid-cols-6">
                    {values(q).map((v, j) => (
                      <span key={j} className="min-w-0 text-ink-2">
                        {title[j]}
                        <b
                          className={
                            'num block text-[14px] [overflow-wrap:anywhere] ' +
                            (j === 2 ? 'text-accent' : 'text-ink')
                          }
                        >
                          {fmt(v)}
                        </b>
                      </span>
                    ))}
                  </span>
                  <span
                    className={
                      'mt-2 block text-[11px] ' + (q.flag === '成交活跃' ? 'text-success' : 'text-ink-3')
                    }
                  >
                    {expired(q) ? '历史参考 · ' : ''}
                    {q.flag}
                  </span>
                </button>
                {shown && (
                  <div className="mt-2 rounded-control bg-black/5 p-3 text-xs">
                    {cities.map((c) => {
                      const t = data[c]?.[i.id]?.[0]
                      return (
                        <div key={c} className="flex flex-wrap justify-between gap-1 py-1">
                          <b>{c}</b>
                          {t ? (
                            <span className="text-ink-2 [overflow-wrap:anywhere]">
                              24h {fmt(t.avg)} · 售 {fmt(t.ask)} · 求 {fmt(t.bid)} · {dateCN(t.at)}
                            </span>
                          ) : (
                            '暂无采样'
                          )}
                        </div>
                      )
                    })}
                    <Trend samples={current![i.id]} />
                  </div>
                )}
              </article>
            )
          })}
          <div className="flex flex-wrap items-center justify-between gap-1 pt-3 text-xs">
            <button
              disabled={!page}
              className="btn-secondary disabled:opacity-40"
              onClick={() => P(page - 1)}
            >
              上一页
            </button>
            {page + 1} / {Math.ceil(list.length / 12)} · {list.length} 项
            <button
              disabled={(page + 1) * 12 >= list.length}
              className="btn-secondary disabled:opacity-40"
              onClick={() => P(page + 1)}
            >
              下一页
            </button>
          </div>
        </div>
      )}
    </section>
  )
}
