'use client'

import { useCallback, useEffect, useState } from 'react'

// ─── 節慶全域橫幅（client）─────────────────────────────────────────
// role=status、可鍵盤關閉（button＋Esc）、cookie 當日關閉
// （festival-banner-dismissed:YYYY-MM-DD=1，Path=/，Max-Age 約 10 天，
// key 帶日期天然過期，隔日 key 不同即恢復顯示）、
// prefers-reduced-motion 停動畫、360px 不溢出、深色 tokens＋金綠漸層＋glassmorphism。
// 棄用說明：舊版曾用 sessionStorage 當日關閉，但 SSR 看不到 sessionStorage，
// 重整時 server 照印橫幅、client 掛載才藏造成閃爍；故改 cookie 版並由
// app/layout.tsx 以 cookies() 在 server 直出時閘門。舊 sessionStorage 讀寫已移除，不雙軌。
// 橫圖：全幅 /festival-mid-autumn.jpg（手機 object-center 裁中，圖高 220→260px），
// 深色漸層壓字保可讀性；圖檔缺失時 onError 隱藏 img，以底層金綠漸層兜底不斷裂。

interface FestivalBannerProps {
  message: string
  dismissLabel: string
  /** Asia/Taipei 的 YYYY-MM-DD（cookie 當日關閉 key 用）。 */
  dateStr: string
  /** christmas：無橫圖，頂部內建垂弧燈串＋松枝帶（--festival-* token，#412）。 */
  variant?: 'mid-autumn' | 'christmas' | 'new-year'
}

function dismissKey(dateStr: string): string {
  return `festival-banner-dismissed:${dateStr}`
}

/** cookie 是否已有當日關閉紀錄（缺 cookie／隱私模式一律回 false，照常顯示不炸）。 */
function hasDismissCookie(key: string): boolean {
  try {
    if (typeof document === 'undefined') return false
    const raw = document.cookie
    if (!raw) return false
    return raw.split('; ').some((part) => part === `${key}=1`)
  } catch {
    /* cookie 不可用時忽略，橫幅照常顯示 */
    return false
  }
}

// ─── 聖誕垂弧燈串（#412）───────────────────────────────────────────
// 3 段垂弧燈線（SVG parabola）＋燈泡沿線分布＋弧心吊飾，全收在橫幅
// 頂部 --festival-garland-height 高度內（overflow-hidden），不溢出
// 橫幅、不蓋 header/文字/關閉鈕。位置 deterministic（SSR 一致），
// 燈泡負 delay 錯開閃爍；手機減量；reduced-motion 停動畫留靜態。
const BULB_COLORS = [
  'var(--festival-bulb-red)',
  'var(--festival-bulb-amber)',
  'var(--festival-bulb-green)',
  'var(--festival-bulb-cyan)',
  'var(--festival-bulb-violet)',
] as const
const ARCS = 3
const BULBS_PER_ARC = 9
const BULBS = Array.from({ length: ARCS * BULBS_PER_ARC }, (_, i) => {
  const arc = Math.floor(i / BULBS_PER_ARC)
  const t = ((i % BULBS_PER_ARC) + 0.5) / BULBS_PER_ARC
  return {
    left: ((arc + t) / ARCS) * 100,
    // 拋物線垂弧：弧端貼頂、弧心下垂至 garland 高度約 62%
    top: 6 + 216 * t * (1 - t),
    color: BULB_COLORS[i % BULB_COLORS.length],
    delay: -((i % 8) * 0.35),
  }
})
const ORNAMENTS = Array.from({ length: ARCS }, (_, arc) => ({
  left: ((arc + 0.5) / ARCS) * 100,
  color: arc === 1 ? 'var(--festival-gold)' : 'var(--festival-holly)',
  delay: -(arc * 1.4),
}))

function ChristmasGarland() {
  return (
    <div aria-hidden="true" className="festival-garland pointer-events-none relative w-full overflow-hidden">
      <svg
        className="absolute inset-0 h-full w-full"
        viewBox="0 0 1200 100"
        preserveAspectRatio="none"
        focusable="false"
      >
        {[0, 1, 2].map((arc) => (
          <path
            key={arc}
            d={`M ${arc * 400} 6 Q ${arc * 400 + 200} 96 ${arc * 400 + 400} 6`}
            fill="none"
            stroke="var(--festival-wire)"
            strokeWidth="2.5"
            vectorEffect="non-scaling-stroke"
          />
        ))}
      </svg>
      {BULBS.map((b, i) => (
        <span
          key={i}
          className="festival-bulb"
          style={{ left: `${b.left}%`, top: `${b.top}%`, color: b.color, animationDelay: `${b.delay}s` }}
        />
      ))}
      {ORNAMENTS.map((o, i) => (
        <span
          key={i}
          className="festival-ornament"
          style={{ left: `${o.left}%`, color: o.color, animationDelay: `${o.delay}s` }}
        />
      ))}
    </div>
  )
}


