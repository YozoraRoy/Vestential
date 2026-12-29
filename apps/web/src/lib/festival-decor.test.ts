import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

// #412 守衛：燈飾收進橫幅、token 化、雪花層級。讀原始碼斷言，避免
// 日後有人把 fixed 全寬燈列加回來溢出到 header 之上。
const read = (rel: string) => readFileSync(join(process.cwd(), rel), 'utf8')

describe('festival decor tokens and containment (#412)', () => {
  const globals = read('src/app/globals.css')
  const decor = read('src/components/christmas-decor.tsx')
  const banner = read('src/components/festival-banner.tsx')

  it('defines --festival-* tokens for color, size, spacing, motion and z-index', () => {
    for (const token of [
      '--festival-pine-900',
      '--festival-holly',
      '--festival-gold',
      '--festival-frost',
      '--festival-wire',
      '--festival-bulb-red',
      '--festival-garland-height',
      '--festival-bulb-size',
      '--festival-banner-padding-x',
      '--festival-twinkle-duration',
      '--festival-ease',
      '--festival-bulb-glow',
      '--festival-z-snow: 20',
    ]) {
      expect(globals).toContain(token)
    }
  })

  it('snow layer is the only fixed decor and sits below header/tooltip layers', () => {
    expect(decor).toContain('var(--festival-z-snow)')
    expect(decor).not.toContain('christmas-lights')
    expect(decor).not.toContain('z-50')
    expect(decor).toContain('prefers-reduced-motion')
  })

  it('garland lives inside the banner, contained by overflow-hidden', () => {
    expect(banner).toContain('ChristmasGarland')
    expect(banner).toContain('festival-garland')
    expect(banner).toContain('overflow-hidden')
    expect(banner).not.toContain('rgba(52, 211, 153')
    expect(banner).not.toContain('rgba(248, 113, 113')
  })

  it('christmas night scene and obvious close pill (mockup A+B)', () => {
    for (const token of ['--festival-night-900', '--festival-moon', '--festival-pine-silhouette', '--festival-close-bg']) {
      expect(globals).toContain(token)
    }
    expect(banner).toContain('ChristmasNightScene')
    expect(banner).toContain('festival-close-pill')
    expect(banner).toContain('{dismissLabel}')
  })

  it('close button is a small corner button, label only for a11y', () => {
    expect(banner).toContain('absolute right-2 bottom-2')
    expect(banner).toContain('h-9 w-9')
    expect(banner).toContain('aria-label={dismissLabel}')
    expect(banner).not.toContain('<span>{dismissLabel}</span>')
    expect(banner).not.toContain('min-h-11')
  })
})

describe('new year fireworks skyline (mockup B taller)', () => {
  const globals = read('src/app/globals.css')
  const banner = read('src/components/festival-banner.tsx')
  it('defines new-year tokens and scene, contained in banner', () => {
    for (const token of ['--festival-skyline-silhouette', '--festival-skyline-window', '--festival-firework-gold', '--festival-newyear-bg']) {
      expect(globals).toContain(token)
    }
    expect(banner).toContain('NewYearScene')
    expect(banner).toContain('festival-skyline')
    expect(banner).toContain('festival-firework')
    expect(banner).toContain("variant === 'new-year'")
  })
  it('taller banner, fireworks and 101 not cropped by slice', () => {
    expect(banner).toContain('min-height: 170px')
    expect(banner).not.toContain('xMidYMax slice')
    expect(banner).toContain('festival-tower101')
    expect(banner).toContain('festival-firework-burst')
    expect(banner).toContain('festival-newyear-title')
  })
  it('tower101 is 8 bamboo segments, not a tapering christmas tree (mockup B bold)', () => {
    for (const token of ['--festival-tower-glass', '--festival-tower-edge', '--festival-tower-podium']) {
      expect(globals).toContain(token)
    }
    expect(banner).toContain('TOWER101_SEGMENTS')
    // 8 節塔身路徑（每節一筆 seam 記錄）
    expect(banner.match(/seam: \[/g)).toHaveLength(8)
    // 舊版連續收尖三角形與置中金槓不得回歸
    expect(banner).not.toContain('M22 170 L30 124')
    expect(banner).not.toContain('width="20" height="5"')
  })
})

describe('#448 橫幅小異常守衛', () => {
  const banner = read('src/components/festival-banner.tsx')
  it('關閉鈕為 SVG 叉號，不依賴字型字元', () => {
    expect(banner).toContain('M2 2 L12 12 M12 2 L2 12')
    expect(banner).not.toContain('<span aria-hidden="true">✕</span>')
  })
  it('文案讀語言狀態即時跟隨，不需重載', () => {
    expect(banner).toContain('useI18n()')
    expect(banner).toContain('dict.festival.newYear')
    expect(banner).toContain('pickFestivalMessage(festivalText.messages, dateStr)')
  })
  it('390px 程式面：不溢出、文字預留關閉鈕、手機高度 150px', () => {
    expect(banner).toContain('max-w-full box-border overflow-hidden')
    expect(banner).toContain('padding-right: calc(var(--festival-banner-padding-x) + 2.75rem)')
    expect(banner).toContain('@media (max-width: 640px)')
    expect(banner).toContain('.festival-banner-newyear { min-height: 150px; }')
    expect(banner).toContain('.festival-newyear-message { max-width: 66%; }')
    expect(banner).toContain('break-words')
    expect(banner).toContain('min-w-0 flex-1')
  })
})
