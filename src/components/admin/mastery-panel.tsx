'use client'
import { useState, useEffect } from 'react'
import { dateCN, extraTiers, type Journal } from '@/lib/house/shared'
import { ensureSensitiveByPolicy } from '@/lib/ui/sensitive'
type Row = { key: string; group: string; label: string; level: number; at: number; lock: boolean }
type State = {
  list: Row[]
  rev: number
  logs: Journal[]
  equipment: { name: string; group: string; levels: string[] }[]
}
export function MasteryPanel() {
  const [g, G] = useState<State>(),
    [msg, M] = useState(''),
    [search, S] = useState(''),
    [tier, setTier] = useState(''),
    [key, K] = useState(''),
    [lv, L] = useState(''),
    [lock, H] = useState(true),
    [at, A] = useState(''),
    [text, T] = useState(''),
    [busy, W] = useState(false)
  async function load() {
    const res = await fetch('/api/mastery', { cache: 'no-store' })
    const a = await res.json()
    if (res.ok) G(a)
    else M(a.error)
  }
  useEffect(() => {
    void load().catch(() => M('读取失败'))
  }, [])
  async function save(file: boolean) {
    if (!g || busy) return
    W(true)
    try {
      const body = JSON.stringify(
        file ? { text, rev: g.rev, at: at + '+08:00' } : { key, level: Number(lv), lock, rev: g.rev },
      )
      const request = async (action: string, token?: string) => {
        const r = await fetch('/api/mastery?action=' + action, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...(token ? { 'X-Sensitive-Token': token } : {}) },
          body,
        })
        const d = await r.json()
        if (!r.ok) throw Error(d.error)
        return d
      }
      const p = await request('preview')
      if (
        !confirm(
          p.message +
            '\n' +
            p.details.slice(0, 10).join('\n') +
            (p.details.length > 10 ? '\n…' : '') +
            '\n确认保存？',
        )
      )
        return
      const token = await ensureSensitiveByPolicy('price.write', '更新店主制造专精')
      if (token === null) return
      M((await request('apply', token)).message)
      K('')
      await load()
    } catch (e) {
      M((e as Error).message)
    } finally {
      W(false)
    }
  }
  const matches = (name: string, group: string) =>
    name.includes(search.trim()) || group.includes(search.trim())
  const filtered = (g?.equipment ?? []).filter(
    (e) => matches(e.name, e.group) && (!tier ? e.levels.length > 0 : e.levels.includes(tier)),
  )
  function download() {
    if (!g || !filtered.length) return
    const cells = new Map(g.list.map((r) => [r.key, r.level]))
    const q = (v: unknown) => '"' + String(v ?? '').replace(/"/g, '""') + '"'
    const rows = [
      ['主专精', '主等级', '分支', '分支等级', '专精达标档位'],
      ...filtered.map((e) => [
        e.group,
        cells.get('主:' + e.group),
        e.name,
        cells.get('分:' + e.name),
        e.levels.join('、'),
      ]),
    ]
    const blob = new Blob(['\uFEFF' + rows.map((row) => row.map(q).join(',')).join('\r\n')], {
      type: 'text/csv;charset=utf-8',
    })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download =
      '可制造装备-' + (tier || '全部') + '-' + dateCN(new Date().toISOString()).slice(0, 10) + '.csv'
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 10000)
  }
  return (
    <section className="space-y-3 text-sm">
      <div className="card space-y-3 p-4">
        <h2 className="font-semibold">制造专精</h2>
        <p className="text-xs leading-relaxed text-ink-2">
          按制造主专精核对基础等级。T4 至 T8 分别需要 0、25、50、75、100
          级。分支单独记录，未达标可核实现货或外购。不会自动改售价。
        </p>
        <details>
          <summary className="cursor-pointer py-2 text-accent">批量更新与定期采集</summary>
          <div className="space-y-2">
            <p>
              上传制造主专精、制造款式或制造资格 CSV，也支持
              JSON。外部采集器可定时推送。手动锁定项与旧批次会跳过。
            </p>
            <input
              aria-label="专精文件"
              className="w-full"
              type="file"
              accept=".csv,.json"
              onChange={async (e) => {
                const f = e.target.files?.[0]
                if (f) {
                  T(await f.text())
                  A(dateCN(new Date(f.lastModified).toISOString()).replace(' ', 'T'))
                }
              }}
            />
            <label>
              实际采集时间（北京时间）
              <input type="datetime-local" value={at} className="input" onChange={(e) => A(e.target.value)} />
            </label>
            <button className="btn-primary" disabled={!at || !text || busy} onClick={() => save(true)}>
              预览导入
            </button>
          </div>
        </details>
        <input
          className="input"
          aria-label="搜索专精"
          placeholder="筛选主专精或装备，如 斧头、长斧"
          value={search}
          onChange={(e) => S(e.target.value)}
        />
        {msg && (
          <p className="text-accent" role="status">
            {msg}
          </p>
        )}
      </div>
      {g && (
        <>
          <div className="card p-4">
            <h3>专精等级 · {g.list.length} 项</h3>
            <div className="max-h-[46dvh] divide-y divide-line-soft overflow-y-auto">
              {g.list
                .filter((r) => matches(r.label, r.group))
                .map((r) => (
                  <div key={r.key} className="flex flex-wrap items-center justify-between gap-2 py-3">
                    <span>
                      {r.key} · {r.level} 级
                      <span className="block text-xs text-ink-3">
                        {r.lock ? '已锁定 · ' : ''}
                        {r.at ? dateCN(new Date(r.at).toISOString()) : '本地核对表'}
                      </span>
                    </span>
                    {key === r.key ? (
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="number"
                          className="input !w-20"
                          min="0"
                          max="100"
                          aria-label="专精等级"
                          value={lv}
                          onChange={(e) => L(e.target.value)}
                        />
                        <label>
                          <input type="checkbox" checked={lock} onChange={(e) => H(e.target.checked)} />
                          手动锁定
                        </label>
                        <button
                          disabled={busy || lv === ''}
                          className="btn-primary"
                          onClick={() => save(false)}
                        >
                          保存
                        </button>
                        <button onClick={() => K('')}>取消</button>
                      </div>
                    ) : (
                      <button
                        className="btn-secondary"
                        onClick={() => {
                          K(r.key)
                          L(String(r.level))
                          H(true)
                        }}
                      >
                        手动更新
                      </button>
                    )}
                  </div>
                ))}
            </div>
          </div>
          <div className="card space-y-2 p-4">
            <h3 className="font-semibold">
              可制造装备 · {filtered.length} / {g.equipment.length} 款
            </h3>
            <p className="text-xs text-ink-2">
              按专精和已核实档位筛选。实际开售与备料另行核对。展开或导出可看所选款式全部达标档位。
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <select
                className="input min-w-0 flex-1"
                aria-label="可制造档位"
                value={tier}
                onChange={(e) => setTier(e.target.value)}
              >
                <option value="">全部档位</option>
                {extraTiers.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
              <button className="btn-secondary" disabled={!filtered.length} onClick={download}>
                导出清单
              </button>
            </div>
            {!filtered.length && <p className="text-xs text-ink-2">当前条件下没有可制造装备</p>}
            {filtered.map((e) => (
              <details key={e.name}>
                <summary className="cursor-pointer py-2.5">
                  {e.name} · {e.levels.length} 档
                </summary>
                <p className="text-xs text-ink-2">{e.levels.join('、') || '尚需核实'}</p>
              </details>
            ))}
          </div>
          <details className="card p-4">
            <summary>最近更新</summary>
            {g.logs.map((l, i) => (
              <details key={i}>
                <summary>
                  {dateCN(l.at)} · {l.by} · {l.event}
                </summary>
                {l.details.map((d) => (
                  <p key={d}>{d}</p>
                ))}
              </details>
            ))}
          </details>
        </>
      )}
    </section>
  )
}