// ─── A 深夜雪原場景（Roy 2026-12-24 選定示意圖 A）──────────────────
// 深藍夜空底（--festival-banner-bg）＋右側月亮/松樹剪影/雪原＋星雪點，
// 全收在橫幅 overflow-hidden 內；手機剪影縮小淡化不搶文字。
const STARS = Array.from({ length: 42 }, (_, i) => ({
  left: (i * 29 + 7) % 100,
  top: (i * 17 + 5) % 88,
  size: 1.5 + ((i * 7) % 3),
  opacity: 0.25 + ((i * 11) % 55) / 100,
}))

function ChristmasNightScene() {
  return (
    <div aria-hidden="true" className="festival-night-scene pointer-events-none absolute inset-0 overflow-hidden">
      {STARS.map((st, i) => (
        <span key={i} className="festival-star" style={{ left: `${st.left}%`, top: `${st.top}%`, width: st.size, height: st.size, opacity: st.opacity }} />
      ))}
      <svg className="festival-pines" viewBox="0 0 360 150" preserveAspectRatio="xMaxYMax meet" focusable="false">
        <path d="M292 18a26 26 0 1 0 18 44 32 32 0 1 1-18-44Z" fill="var(--festival-moon)" opacity="0.95" />
        <ellipse cx="210" cy="150" rx="230" ry="26" fill="var(--festival-snowfield)" />
        {[150, 215, 285].map((x, i) => {
          const h = [92, 128, 104][i]; const w = h * 0.62
          return (
            <g key={x} fill="var(--festival-pine-silhouette)">
              <path d={`M${x} ${150 - h} L${x + w / 2} ${150 - h * 0.38} L${x + w * 0.3} ${150 - h * 0.38} L${x + w * 0.62} 150 L${x - w * 0.62} 150 L${x - w * 0.3} ${150 - h * 0.38} L${x - w / 2} ${150 - h * 0.38} Z`} />
              <rect x={x - 3} y="140" width="6" height="10" />
            </g>
          )
        })}
      </svg>
    </div>
  )
}

// ─── 新年 B 加高醒目版（Roy 2026-12-28 選定示意圖 B）──────────────
// 橫幅約 170px；煙火與 101 各自獨立定位（固定尺寸 SVG），不靠單一
// slice 裁切——舊版寬螢幕只剩底部、煙火與塔頂被裁掉。大樓層以
// preserveAspectRatio="none" 拉伸鋪滿寬度（矩形拉伸無礙）；手機隱藏
// 部分煙火、101 縮小保留；reduced-motion 停閃爍留靜態煙火。
const FIREWORKS = [
  { left: '41%', top: 14, size: 104, color: 'var(--festival-firework-violet)', delay: -0.6 },
  { left: '52%', top: 6, size: 148, color: 'var(--festival-firework-gold)', delay: 0 },
  { left: '65%', top: 12, size: 118, color: 'var(--festival-firework-pink)', delay: -1.2 },
  { left: '76%', top: 20, size: 128, color: 'var(--festival-firework-cyan)', delay: -2.1 },
] as const
const BUILDINGS = [
  [0, 52, 46], [52, 38, 34], [92, 64, 52], [150, 44, 40], [196, 72, 56],
  [258, 40, 36], [300, 58, 48], [354, 46, 42], [402, 68, 54], [462, 42, 38],
  [506, 60, 50], [562, 48, 44], [612, 74, 58], [676, 44, 40], [722, 62, 52],
  [780, 50, 46], [832, 70, 56], [894, 46, 42], [942, 60, 50], [998, 44, 40],
  [1044, 58, 48], [1098, 42, 44], [1148, 62, 52],
] as const

