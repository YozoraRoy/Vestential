'use client'

/**
 * 小資配息健檢（Issue #316）：配息組成卡內的互動試算區塊。
 * 輸入持有張數 → 本金穿透（平準金）／實領金額（扣健保＋匯費）／
 * 二代健保安全張數。計算走 lib/dividend-health-check.ts 純函式。
 * 僅適用境內台股 ETF 的 54C 口徑（本卡資料來源為投信分配收益公告）。
 */
import { useMemo, useState } from 'react'
import {
  computeDividendHealthCheck,
  TRANSFER_FEE_PER_PAYMENT,
  type C54Source,
} from '@/lib/dividend-health-check'

export interface DividendHealthCheckProps {
  amountPerUnit: number
  stage: 'final' | 'estimated'
  equalizationRatio: number | null
  interestRatio: number | null
  c54Ratio: number | null
  c54Source: C54Source
  paymentsPerYear: number | null
  historyCount: number
}

function nt(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return '—'
  return `NT$ ${Math.round(n).toLocaleString('zh-TW')}`
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1">
      <span className="text-sm text-[var(--text-secondary)]">{label}</span>
      <span
        className={
          strong
            ? 'text-base font-semibold text-[var(--text-primary)]'
            : 'text-sm tabular-nums text-[var(--text-primary)]'
        }
      >
        {value}
      </span>
    </div>
  )
}

export function DividendHealthCheck(props: DividendHealthCheckProps) {
  const [lotsText, setLotsText] = useState('10')
  const [deductFee, setDeductFee] = useState(true)

  const lots = Number(lotsText)
  const result = useMemo(() => {
    if (!Number.isFinite(lots) || lots <= 0) return null
    return computeDividendHealthCheck({
      amountPerUnit: props.amountPerUnit,
      equalizationRatio: props.equalizationRatio,
      interestRatio: props.interestRatio,
      c54Ratio: props.c54Ratio,
      lots,
      feePerPayment: deductFee ? TRANSFER_FEE_PER_PAYMENT : 0,
      paymentsPerYear: props.paymentsPerYear,
    })
  }, [lots, deductFee, props])

  const progressPct =
    result?.progressToThreshold != null ? Math.round(result.progressToThreshold * 100) : null

  return (
    <div className="mt-4 rounded-lg border border-[var(--border)] bg-[var(--bg-secondary)] px-4 py-3">
      <p className="text-sm font-semibold text-[var(--text-primary)]">
        小資配息健檢（以最新一期組成試算）
        {props.stage === 'estimated' && (
          <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">
            本期為預估組成
          </span>
        )}
      </p>

      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2">
        <label className="flex items-center gap-2 text-sm text-[var(--text-secondary)]">
          我持有
          <input
            type="number"
            inputMode="decimal"
            min="0.1"
            step="0.1"
            value={lotsText}
            onChange={(e) => setLotsText(e.target.value)}
            className="w-20 rounded border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-right tabular-nums text-[var(--text-primary)]"
          />
          張（可輸入小數，支援零股換算）
        </label>
        <label className="flex items-center gap-2 text-sm text-[var(--text-secondary)]">
          <input
            type="checkbox"
            checked={deductFee}
            onChange={(e) => setDeductFee(e.target.checked)}
          />
          配息帳戶需扣 NT$ 10 跨行匯費
        </label>
      </div>

      {result && (
        <div className="mt-2 divide-y divide-[var(--border)]">
          <Row label="本次配息總額" value={nt(result.gross)} />
          {result.equalizationAmount != null && (
            <Row
              label={`其中收益平準金（自己的本金配給自己${
                props.equalizationRatio != null
                  ? `，占 ${Math.round(props.equalizationRatio * 1000) / 10}%`
                  : ''
              }）`}
              value={nt(result.equalizationAmount)}
            />
          )}
          {result.c54Amount != null ? (
            <Row
              label={`54C 股利所得（二代健保基數${
                props.c54Source === 'conservative' ? '，公告未拆分、以股利總項保守估計' : ''
              }）`}
              value={nt(result.c54Amount)}
            />
          ) : (
            <div className="py-1 text-sm text-[var(--text-secondary)]">
              54C 股利所得：本期公告有海外所得拆分但 54C 未揭露，無法判定，二代健保不試算。
            </div>
          )}
          {result.premium != null &&
            (result.subjectToNhi ? (
              <Row label="二代健保補充保費（54C 達 2 萬，全額扣 2.11%）" value={`− ${nt(result.premium)}`} />
            ) : (
              <Row label="二代健保補充保費（54C 未達 2 萬門檻）" value={nt(0)} />
            ))}
          {deductFee && (
            <Row
              label={`跨行匯費（每期${result.annualFee != null ? `，一年約 ${nt(result.annualFee)}` : ''}）`}
              value={`− ${nt(result.feeThisPayment)}`}
            />
          )}
          {result.net != null && <Row label="本次實際入帳（估）" value={nt(result.net)} strong />}
        </div>
      )}

      {result && result.progressToThreshold != null && !result.subjectToNhi && (
        <div className="mt-3">
          <div className="h-2 w-full overflow-hidden rounded bg-[var(--border)]" aria-hidden="true">
            <div
              className="h-full rounded bg-emerald-500"
              style={{ width: `${Math.max(2, progressPct ?? 0)}%` }}
            />
          </div>
          <p className="mt-1 text-xs leading-relaxed text-[var(--text-secondary)]">
            {result.totalLotsAtThreshold != null ? (
              <>
                二代健保安全進度 {progressPct}%：以本期組成計算，持有約 {result.totalLotsAtThreshold}{' '}
                張起單次 54C 才會達到 NT$ 20,000 扣繳門檻
                {result.lotsToThreshold != null && result.lotsToThreshold > 0
                  ? `，你還差約 ${result.lotsToThreshold} 張`
                  : ''}
                。
              </>
            ) : (
              <>本期 54C 為 0，此組成下不會觸發二代健保扣繳。</>
            )}
            {result.nearThreshold &&
              ' 已接近門檻：每期 54C 占比會變動，下一期組成不同就可能跨過，留意定案公告。'}
          </p>
        </div>
      )}

      <p className="mt-3 text-xs leading-relaxed text-[var(--text-secondary)]">
        本試算僅適用境內台股 ETF 的 54C 口徑；債券與海外股票 ETF 配息屬海外所得，不在此試算範圍。
        {result != null && result.interestAmount != null && result.interestAmount > 0 &&
          ` 本期含利息所得 ${nt(result.interestAmount)}，依法可能另行計入補充保費，本試算未併入。`}
        {' '}門檻以單次給付認定；同檔 ETF 分散在多個帳戶時，各帳戶分別給付，實際扣繳以保管機構作業為準。
        配息匯入與投信配合銀行同戶可省跨行匯費。股利所得稅有合併計稅（8.5% 抵減）與分開計稅（28%）兩制，
        依個人所得而定，本工具不試算；想做全年現金流與稅費規劃，可用{' '}
        <a href="/cashflow-plan" className="text-[var(--accent)] underline">
          現金流規劃工具
        </a>
        。組成資料涵蓋近 {props.historyCount} 期公告，本試算以最新一期為準，實際以定案公告與個人申報為準。
      </p>
    </div>
  )
}
