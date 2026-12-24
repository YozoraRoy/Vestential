// ─── 聖誕雪花（12/24–12/30，server component，純 CSS）──────────────
// #412 重設計：燈飾已移入 FestivalBanner 橫幅內（垂弧燈串收在橫幅
// overflow-hidden 內），不再有 fixed 全寬燈列溢出到 header 之上；
// 本元件僅保留全站低密度雪花。z-index 用 --festival-z-snow（20，
// 低於 tooltip 30／搜尋下拉 40／header 與 modal 50），pointer-events
// none＋aria-hidden，動畫只用 transform/opacity，reduced-motion 隱藏，
// 手機減量。關閉橫幅會一併收起燈飾，雪花保留。區間外 layout 不渲染。

const SNOW = Array.from({ length: 28 }, (_, i) => ({
  left: (i * 37 + 11) % 100,
  size: 2 + ((i * 13) % 3),
  duration: 10 + ((i * 7) % 8),
  delay: -((i * 11) % 14),
  drift: ((i * 17) % 41) - 20,
  opacity: 0.18 + ((i * 19) % 32) / 100,
}))

export function ChristmasDecor() {
  return (
    <div
      aria-hidden="true"
      className="christmas-snow-layer pointer-events-none fixed inset-0 overflow-hidden"
      style={{ zIndex: 'var(--festival-z-snow)' }}
    >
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
        .christmas-snow {
          position: absolute; top: -4vh; border-radius: var(--festival-radius);
          background: var(--festival-frost);
          animation-name: christmas-fall;
          animation-timing-function: linear;
          animation-iteration-count: infinite;
          will-change: transform;
        }
        @keyframes christmas-fall {
          to { transform: translate3d(var(--drift, 0px), 108vh, 0); }
        }
        @media (max-width: 640px) {
          .christmas-snow:nth-child(n+16) { display: none; }
        }
        @media (prefers-reduced-motion: reduce) {
          .christmas-snow { display: none; animation: none; }
        }
      `}</style>
    </div>
  )
}