function Firework({ left, top, size, color, delay }: (typeof FIREWORKS)[number]) {
  return (
    <svg
      className="festival-firework-burst"
      style={{ left, top, width: size, height: size, animationDelay: `${delay}s` }}
      viewBox="-50 -50 100 100"
      focusable="false"
    >
      <g className="festival-firework" style={{ animationDelay: `${delay}s` }} stroke={color} strokeWidth="3" strokeLinecap="round">
        {Array.from({ length: 12 }, (_, k) => {
          const a = (k / 12) * Math.PI * 2
          return <line key={k} x1={Math.cos(a) * 14} y1={Math.sin(a) * 14} x2={Math.cos(a) * 44} y2={Math.sin(a) * 44} />
        })}
        <circle cx="0" cy="0" r="4.5" fill={color} stroke="none" />
      </g>
    </svg>
  )
}

function NewYearScene() {
  return (
    <div aria-hidden="true" className="festival-newyear-scene pointer-events-none absolute inset-0 overflow-hidden">
      {STARS.map((st, i) => (
        <span key={i} className="festival-star" style={{ left: `${st.left}%`, top: `${st.top}%`, width: st.size, height: st.size, opacity: st.opacity }} />
      ))}
      {FIREWORKS.map((f, i) => (
        <Firework key={i} {...f} />
      ))}
      <svg className="festival-skyline" viewBox="0 0 1200 170" preserveAspectRatio="none" focusable="false">
        <g fill="var(--festival-skyline-silhouette)">
          {BUILDINGS.map(([x, h, w], i) => (
            <rect key={i} x={x} y={170 - h} width={w} height={h} />
          ))}
        </g>
        <g fill="var(--festival-skyline-window)">
          {BUILDINGS.flatMap(([x, h, w], bi) =>
            Array.from({ length: 6 }, (_, k) => (
              <rect key={`${bi}-${k}`} x={x + 6 + ((k * 13 + bi * 7) % Math.max(8, w - 14))} y={170 - h + 8 + ((k * 17 + bi * 5) % Math.max(10, h - 18))} width="4" height="5" opacity={0.45 + ((k + bi) % 3) * 0.25} />
            )),
          )}
        </g>
      </svg>
      {/* 節節高升塔樓（101 意象）：獨立 SVG 完整顯示，不貼右緣、不被關閉鈕遮。 */}
      <svg className="festival-tower101" viewBox="0 0 100 170" preserveAspectRatio="xMidYMax meet" focusable="false">
        <path d="M22 170 L30 124 L24 124 L33 96 L27 96 L36 70 L30 70 L39 46 L47 18 L50 8 L53 18 L61 46 L70 70 L64 70 L73 96 L67 96 L76 124 L70 124 L78 170 Z" fill="var(--festival-skyline-silhouette)" stroke="var(--festival-firework-cyan)" strokeWidth="1.6" />
        <rect x="49" y="0" width="2.5" height="10" fill="var(--festival-firework-gold)" />
        <g fill="var(--festival-skyline-window)">
          {[58, 82, 108, 136, 156].map((y) => (
            <rect key={y} x="40" y={y} width="20" height="5" />
          ))}
        </g>
        <circle cx="50" cy="4" r="4" fill="var(--festival-firework-gold)" className="festival-firework" />
      </svg>
    </div>
  )
}

