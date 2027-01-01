'use client'
import { useState, useEffect } from 'react'
import { closed } from '@/lib/house/shared'
import dynamic from 'next/dynamic'
const Panel = dynamic(() => import('../admin/processing-panel'), { ssr: false })
export default function ProcessingAccess() {
  const [allowed, set] = useState<boolean | null>(null)
  useEffect(() => {
    const c = new AbortController()
    void fetch('/api/processing/access', { cache: 'no-store', signal: c.signal })
      .then((r) => r.json())
      .then((x) => set(x.allowed === true))
      .catch(() => {
        if (!c.signal.aborted) set(false)
      })
    return () => c.abort()
  }, [])
  return allowed ? (
    <Panel front />
  ) : (
    <section className="card p-6 text-center text-[14px]">
      {allowed === null ? '正在确认权限…' : closed}
    </section>
  )
}
