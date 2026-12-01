'use client'

/**
 * 工具結果分享卡（Issue #233）：把結構化結果組成 1080×1350 品牌圖卡。
 * 出口：下載 PNG、「分享到 Threads」（intent 預填文案，圖卡需手動附上）。
 * 隱私：含金額欄位時可切換遮蔽模式，遮蔽後圖卡不含絕對金額。
 */
import { useMemo, useState } from 'react'
import { useI18n } from '@/i18n/LanguageProvider'
import {
  buildShareCardSvg,
  maskStats,
  SHARE_CARD_HEIGHT,
  SHARE_CARD_WIDTH,
  type ShareCardStat,
} from '@/lib/share-card'

export type { ShareCardStat }

interface ShareCardButtonProps {
  cardTitle: string
  cardSubtitle?: string
  stats: ShareCardStat[]
  /** 公開頁面網址（卡片頁尾＋Threads 文案連結） */
  pageUrl: string
  fileName: string
  shareText: string
}

export function ShareCardButton({ cardTitle, cardSubtitle, stats, pageUrl, fileName, shareText }: ShareCardButtonProps) {
  const { dict } = useI18n()
  const t = dict.shareCard
  const [hidden, setHidden] = useState(false)
  const [done, setDone] = useState(false)
  const hasAmounts = useMemo(() => stats.some((s) => s.amount), [stats])

  const download = () => {
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Taipei' })
    const svg = buildShareCardSvg({
      title: cardTitle,
      subtitle: cardSubtitle,
      stats: maskStats(stats, hidden),
      url: pageUrl,
      date: today,
      disclaimer: t.disclaimer,
      brandTagline: t.tagline,
    })
    const svgBlob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' })
    const svgUrl = URL.createObjectURL(svgBlob)
    const img = new Image()
    img.onload = () => {
      const canvas = document.createElement('canvas')
      canvas.width = SHARE_CARD_WIDTH
      canvas.height = SHARE_CARD_HEIGHT
      const ctx = canvas.getContext('2d')
      if (!ctx) return
      ctx.drawImage(img, 0, 0, SHARE_CARD_WIDTH, SHARE_CARD_HEIGHT)
      URL.revokeObjectURL(svgUrl)
      canvas.toBlob((blob) => {
        if (!blob) return
        const pngUrl = URL.createObjectURL(blob)
        const a = document.createElement('a')
        a.href = pngUrl
        a.download = `${fileName}.png`
        a.click()
        setTimeout(() => URL.revokeObjectURL(pngUrl), 4000)
        setDone(true)
      }, 'image/png')
    }
    img.src = svgUrl
  }

  const shareToThreads = () => {
    const text = `${shareText}\n${pageUrl}`
    window.open(`https://www.threads.net/intent/post?text=${encodeURIComponent(text)}`, '_blank', 'noopener')
  }

  const btn =
    'rounded-full border border-[var(--border)] px-3.5 py-1.5 text-xs font-medium hover:border-[var(--accent)] hover:text-[var(--accent)] transition-colors'

  return (
    <div className="mt-4 flex flex-wrap items-center gap-2">
      <span className="text-xs font-medium text-[var(--text-secondary)]">{t.makeCard}</span>
      <button type="button" className={btn} onClick={download}>
        {t.download}
      </button>
      <button type="button" className={btn} onClick={shareToThreads}>
        {t.shareThreads}
      </button>
      {hasAmounts && (
        <button
          type="button"
          className={btn}
          onClick={() => setHidden((v) => !v)}
          aria-pressed={hidden}
        >
          {hidden ? t.showAmounts : t.hideAmounts}
        </button>
      )}
      {done && <span className="text-xs text-emerald-500">{t.hint}</span>}
    </div>
  )
}
