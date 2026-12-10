import { describe, it, expect } from 'vitest'
import { createRequestGate } from './request-gate'

/** 模擬 #356 的競態：先發起的 0050 請求比後發起的 00919 更晚 resolve。 */
async function delayed<T>(value: T, ms: number): Promise<T> {
  await new Promise((resolve) => setTimeout(resolve, ms))
  return value
}

describe('createRequestGate：只有最後發起的請求可以提交結果（#356）', () => {
  it('後發起的請求取得新序號，先發起者的序號隨即過期', () => {
    const gate = createRequestGate()
    const first = gate.next()
    expect(gate.isLatest(first)).toBe(true)
    const second = gate.next()
    expect(gate.isLatest(first)).toBe(false)
    expect(gate.isLatest(second)).toBe(true)
  })

  it('先發起的請求晚 resolve：其結果應被丟棄，畫面只採用後發起者的結果', async () => {
    const gate = createRequestGate()
    const committed: string[] = []
    const run = async (symbol: string, delayMs: number) => {
      const seq = gate.next()
      const value = await delayed(symbol, delayMs)
      if (gate.isLatest(seq)) committed.push(value)
    }
    // 0050 先發起但冷啟動慢（30ms），00919 後發起但快（5ms）。
    const a = run('0050', 30)
    const b = run('00919', 5)
    await Promise.all([a, b])
    expect(committed).toEqual(['00919'])
  })

  it('連續三次點擊：只有最後一次的結果被採用', async () => {
    const gate = createRequestGate()
    const committed: string[] = []
    const run = async (symbol: string, delayMs: number) => {
      const seq = gate.next()
      const value = await delayed(symbol, delayMs)
      if (gate.isLatest(seq)) committed.push(value)
    }
    await Promise.all([run('0050', 30), run('00878', 20), run('00919', 5)])
    expect(committed).toEqual(['00919'])
  })

  it('單一請求：序號即為最新，結果正常採用', async () => {
    const gate = createRequestGate()
    const committed: string[] = []
    const run = async (symbol: string) => {
      const seq = gate.next()
      const value = await delayed(symbol, 0)
      if (gate.isLatest(seq)) committed.push(value)
    }
    await run('0050')
    expect(committed).toEqual(['0050'])
  })
})
