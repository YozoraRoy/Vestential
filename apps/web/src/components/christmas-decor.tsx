// ─── 聖誕主題裝飾（12/24–12/30，server component，純 CSS）────────────
// 依現有 design token：燈飾用 --accent-green/red/amber/cyan，雪花用
// --text-primary 低透明度。pointer-events-none＋aria-hidden，不擋點擊、
// 不進輔助科技；prefers-reduced-motion 全停動畫；手機雪花減量。
// 區間外由 layout 不渲染本元件，零成本。關閉橫幅僅隱藏橫幅，燈飾與雪花保留。

const LIGHT_COLORS = [
  'var(--accent-red)',
  'var(--accent-amber)',
  'var(--accent-green)',
  'var(--accent-cyan)',
  'var(--accent-violet)',
] as const

// 固定偽隨機位置（deterministic，避免 SSR/hydration 不一致）
const SNOW = Array.from({ length: 36 }, (_, i) => ({
  left: (i * 37 + 11) % 100,
  size: 2 + ((i * 13) % 3),
  duration: 9 + ((i * 7) % 8),
  delay: -((i * 11) % 14),
  drift: ((i * 17) % 41) - 20,
  opacity: 0.25 + ((i * 19) % 40) / 100,
}))

export function ChristmasDecor() {
  return (
    <>
      {/* 燈飾須與 header 同 z-50 且 DOM 在其後，否則被 sticky header（z-50、半透明底）蓋住 [實查 2026-12-24] */}
      <div aria-hidden="true" className="christmas-lights pointer-events-none fixed inset-x-0 top-0 z-50 overflow-hidden">
        {Array.from({ length: 48 }, (_, i) => (
          <span
            key={i}
            className="christmas-bulb"
            style={{
              background: LIGHT_COLORS[i % LIGHT_COLORS.length],
              boxShadow: `0 0 8px 2px ${LIGHT_COLORS[i % LIGHT_COLORS.length]}`,
              animationDelay: `${(i % 8) * 0.35}s`,
            }}
          />
        ))}
      </div>
      <div aria-hidden="true" className="christmas-decor pointer-events-none fixed inset-0 z-40 overflow-hidden">
      {SNOW.map((f, i) => (
        <span
          key={i}
          className="christmas-snow"
          style={
            {
              left: `${f.left}%`,
              width: f.size,
              height: f.size,
              opacity: f.opacity,
              animationDuration: `${f.duration}s`,
              animationDelay: `${f.delay}s`,
              '--drift': `${f.drift}px`,
            } as React.CSSProperties
          }
        />
      ))}
      <style>{`
        .christmas-lights {
          display: flex; justify-content: space-between;
          padding: 0 6px; height: 18px;
        }
        .christmas-bulb {
          width: 7px; height: 7px; border-radius: 9999px; flex: none;
          margin-top: 3px;
          animation: christmas-twinkle 2.8s ease-in-out infinite alternate;
        }
        .christmas-bulb:nth-child(even) { margin-top: 9px; }
        @keyframes christmas-twinkle {
          from { opacity: 0.45; }
          to { opacity: 1; }
        }
        .christmas-snow {
          position: absolute; top: -4vh; border-radius: 9999px;
          background: var(--text-primary);
          animation-name: christmas-fall;
          animation-timing-function: linear;
          animation-iteration-count: infinite;
        }
        @keyframes christmas-fall {
          to { transform: translate3d(var(--drift, 0px), 108vh, 0); }
        }
        @media (max-width: 640px) {
          .christmas-snow:nth-child(n+20) { display: none; }
          .christmas-bulb:nth-child(even) { display: none; }
        }
        @media (prefers-reduced-motion: reduce) {
          .christmas-bulb, .christmas-snow { animation: none; }
          .christmas-snow { display: none; }
        }
      `}</style>
      </div>
    </>
  )
}