export function FestivalBanner({ message, dismissLabel, dateStr, variant = 'mid-autumn' }: FestivalBannerProps) {
  const [dismissed, setDismissed] = useState(false)

  useEffect(() => {
    if (hasDismissCookie(dismissKey(dateStr))) setDismissed(true)
  }, [dateStr])

  const dismiss = useCallback(() => {
    try {
      // 關閉寫 cookie（Path=/ 全站可見；Max-Age 約 10 天，key 帶日期天然過期）。
      document.cookie = `${dismissKey(dateStr)}=1; Path=/; Max-Age=864000; SameSite=Lax`
    } catch {
      /* 寫入失敗仍關閉本次顯示 */
    }
    setDismissed(true)
  }, [dateStr])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') dismiss()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [dismiss])

  if (dismissed) return null

  return (
    <div
      role="status"
      aria-live="polite"
      className={`festival-banner relative flex w-full max-w-full box-border overflow-hidden backdrop-blur-md ${variant === 'christmas' ? 'festival-banner-christmas h-auto flex-col items-stretch' : variant === 'new-year' ? 'festival-banner-newyear h-auto flex-col items-stretch' : 'h-[220px] items-end gap-2 md:h-[260px]'}`}
    >
      {variant === 'mid-autumn' && (
        /* eslint-disable-next-line @next/next/no-img-element */
        <img
        src="/festival-mid-autumn.jpg"
        alt=""
        aria-hidden="true"
        onError={(e) => {
          e.currentTarget.style.display = 'none'
        }}
          className="pointer-events-none absolute inset-0 h-full w-full object-cover object-center"
        />
      )}
      {variant === 'mid-autumn' && (
        <div aria-hidden="true" className="festival-banner-scrim pointer-events-none absolute inset-0" />
      )}
      {variant === 'christmas' && <ChristmasNightScene />}
      {variant === 'new-year' && <NewYearScene />}
      {variant === 'christmas' && <ChristmasGarland />}
      <div className="festival-banner-content relative flex w-full max-w-full box-border items-center">
        {variant === 'new-year' ? (
          <p className="festival-newyear-message m-0 min-w-0 flex-1 break-words [text-shadow:0_1px_8px_rgba(0,0,0,0.85)]">
            <span className="festival-newyear-title">{message.split(/[！!]/)[0]}！</span>
            <span className="festival-newyear-subtitle">{message.split(/[！!]/).slice(1).join('！').trim()}</span>
          </p>
        ) : (
          <p className={`m-0 min-w-0 flex-1 leading-relaxed break-words text-white [text-shadow:0_1px_8px_rgba(0,0,0,0.85)] ${variant !== 'mid-autumn' ? 'festival-banner-message text-base font-semibold md:text-lg' : 'text-sm'}`}>
            {message}
          </p>
        )}
      </div>
      {/* 關閉鈕：右下角小圓鈕（36px 觸控），只留 ✕，三語說明走 aria-label/title。 */}
      <button
        type="button"
        onClick={dismiss}
        aria-label={dismissLabel}
        title={dismissLabel}
        className="festival-close-pill absolute right-2 bottom-2 z-10 inline-flex h-9 w-9 min-h-9 min-w-9 flex-none cursor-pointer items-center justify-center rounded-full p-0 text-base leading-none font-bold focus-visible:outline-2 focus-visible:outline-[var(--accent)] focus-visible:outline-offset-2"
      >
        <span aria-hidden="true">✕</span>
      </button>
      <style>{`
        .festival-banner {
          background:
            linear-gradient(100deg, rgba(20, 83, 45, 0.55), rgba(113, 63, 18, 0.45)),
            rgba(11, 13, 19, 0.72);
          border-bottom: 1px solid rgba(250, 204, 21, 0.35);
          box-shadow: 0 0 24px rgba(34, 197, 94, 0.18), 0 0 32px rgba(250, 204, 21, 0.1);
          animation: festival-glow 5s ease-in-out infinite;
        }
        .festival-banner-scrim {
          background: linear-gradient(180deg, rgba(6, 10, 8, 0.28) 0%, rgba(6, 10, 8, 0.62) 100%);
        }
        @keyframes festival-glow {
          0%, 100% { box-shadow: 0 0 24px rgba(34, 197, 94, 0.18), 0 0 32px rgba(250, 204, 21, 0.1); }
          50% { box-shadow: 0 0 32px rgba(34, 197, 94, 0.3), 0 0 44px rgba(250, 204, 21, 0.18); }
        }
        .festival-banner-content {
          gap: var(--festival-banner-gap);
          padding: var(--festival-banner-padding-y) var(--festival-banner-padding-x);
          /* 右側預留關閉圓鈕寬度，文字不被右下角按鈕遮住（手機亦然）。 */
          padding-right: calc(var(--festival-banner-padding-x) + 2.75rem);
        }
        .festival-banner-christmas {
          background: var(--festival-banner-bg);
          border-bottom: 1px solid var(--festival-banner-border);
        }
        .festival-banner-newyear {
          background: var(--festival-newyear-bg);
          border-bottom: 1px solid var(--festival-banner-border);
          min-height: 170px;
        }
        .festival-skyline { position: absolute; inset: 0; width: 100%; height: 100%; }
        .festival-firework-burst { position: absolute; }
        .festival-tower101 { position: absolute; right: 3.5rem; bottom: 0; height: 100%; width: 96px; }
        .festival-newyear-message { max-width: 40%; }
        .festival-newyear-title { display: block; color: var(--festival-gold); font-size: clamp(1.9rem, 3.4vw, 2.75rem); font-weight: 800; line-height: 1.15; }
        .festival-newyear-subtitle { display: block; margin-top: 0.35rem; color: #fff; font-size: clamp(1rem, 1.6vw, 1.25rem); font-weight: 600; line-height: 1.45; }
        .festival-firework { animation: festival-firework-pulse var(--festival-firework-duration) var(--festival-ease) infinite alternate; }
        @keyframes festival-firework-pulse {
          from { opacity: 0.45; }
          to { opacity: 1; }
        }
        .festival-banner-newyear .festival-banner-content { align-items: flex-start; padding-top: 1.75rem; padding-bottom: 1.25rem; }
        @media (max-width: 640px) {
          .festival-skyline { opacity: 0.6; }
          .festival-banner-newyear { min-height: 150px; }
          .festival-newyear-message { max-width: 66%; }
          .festival-firework-burst:nth-of-type(1), .festival-firework-burst:nth-of-type(3) { display: none; }
          .festival-firework-burst { transform: scale(0.62); transform-origin: top left; }
          .festival-tower101 { right: 2.75rem; width: 64px; }
        }
        .festival-garland {
          height: var(--festival-garland-height);
          flex: none;
          background: transparent;
        }
        .festival-bulb {
          position: absolute;
          width: var(--festival-bulb-size); height: calc(var(--festival-bulb-size) * 1.25);
          border-radius: 50% 50% 50% 50% / 42% 42% 58% 58%;
          background: radial-gradient(circle at 35% 30%, var(--festival-frost) 0 18%, currentColor 55%);
          box-shadow: var(--festival-bulb-glow) currentColor;
          transform: translate(-50%, 2px);
          animation: festival-twinkle var(--festival-twinkle-duration) var(--festival-ease) infinite alternate;
        }
        .festival-bulb::before {
          content: ''; position: absolute; left: 50%; top: calc(-1 * var(--festival-socket-height));
          width: var(--festival-socket-width); height: var(--festival-socket-height);
          transform: translateX(-50%);
          background: var(--festival-wire); border-radius: 1px;
        }
        .festival-ornament {
          position: absolute; top: 58%;
          width: var(--festival-ornament-size); height: var(--festival-ornament-size);
          border-radius: var(--festival-radius);
          background: radial-gradient(circle at 32% 28%, var(--festival-frost) 0 14%, currentColor 52%, var(--festival-pine-950) 130%);
          box-shadow: var(--festival-bulb-glow-dim) currentColor;
          transform: translate(-50%, 0);
          transform-origin: 50% -14px;
          animation: festival-sway var(--festival-sway-duration) var(--festival-ease) infinite alternate;
        }
        .festival-ornament::before {
          content: ''; position: absolute; left: 50%; top: -12px;
          width: 1px; height: 12px; background: var(--festival-gold-soft);
        }
        @keyframes festival-twinkle {
          from { opacity: 0.55; box-shadow: var(--festival-bulb-glow-dim) currentColor; }
          to { opacity: 1; box-shadow: var(--festival-bulb-glow) currentColor; }
        }
        @keyframes festival-sway {
          from { transform: translate(-50%, 0) rotate(-4deg); }
          to { transform: translate(-50%, 0) rotate(4deg); }
        }
        @media (max-width: 640px) {
          .festival-bulb:nth-child(odd) { display: none; }
        }
        .festival-star { position: absolute; border-radius: var(--festival-radius); background: var(--festival-frost); }
        .festival-pines { position: absolute; right: 0; bottom: 0; height: 100%; max-width: 46%; }
        .festival-banner-christmas .festival-banner-content { padding-bottom: calc(var(--festival-banner-padding-y) + 0.375rem); }
        .festival-banner-message { max-width: 62%; }
        .festival-close-pill {
          background: var(--festival-close-bg); color: var(--festival-close-text);
          border: 1px solid var(--festival-close-bg); box-shadow: var(--festival-close-shadow);
        }
        .festival-close-pill:hover { background: var(--festival-frost); }
        @media (max-width: 640px) {
          .festival-pines { max-width: 58%; opacity: 0.55; }
          .festival-banner-message { max-width: 100%; }
        }
        @media (prefers-reduced-motion: reduce) {
          .festival-banner, .festival-bulb, .festival-ornament, .festival-firework { animation: none; }
        }
      `}</style>
    </div>
  )
}
