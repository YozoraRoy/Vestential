export default function DcaCheckLoading() {
  return (
    <main className="max-w-5xl mx-auto w-full px-4 py-8 md:py-10">
      <div className="animate-pulse space-y-6">
        <div className="h-8 w-64 rounded-lg bg-[var(--bg-card)]" />
        <div className="h-4 w-full max-w-2xl rounded bg-[var(--bg-card)]" />
        <div className="h-48 w-full rounded-xl bg-[var(--bg-card)] border border-white/5" />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-28 rounded-xl bg-[var(--bg-card)] border border-white/5" />
          ))}
        </div>
      </div>
    </main>
  )
}
