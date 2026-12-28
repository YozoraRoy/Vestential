'use client'
import { useEffect, useState } from 'react'
import Link from 'next/link'

const SYMBOLS = ['0056', '00878', '00919', '00713', '0050'] as const
interface Row { symbol: string; name: string | null; year: string | null; totalCash: number | null; count: number | null; ttm: number | null; latestFilled: boolean | null; latestExDate: string | null }

/**
 * 高股息 ETF 年度成績單（#431 P2）：只呈現站內既有口徑——
 * 年度現金配息合計（TWSE 除息資料）＋最近一次除息填息狀態（未還原收盤價、40 交易日窗口）。
 * 不做含息總報酬排名：價格起訖口徑未定版前不杜撰數字；配息合計不等於賺最多。
 */
export function EtfAnnualScorecard() {
  const [rows, setRows] = useState<Row[] | null>(null)
  useEffect(() => {
    let cancelled = false
    Promise.all(SYMBOLS.map(async (symbol): Promise<Row> => {
      try {
        const res = await fetch(`/api/dividend-refill?symbol=${symbol}`)
        if (!res.ok) throw new Error(String(res.status))
        const j = await res.json()
        const annual = j?.dividend_policy?.annualTotals?.[0] ?? null
        const events = [...(j?.stats?.events ?? [])].sort((a: { exDate: string }, b: { exDate: string }) => b.exDate.localeCompare(a.exDate))
        const latest = events[0] ?? null
        return { symbol, name: j?.name ?? null, year: annual?.year ?? null, totalCash: annual?.totalCash ?? null, count: annual?.count ?? null, ttm: j?.dividend_policy?.ttmCashDividend ?? null, latestFilled: latest ? Boolean(latest.filled) : null, latestExDate: latest?.exDate ?? null }
      } catch {
        return { symbol, name: null, year: null, totalCash: null, count: null, ttm: null, latestFilled: null, latestExDate: null }
      }
    })).then((r) => { if (!cancelled) setRows(r) })
    return () => { cancelled = true }
  }, [])

  return (
    <section className="mt-8 rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] p-5">
      <h2 className="text-base font-semibold text-[var(--text-primary)]">高股息 ETF 年度成績單</h2>
      <p className="mt-1 text-xs leading-relaxed text-[var(--text-secondary)]">
        配息合計不等於賺最多：下表為年度現金配息合計與最近一次除息的填息狀態（未還原收盤價、40 個交易日窗口），
        含息總報酬還要看價格漲跌，本表不做排名式結論。點代號看單檔填息回顧。
      </p>
      {rows === null ? (
        <p className="mt-3 text-sm text-[var(--text-secondary)]">載入中…</p>
      ) : (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[560px] text-sm">
            <thead><tr className="text-left text-[var(--text-secondary)]">
              <th className="py-2 pr-3 font-medium">ETF</th><th className="py-2 pr-3 font-medium">年度配息合計（元）</th>
              <th className="py-2 pr-3 font-medium">次數</th><th className="py-2 pr-3 font-medium">近 12 個月合計（元）</th>
              <th className="py-2 font-medium">最近除息填息狀態</th>
            </tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.symbol} className="border-t border-[var(--border)]">
                  <td className="py-2 pr-3"><Link className="text-[var(--accent)] font-medium" href={`/dividend-refill?symbol=${r.symbol}`}>{r.symbol}{r.name ? ` ${r.name}` : ''}</Link></td>
                  <td className="py-2 pr-3 tabular-nums">{r.totalCash != null ? `${r.totalCash.toFixed(3)}（${r.year}）` : '資料累積中'}</td>
                  <td className="py-2 pr-3 tabular-nums">{r.count ?? '—'}</td>
                  <td className="py-2 pr-3 tabular-nums">{r.ttm != null ? r.ttm.toFixed(3) : '—'}</td>
                  <td className="py-2">{r.latestExDate ? `${r.latestExDate} 除息 · ${r.latestFilled ? '已填息（收盤）' : '尚未填息（收盤）'}` : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="mt-2 text-xs text-[var(--text-secondary)]">資料來源：TWSE 除息資料與站內填息計算，數字以公告為準；不構成投資建議。</p>
    </section>
  )
}
