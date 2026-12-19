import clsx from 'clsx'
import { useState } from 'react'
import { SessionRow } from '../components/SessionRow'
import { SectionTitle } from '../components/ui'
import type { DeviceKind, SessionSummary } from '../live/types'
import { fmtKm, fmtTime, isoWeek, weekStart } from '../lib/format'
import { useHistory } from '../store/history'

type Filter = 'all' | DeviceKind

const FILTERS: { id: Filter; label: string }[] = [
  { id: 'all', label: 'Alle' },
  { id: 'pm5', label: 'Rudern' },
  { id: 'myrun', label: 'Laufen' },
]

function groupByWeek(sessions: SessionSummary[]) {
  const groups = new Map<number, SessionSummary[]>()
  for (const s of sessions) {
    const key = weekStart(new Date(s.started_at)).getTime()
    groups.set(key, [...(groups.get(key) ?? []), s])
  }
  return [...groups.entries()].sort((a, b) => b[0] - a[0])
}

export default function HistoryPage() {
  const sessions = useHistory((s) => s.sessions)
  const [filter, setFilter] = useState<Filter>('all')
  const shown = sessions.filter((s) => filter === 'all' || s.kind === filter)

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-white md:text-4xl">Verlauf</h1>
          <p className="mt-1 text-slate-400">{shown.length} Einheiten</p>
        </div>
        <div className="flex rounded-xl border border-line bg-panel p-1">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              onClick={() => setFilter(f.id)}
              className={clsx(
                'rounded-lg px-3.5 py-1.5 text-sm font-medium transition',
                filter === f.id ? 'bg-white/10 text-white' : 'text-slate-400 hover:text-slate-200',
              )}
            >
              {f.label}
            </button>
          ))}
        </div>
      </header>

      {shown.length === 0 && (
        <div className="rounded-2xl border border-dashed border-line p-10 text-center text-slate-500">
          Noch keine Einheiten gespeichert.
        </div>
      )}

      {groupByWeek(shown).map(([key, list]) => {
        const start = new Date(key)
        const dist = list.reduce((a, s) => a + s.distance_m, 0)
        const time = list.reduce((a, s) => a + s.duration_s, 0)
        const kcal = list.reduce((a, s) => a + (s.calories ?? 0), 0)
        return (
          <section key={key}>
            <SectionTitle
              action={
                <span className="text-xs tabular-nums text-slate-500">
                  {fmtKm(dist, 1)} · {fmtTime(time)} · {Math.round(kcal)} kcal
                </span>
              }
            >
              KW {isoWeek(start)} ·{' '}
              {start.toLocaleDateString('de-DE', { day: 'numeric', month: 'short' })}
            </SectionTitle>
            <div className="space-y-2">
              {list.map((s) => (
                <SessionRow key={s.id} s={s} />
              ))}
            </div>
          </section>
        )
      })}
    </div>
  )
}
