import { describe, expect, it } from 'vitest'
import { measureStage, withStageDeadline } from './sync-stage'

describe('measureStage', () => {
  it('回傳值與非負耗時', async () => {
    const { value, ms } = await measureStage(async () => 42)
    expect(value).toBe(42)
    expect(ms).toBeGreaterThanOrEqual(0)
  })
})

describe('withStageDeadline', () => {
  it('準時完成回原結果，timedOut=false', async () => {
    const r = await withStageDeadline(Promise.resolve('ok'), 1000, 'fallback')
    expect(r).toEqual({ value: 'ok', timedOut: false })
  })

  it('逾時回降級結果，timedOut=true，且觸發 onTimeout', async () => {
    let notified = false
    const slow = new Promise<string>((resolve) => setTimeout(() => resolve('slow'), 200))
    const r = await withStageDeadline(slow, 20, 'fallback', () => {
      notified = true
    })
    expect(r).toEqual({ value: 'fallback', timedOut: true })
    expect(notified).toBe(true)
  })

  it('底層 promise 在逾時後 reject 不會變成 unhandled rejection', async () => {
    const failing = new Promise<string>((_, reject) => setTimeout(() => reject(new Error('bg fail')), 30))
    const r = await withStageDeadline(failing, 10, 'fallback')
    expect(r.timedOut).toBe(true)
    await new Promise((resolve) => setTimeout(resolve, 50))
  })

  it('準時但 reject 時，錯誤照常往外拋', async () => {
    await expect(withStageDeadline(Promise.reject(new Error('boom')), 1000, 'fallback')).rejects.toThrow('boom')
  })
})
