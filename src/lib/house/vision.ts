import raw from '@/lib/catalog/house-index.json'
import { resolveGameMaterial } from '@/lib/ai/game-materials'

const byName = new Map<string, { kind: string; tiers: string[] }[]>()
for (const [id, [name, tiers]] of Object.entries(raw as unknown as Record<string, [string, string[]]>)) {
  const kind = id.startsWith('e')
    ? '装备'
    : id.startsWith('g')
      ? '物品'
      : Number(id.slice(1)) <= 135
        ? '原材料'
        : Number(id.slice(1)) <= 270
          ? '半成品'
          : name.endsWith('附魔石')
            ? '附魔石'
            : '神器'
  const key = name.replace(/^\d+级/, '')
  byName.set(key, [...(byName.get(key) || []), { kind, tiers }])
}
export function recognizeKind(name: string, level: number | null, enchant: number | null) {
  const n = name.trim(),
    prefix = n.match(/^(\d+)级/)
  if (prefix && level !== null && Number(prefix[1]) !== level) return '待核'
  const base = level ?? (prefix ? Number(prefix[1]) : null)
  const matches = (tier: string) => {
    const [a, b] = tier.split('.').map(Number)
    return (base === null || a === base) && (enchant === null || b === enchant)
  }
  const mat = resolveGameMaterial(n)
  if (mat && !matches(mat.tier.slice(1))) return '待核'
  const hits = byName.get(n.replace(/^\d+级/, ''))?.filter((x) => x.tiers.some(matches))
  if (hits?.length !== 1) return '待核'
  const kind = hits[0].kind
  return mat && kind !== (mat.kind === 'raw' ? '原材料' : '半成品') ? '待核' : kind
}
