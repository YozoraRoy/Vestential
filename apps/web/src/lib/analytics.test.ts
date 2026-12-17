import { afterEach, describe, expect, it, vi } from 'vitest'
import { trackEvent } from './analytics'

describe('trackEvent (Issue #374)', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('forwards event and params to window.gtag when present', () => {
    const gtag = vi.fn()
    vi.stubGlobal('window', { gtag })
    trackEvent('home_cta_click', { section: 'hero', target: '/dca-check' })
    expect(gtag).toHaveBeenCalledWith('event', 'home_cta_click', {
      section: 'hero',
      target: '/dca-check',
    })
  })

  it('does not throw when gtag is absent', () => {
    vi.stubGlobal('window', {})
    expect(() => trackEvent('dca_check_submit')).not.toThrow()
  })

  it('does not throw when gtag itself throws', () => {
    vi.stubGlobal('window', {
      gtag: () => {
        throw new Error('blocked')
      },
    })
    expect(() => trackEvent('cashflow_plan_interact', { action: 'target' })).not.toThrow()
  })
})
