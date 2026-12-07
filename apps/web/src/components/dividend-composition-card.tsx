/**
 * 配息組成展示卡（Issue #270 Phase 1a）：SSR server component，唯讀展示。
 * 資料來自 #263 管線（MOPS 分配收益公告）；預估/定案以徽章標示，
 * 54C/71 拆分僅在公告 PDF 解析有值時出現，缺值顯示「—」不補 0。
 */
import type {
  CompositionSegmentKey,
  DividendCompositionData,
  DividendCompositionPeriod,
} from '@/lib/dividend-composition'
import {
  classifyPeriod54c,
  estimatePaymentsPerYear,
} from '@/lib/dividend-health-check'
import { DividendHealthCheck } from './dividend-health-check'

const SEGMENT_LABEL: Record<CompositionSegmentKey, string> = {
  dividend: '股利所得',
  interest: '利息所得',
  equalization: '收益平準金',
  capitalGain: '已實現資本利得',
  other: '其他',
}

const SEGMENT_COLOR: Record<CompositionSegmentKey, string> = {
  dividend: '#2563eb',
  interest: '#0891b2',
  equalization: '#d97706',
  capitalGain: '#15803d',
  other: '#6b7280',
}

const TABLE_KEYS: CompositionSegmentKey[] = ['dividend', 'interest', 'equalization', 'capitalGain', 'other']

function pct(r: number | null | undefined): string {
  if (r == null || !Number.isFinite(r)) return '—'
  return `${(r * 100).toFixed(1)}%`
}

function fmtAmount(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return '—'
  return n.toLocaleString('zh-TW', { minimumFractionDigits: 4, maximumFractionDigits: 4 })
}

function StageBadge({ stage }: { stage: DividendCompositionPeriod['stage'] }) {
  return stage === 'final' ? (
    <span className="rounded-full bg-green-100 px-2 py-0.5 text-xs font-medium text-green-800">定案</span>
  ) : (
    <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">預估</span>
  )
}

export function DividendCompositionCard({ data }: { data: DividendCompositionData }) {
  const c = data.current
  const hasSplit = c.dividend54cRatio != null || c.dividend71Ratio != null
  const c54 = classifyPeriod54c(c)
  const paymentsPerYear = estimatePaymentsPerYear(data.history.map((p) => p.evalDate))
  return (
    <section className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-5 py-4">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <h2 className="text-base font-semibold text-[var(--text-primary)]">配息組成（最新一期）</h2>
        <StageBadge stage={c.stage} />
      </div>
      <p className="text-sm leading-relaxed text-[var(--text-secondary)]">
        評價日 {c.evalDate}，每單位配發 <strong className="text-[var(--text-primary)]">{fmtAmount(c.amountPerUnit)}</strong> 元
        {c.exDate && <>，除息日 {c.exDate}</>}
        {c.payDate && <>，發放日 {c.payDate}</>}
        。同一檔 ETF 每期組成可能不同，以下為本期公告的實際組成
        {c.stage === 'estimated' && '（期前預估，定案以期後公告為準）'}。
      </p>

      {c.segments.length > 0 && (
        <>
          <div className="mt-3 flex h-3 w-full overflow-hidden rounded" aria-hidden="true">
            {c.segments.map((s) => (
              <span
                key={s.key}
                style={{ width: `${Math.max(0, s.ratio * 100)}%`, backgroundColor: SEGMENT_COLOR[s.key] }}
              />
            ))}
          </div>
          <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm text-[var(--text-secondary)]">
            {c.segments.map((s) => (
              <li key={s.key} className="flex items-center gap-1.5">
                <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: SEGMENT_COLOR[s.key] }} />
                {SEGMENT_LABEL[s.key]} <strong className="text-[var(--text-primary)]">{pct(s.ratio)}</strong>
              </li>
            ))}
          </ul>
        </>
      )}

      {hasSplit && (
        <p className="mt-3 text-sm leading-relaxed text-[var(--text-secondary)]">
          其中股利所得拆分（占總配息）：54C 股利所得 {pct(c.dividend54cRatio)}
          {c.dividend71Ratio != null && <>，71 海外所得 {pct(c.dividend71Ratio)}</>}
          。54C 占比與股利所得稅、二代健保補充保費有關，實際以定案公告與個人申報為準。
        </p>
      )}

      {c.amountPerUnit != null && c.amountPerUnit > 0 && (
        <DividendHealthCheck
          amountPerUnit={c.amountPerUnit}
          stage={c.stage}
          equalizationRatio={c.ratios.equalization}
          interestRatio={c.ratios.interest}
          c54Ratio={c54.ratio}
          c54Source={c54.source}
          paymentsPerYear={paymentsPerYear}
          historyCount={data.history.length}
        />
      )}

      {c.totalRatio > 0 && c.totalRatio < 0.995 && (
        <p className="mt-2 text-xs text-[var(--text-secondary)]">
          註：本期公告揭露之組成合計 {pct(c.totalRatio)}，其餘未分類或未揭露。
        </p>
      )}

      {data.history.length > 1 && (
        <>
          <p className="mb-2 mt-4 text-sm font-medium text-[var(--text-primary)]">近期各期組成</p>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-[var(--text-secondary)]">
                  <th className="py-1 pr-3 font-medium">評價日</th>
                  <th className="py-1 pr-3 font-medium">階段</th>
                  <th className="py-1 pr-3 font-medium">每單位（元）</th>
                  {TABLE_KEYS.map((k) => (
                    <th key={k} className="py-1 pr-3 font-medium">{SEGMENT_LABEL[k]}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.history.map((p) => (
                  <tr key={p.evalDate} className="border-t border-[var(--border)]">
                    <td className="py-1 pr-3 tabular-nums">{p.evalDate}</td>
                    <td className="py-1 pr-3">{p.stage === 'final' ? '定案' : '預估'}</td>
                    <td className="py-1 pr-3 tabular-nums">{fmtAmount(p.amountPerUnit)}</td>
                    {TABLE_KEYS.map((k) => (
                      <td key={k} className="py-1 pr-3 tabular-nums">{pct(p.ratios[k])}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      <p className="mt-3 text-xs leading-relaxed text-[var(--text-secondary)]">
        資料來源：公開資訊觀測站發行人「分配收益公告」。本表為資訊整理，不構成投資或稅務建議。
      </p>
    </section>
  )
}
