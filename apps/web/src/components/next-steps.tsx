import Link from 'next/link'

export interface NextStep { href: string; label: string; desc: string }

/** 工具頁「下一步」串連（#431 P5）：統一 utm 標記，量測站內串連成效。 */
export function withNextStepUtm(href: string): string {
  const sep = href.includes('?') ? '&' : '?'
  return `${href}${sep}utm_source=vestential&utm_medium=next_step`
}

export function NextSteps({ title = '下一步', steps }: { title?: string; steps: NextStep[] }) {
  if (steps.length === 0) return null
  return (
    <section className="mt-8">
      <h2 className="mb-3 text-lg font-bold text-[var(--text-primary)]">{title}</h2>
      <div className="grid gap-3 sm:grid-cols-2">
        {steps.map((s) => (
          <Link key={s.href + s.label} href={withNextStepUtm(s.href)} className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-5 py-4 transition hover:border-[var(--accent)]">
            <div className="font-semibold text-[var(--text-primary)]">{s.label} →</div>
            <p className="mt-1 text-sm text-[var(--text-secondary)]">{s.desc}</p>
          </Link>
        ))}
      </div>
    </section>
  )
}
