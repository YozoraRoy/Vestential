import test from 'node:test'
import assert from 'node:assert/strict'
import { AssetType } from '@stock/core'
import type { CompanyProfile } from '@stock/market-data'
import { buildProfileContext } from '../src/profile-context.js'

// Issue #262：profile context 組裝——只列有值欄位、不印 N/A、資料受限時
// 附守門指令並回傳 quality='limited'。

function profile(partial: Partial<CompanyProfile>): CompanyProfile {
  return { symbol: '2330.TW', name: 'Taiwan Semiconductor Manufacturing', ...partial }
}

test('個股完整 profile：全欄位列出、quality=full、無 N/A', () => {
  const r = buildProfileContext(
    profile({ sector: '科技', industry: 'Semiconductors', exchange: 'TAI', description: 'Foundry leader.' }),
    '2330.TW',
    AssetType.Stock,
  )
  assert.equal(r.quality, 'full')
  assert.match(r.text, /- Sector: 科技/)
  assert.match(r.text, /- Industry: Semiconductors/)
  assert.match(r.text, /- Description: Foundry leader\./)
  assert.ok(!r.text.includes('N/A'))
})

test('個股只有名稱（sector/industry/description 全缺）：limited＋守門指令、無 N/A', () => {
  const r = buildProfileContext(profile({}), '2330.TW', AssetType.Stock)
  assert.equal(r.quality, 'limited')
  assert.match(r.text, /NOTE: Profile data is limited/)
  assert.ok(!r.text.includes('N/A'))
  assert.ok(!r.text.includes('- Sector:'))
})

test('ETF 無 sector/industry 屬不適用：明示 not applicable、名稱正常時 quality=full', () => {
  const r = buildProfileContext(
    { symbol: '00919.TW', name: 'Capital Taiwan Select High Dividend ETF', quoteType: 'ETF' },
    '00919.TW',
    AssetType.ETF,
  )
  assert.equal(r.quality, 'full')
  assert.match(r.text, /not applicable \(ETF/)
  assert.ok(!r.text.includes('N/A'))
})

test('ETF 查詢未命中（name 退回代號）：limited＋守門指令', () => {
  const r = buildProfileContext({ symbol: '00919.TW', name: '00919.TW' }, '00919.TW', AssetType.ETF)
  assert.equal(r.quality, 'limited')
  assert.match(r.text, /NOTE: Profile data is limited/)
})

test('profile 為 null（查詢拋錯）：limited、只有守門指令、不捏造欄位', () => {
  const r = buildProfileContext(null, '9999.TW', AssetType.Stock)
  assert.equal(r.quality, 'limited')
  assert.match(r.text, /NOTE: Profile data is limited/)
  assert.ok(!r.text.includes('- Name:'))
})

test('個股有 sector 但無 description：full（description 結構性缺失不單獨降級）', () => {
  const r = buildProfileContext(profile({ sector: '科技' }), '2330.TW', AssetType.Stock)
  assert.equal(r.quality, 'full')
  assert.ok(!r.text.includes('- Description:'))
})
