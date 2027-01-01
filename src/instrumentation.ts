export async function register() {
  if (
    process.env.NEXT_RUNTIME === 'nodejs' &&
    process.env.SX21_TIMER === '1' &&
    process.env.NEXT_PHASE !== 'phase-production-build'
  ) {
    const runtime = globalThis as typeof globalThis & { sx21?: ReturnType<typeof setInterval> }
    if (runtime.sx21) return
    const { tick } = await import('./lib/house/sync')
    let active = false
    const run = async () => {
      if (active) return
      active = true
      try {
        await tick()
      } catch {
        console.warn('集市定时同步未完成，将重新检查')
      } finally {
        active = false
      }
    }
    runtime.sx21 = setInterval(run, 60000)
    runtime.sx21.unref()
    void run()
  }
}
