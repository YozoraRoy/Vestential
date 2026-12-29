import { describe, expect, it } from 'vitest'
import { wwwRedirectUrl } from './proxy'

describe('#447 www → apex 301（程式面防線）', () => {
  it('www host 轉 apex 並保留路徑與 query', () => {
    const target = wwwRedirectUrl('www.vestential.com', new URL('https://www.vestential.com/gift-map/2886?utm=x'))
    expect(target?.toString()).toBe('https://vestential.com/gift-map/2886?utm=x')
  })
  it('apex 與其他 host 不轉', () => {
    expect(wwwRedirectUrl('vestential.com', new URL('https://vestential.com/'))).toBeNull()
    expect(wwwRedirectUrl('mba.vestential.com', new URL('https://mba.vestential.com/'))).toBeNull()
    expect(wwwRedirectUrl(null, new URL('https://vestential.com/'))).toBeNull()
  })
  it('host 大小寫與 port 不影響判定', () => {
    expect(wwwRedirectUrl('WWW.Vestential.COM:443', new URL('https://www.vestential.com/'))?.hostname).toBe('vestential.com')
  })
})
