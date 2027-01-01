'use client'
import { useState, useEffect, useRef } from 'react'
const items = { register: '用户协议', privacy: '隐私政策', third_party: '第三方信息处理', about: '关于本站' }
export function StoreFooter() {
  const [doc, D] = useState({ title: '', content: '' }),
    [icp, I] = useState('')
  const ref = useRef<HTMLDialogElement>(null),
    seq = useRef(0)
  useEffect(() => {
    void fetch('/api/bazaar?view=site')
      .then((r) => r.json())
      .then((j) => I(j.icp ?? ''))
      .catch(() => {})
  }, [])
  async function open(k: string, title: string) {
    const n = ++seq.current
    D({ title, content: '正在加载…' })
    ref.current?.showModal()
    try {
      const { data } = await (await fetch('/api/agreements?kind=' + k, { cache: 'no-store' })).json()
      if (n === seq.current) D({ title: data.title + ' · v' + data.version, content: data.content })
    } catch {
      D({ title, content: '读取失败，请稍后再试。' })
    }
  }
  return (
    <footer className="mx-auto max-w-4xl px-4 pb-10 text-center text-xs text-ink-2">
      <div className="flex flex-wrap justify-center gap-x-4 border-t border-line-soft pt-3">
        {Object.entries(items).map(([k, t]) => (
          <button type="button" className="min-h-10 hover:text-accent" key={k} onClick={() => open(k, t)}>
            {t}
          </button>
        ))}
      </div>
      {icp && (
        <a
          className="inline-block py-2"
          href="https://beian.miit.gov.cn/"
          target="_blank"
          rel="noopener noreferrer"
        >
          {icp}
        </a>
      )}
      <dialog
        ref={ref}
        className="m-auto w-[min(92vw,42rem)] rounded-card border border-line bg-surface p-0 text-left text-ink shadow-pop backdrop:bg-black/60"
        aria-label={doc.title}
      >
        <div className="flex items-center justify-between gap-2 border-b border-line-soft px-4 py-2 text-sm">
          <strong>{doc.title}</strong>
          <button
            type="button"
            className="min-h-10 shrink-0 text-accent"
            onClick={() => ref.current?.close()}
          >
            关闭
          </button>
        </div>
        <div
          key={doc.title}
          className="max-h-[68dvh] overflow-y-auto overscroll-contain whitespace-pre-wrap p-4 text-[13px] leading-6 [overflow-wrap:anywhere]"
        >
          {doc.content}
        </div>
      </dialog>
    </footer>
  )
}
