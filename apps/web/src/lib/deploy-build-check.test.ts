import { describe, it, expect } from 'vitest'
import { isDeployHealthy, isNewBuildServed } from './deploy-build-check'

describe('isNewBuildServed (#157 / #186)', () => {
  it('版本相符時回傳 true（支援物件與 JSON 字串）', () => {
    expect(isNewBuildServed({ ok: true, build: { version: 'abc1234', builtAt: '2026-11-24T00:00:00Z' } }, 'abc1234')).toBe(true)
    expect(isNewBuildServed(JSON.stringify({ ok: true, build: { version: 'abc1234' } }), 'abc1234')).toBe(true)
  })

  it('版本不符時回傳 false', () => {
    expect(isNewBuildServed({ ok: true, build: { version: 'old9999' } }, 'abc1234')).toBe(false)
  })

  it('缺 build / version 欄位或格式異常時回傳 false', () => {
    expect(isNewBuildServed({ ok: true }, 'abc1234')).toBe(false)
    expect(isNewBuildServed({ ok: true, build: {} }, 'abc1234')).toBe(false)
    expect(isNewBuildServed({ ok: true, build: { version: '' } }, 'abc1234')).toBe(false)
    expect(isNewBuildServed(null, 'abc1234')).toBe(false)
    expect(isNewBuildServed('', 'abc1234')).toBe(false)
    expect(isNewBuildServed('<html>502 Bad Gateway</html>', 'abc1234')).toBe(false)
  })

  it("version === 'unknown' 或 expected === 'unknown' 時回傳 false", () => {
    expect(isNewBuildServed({ ok: true, build: { version: 'unknown' } }, 'unknown')).toBe(false)
    expect(isNewBuildServed({ ok: true, build: { version: 'unknown' } }, 'abc1234')).toBe(false)
    expect(isNewBuildServed({ ok: true, build: { version: 'abc1234' } }, 'unknown')).toBe(false)
    expect(isNewBuildServed({ ok: true, build: { version: 'abc1234' } }, '')).toBe(false)
  })
})

describe('isDeployHealthy (#299)', () => {
  it('新版 build ＋ 資料 stale（ok=false 但 appOk=true）-> 通過', () => {
    const body = { ok: false, appOk: true, build: { version: 'abc1234', builtAt: '2026-12-04T00:00:00Z' }, issues: [{ code: 'oddlot_stale', severity: 'error' }] }
    expect(isDeployHealthy(body, 'abc1234')).toBe(true)
    expect(isDeployHealthy(JSON.stringify(body), 'abc1234')).toBe(true)
  })

  it('新版 build ＋ app 層故障（appOk=false）-> 失敗', () => {
    expect(isDeployHealthy({ ok: false, appOk: false, build: { version: 'abc1234' } }, 'abc1234')).toBe(false)
  })

  it('舊版未上線（版本不符）即使 appOk=true -> 失敗', () => {
    expect(isDeployHealthy({ ok: true, appOk: true, build: { version: 'old9999' } }, 'abc1234')).toBe(false)
  })

  it('端點無回應／壞 body -> 失敗', () => {
    expect(isDeployHealthy('', 'abc1234')).toBe(false)
    expect(isDeployHealthy(null, 'abc1234')).toBe(false)
    expect(isDeployHealthy('<html>502 Bad Gateway</html>', 'abc1234')).toBe(false)
  })

  it('缺 appOk 欄位（舊版 build）-> 失敗（保守等新版）', () => {
    expect(isDeployHealthy({ ok: true, build: { version: 'abc1234' } }, 'abc1234')).toBe(false)
  })
})
