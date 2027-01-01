import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import assert from 'node:assert/strict'
import { readBank, inspectTile } from '../src/lib/ai/icon-grid'
import { gameName, resolveGameMaterial } from '../src/lib/ai/game-materials'
import images from '../src/lib/catalog/house-images.json'
import raw from '../src/lib/catalog/house-index.json'
import sharp from 'sharp'
import { recognizeKind } from '../src/lib/house/vision'
async function run() {
  const bank = readBank(gunzipSync(readFileSync('src/lib/ai/vision-data/sx-icons-v2.bin')))
  const index = raw as unknown as Record<string, [string, string[]]>
  let match = 0
  for (const [k, id] of Object.entries(images.mat)) {
    const parts = k.match(/^(raw|semi)(.)(T\d\.\d)$/)!
    const name = gameName(parts[2], parts[3], parts[1] as 'raw' | 'semi')
    assert.equal(recognizeKind(name, +parts[3][1], +parts[3][3]), parts[1] === 'raw' ? '原材料' : '半成品')
    const r = resolveGameMaterial(index[id][0])
    if (name !== index[id][0] || r?.material !== parts[2] || r?.kind !== parts[1] || r?.tier !== parts[3])
      console.log('CHECK', id, name, index[id][0])
    else match++
  }
  console.log('materials round-trip', match, '/270')
  for (let i = 153; i <= 156; i++) {
    const [name, tiers] = index['e' + i]
    for (const t of tiers) {
      const [b, m] = t.split('.').map(Number)
      assert(bank.labels.some((l) => l[0] === b + '级' + name && l[1] === b && l[2] === m))
    }
  }
  console.log('PASS 100 equipment labels present')
  if (process.argv.includes('--samples')) {
    let hit = 0,
      top = 0,
      base = 0
    for (let i = 0; i < 4; i++)
      for (let b = 4; b <= 8; b++)
        for (let m = 0; m <= 4; m++) {
          const filename = 'E:/AI_SXZD/10_运行日志/20261212_make/' + b + m + '/d00' + (49 + i) + '.jpg'
          const pixels = await sharp(filename)
            .extract({ left: 36, top: 35, width: 99, height: 99 })
            .resize(102, 102)
            .ensureAlpha()
            .raw()
            .toBuffer()
          const s = inspectTile(bank, pixels),
            n = b + '级' + index['e' + (153 + i)][0]
          if (s.choices[0]?.label[0] === n) base++
          const ok = s.choices.findIndex((x) => x.label[0] === n && x.label[1] === b && x.label[2] === m)
          if (ok === 0) hit++
          if (ok >= 0) top++
        }
    console.log('detail screens: name/base, tier top-one, tier in choices /100', base, hit, top)
  }
  assert.equal(match, 270)
  assert.equal(recognizeKind('锡矿', 5, 0), '待核')
  assert.equal(recognizeKind('冰河精铁', 5, 0), '神器')
  assert.equal(recognizeKind('冰封法印', 4, 3), '装备')
}
void run()
