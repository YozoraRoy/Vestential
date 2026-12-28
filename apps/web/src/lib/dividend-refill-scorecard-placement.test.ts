import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

// #431 P2 修復守衛：年度成績單與 NextSteps 必須在 data 條件區塊之外，
// 否則著陸頁（未查詢）看不到，成績單等於沒上線。
describe('dividend-refill scorecard placement (#431 P2)', () => {
  const page = readFileSync(
    join(process.cwd(), 'src/app/dividend-refill/page.tsx'),
    'utf8',
  )

  it('renders EtfAnnualScorecard outside the data-gated block', () => {
    const dataBlockStart = page.indexOf('{!loading && !error && data && (')
    const scorecard = page.indexOf('<EtfAnnualScorecard />')
    const mainClose = page.indexOf('</main>')
    expect(dataBlockStart).toBeGreaterThan(-1)
    expect(scorecard).toBeGreaterThan(dataBlockStart)
    // data 區塊的結束（footer 後的 </div> + )}) 必須在成績單之前
    const dataBlockEnd = page.indexOf('        </div>\n      )}', dataBlockStart)
    expect(dataBlockEnd).toBeGreaterThan(-1)
    expect(scorecard).toBeGreaterThan(dataBlockEnd)
    expect(scorecard).toBeLessThan(mainClose)
  })

  it('renders NextSteps outside the data-gated block', () => {
    const dataBlockStart = page.indexOf('{!loading && !error && data && (')
    const dataBlockEnd = page.indexOf('        </div>\n      )}', dataBlockStart)
    const nextSteps = page.indexOf('<NextSteps')
    expect(nextSteps).toBeGreaterThan(dataBlockEnd)
  })
})
