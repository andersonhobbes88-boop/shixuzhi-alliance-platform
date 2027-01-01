import { calcCost, type CalcInput } from '@/lib/calc/engine'
import { getSalesBlock, type SalesRules } from '@/lib/calc/sales'
import type { Equipment, EquipmentLevel } from '@/lib/calc/types'
import { pLevelCandidates, type ParsedOrderItem } from './fuzzy-match'

type Context = Omit<CalcInput, 'equipment' | 'level' | 'quantity'> & {
  rules: SalesRules
  closedLevels: ReadonlySet<string>
  stock: Record<string, number>
  canMake: (name: string, tier: string) => boolean
}
export function requirements(rows: { material: string; amount: number }[], tier: string, qty: number) {
  const need: Record<string, number> = {}
  for (const x of rows) {
    const k = x.material + ':' + tier
    need[k] = (need[k] ?? 0) + x.amount * qty
  }
  return need
}
// Draft allocation is in-memory. Only a confirmed order may reserve stock.
export function allocate(stock: Record<string, number>, need: Record<string, number>) {
  for (const [k, v] of Object.entries(need)) stock[k] = Math.max(0, (stock[k] ?? 0) - v)
}
export function resolveDraft(items: ParsedOrderItem[], eqs: Map<number, Equipment>, ctx: Context) {
  const left = { ...ctx.stock },
    result = items.map((x) => ({ ...x }))
  // Keep explicit choices intact and account for them before comparing flexible rows.
  const fixed = result.filter((x) => x.level),
    flex = result.filter((x) => !x.level && x.pLevel)
  for (const row of [...fixed, ...flex]) {
    const equipment = row.equipmentId ? eqs.get(row.equipmentId) : undefined
    if (!equipment) continue
    const pinned = row.level
    const variants = pinned ? [pinned] : pLevelCandidates(row.pLevel!)
    const options = variants.map((level) => {
      const sale = getSalesBlock(equipment, level, ctx.closedLevels, ctx.rules)
      const bd = calcCost({ ...ctx, equipment, level, quantity: row.quantity })
      const need = requirements(bd.materials, level, row.quantity)
      const ready = Object.entries(need).every(([k, v]) => (left[k] ?? 0) >= v)
      const make = ctx.canMake(equipment.display_name, level)
      return {
        level,
        need,
        ready,
        make,
        price: bd.memberPriceTotal,
        valid: !sale.blocked && !bd.notReady && bd.memberPriceTotal > 0,
      }
    })
    const eligible = options.filter((o) => o.valid).sort((a, b) => a.price - b.price)
    const best =
      eligible.find((o) => o.ready && o.make) ??
      eligible.find((o) => o.make) ??
      eligible.find((o) => o.ready) ??
      eligible[0]
    if (!best) {
      if (!pinned) row.note = 'P' + row.pLevel + ' 暂无已核价且开售的档位，请手动选档核对'
      continue
    }
    allocate(left, best.need)
    if (!pinned) {
      row.level = best.level
      row.levelExplicit = false
      const label = best.make
        ? best.ready
          ? '可直接制造的最低价'
          : '需备料，优先可制造档'
        : '需核实现货或外购'
      row.note =
        'P' +
        row.pLevel +
        ' · ' +
        best.level +
        ' · ' +
        label +
        '。已比价 ' +
        eligible.map((o) => o.level).join('、')
    }
  }
  return result
}
