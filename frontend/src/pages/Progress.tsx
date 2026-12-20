import { motion } from 'framer-motion'
import { Trophy } from 'lucide-react'
import { Card, KindIcon, SectionTitle, StatTile } from '../components/ui'
import { FitnessPanel } from '../components/FitnessScore'
import type { SessionSummary } from '../live/types'
import { fmtKm, fmtPace500, fmtSpeed, isoWeek, weekStart } from '../lib/format'
import { useHistory } from '../store/history'

const WEEKS = 8

function weeklyVolume(sessions: SessionSummary[]) {
  const thisWeek = weekStart(new Date())
  return Array.from({ length: WEEKS }, (_, i) => {
    const start = new Date(thisWeek)
    start.setDate(start.getDate() - (WEEKS - 1 - i) * 7)
    const end = new Date(start)
    end.setDate(end.getDate() + 7)
    const inWeek = sessions.filter((s) => {
      const t = new Date(s.started_at).getTime()
      return t >= start.getTime() && t < end.getTime()
    })
    return {
      label: `KW ${isoWeek(start)}`,
      row: inWeek.filter((s) => s.kind === 'pm5').reduce((a, s) => a + s.distance_m, 0) / 1000,
      run: inWeek.filter((s) => s.kind === 'myrun').reduce((a, s) => a + s.distance_m, 0) / 1000,
    }
  })
}

/** Durchschnittswert je Woche, um den Trend zu zeigen. */
function weeklyAverage(sessions: SessionSummary[], pick: (s: SessionSummary) => number | null | undefined) {
  const thisWeek = weekStart(new Date())
  return Array.from({ length: WEEKS }, (_, i) => {
    const start = new Date(thisWeek)
    start.setDate(start.getDate() - (WEEKS - 1 - i) * 7)
    const vals = sessions
      .filter((s) => weekStart(new Date(s.started_at)).getTime() === start.getTime())
      .map(pick)
      .filter((v): v is number => v != null)
    return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null
  })
}

export default function Progress() {
  const sessions = useHistory((s) => s.sessions)
  const weeks = weeklyVolume(sessions)
  const max = Math.max(1, ...weeks.map((w) => w.row + w.run))

  const rows = sessions.filter((s) => s.kind === 'pm5')
  const runs = sessions.filter((s) => s.kind === 'myrun')
  const bestPace = Math.min(...rows.map((s) => s.avg_pace_s_per_500m ?? Infinity))
  const bestSpeed = Math.max(...runs.map((s) => s.avg_speed_kmh ?? 0))
  const longestRow = Math.max(0, ...rows.map((s) => s.distance_m))
  const longestRun = Math.max(0, ...runs.map((s) => s.distance_m))

  const paceTrend = weeklyAverage(rows, (s) => s.avg_pace_s_per_500m)
  const speedTrend = weeklyAverage(runs, (s) => s.avg_speed_kmh)

  return (
    <div className="space-y-8">
      <header>
        <h1 className="text-3xl font-bold tracking-tight text-white md:text-4xl">Fortschritt</h1>
        <p className="mt-1 text-slate-400">Die letzten {WEEKS} Wochen</p>
      </header>

      <FitnessPanel />

      <section>
        <SectionTitle
          action={
            <div className="flex gap-3 text-xs text-slate-400">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm bg-row" /> Rudern
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm bg-run" /> Laufen
              </span>
            </div>
          }
        >
          Wochenumfang (km)
        </SectionTitle>
        <Card>
          <div className="flex h-56 items-end gap-2 md:gap-4">
            {weeks.map((w, i) => (
              <div key={w.label} className="flex h-full flex-1 flex-col items-center justify-end gap-2">
                <div className="text-[11px] tabular-nums text-slate-400">{(w.row + w.run).toLocaleString('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}</div>
                <div className="flex w-full max-w-12 flex-col-reverse overflow-hidden rounded-md">
                  <motion.div
                    className="bg-row"
                    initial={{ height: 0 }}
                    animate={{ height: `${(w.row / max) * 160}px` }}
                    transition={{ delay: i * 0.04, duration: 0.5 }}
                  />
                  <motion.div
                    className="bg-run"
                    initial={{ height: 0 }}
                    animate={{ height: `${(w.run / max) * 160}px` }}
                    transition={{ delay: i * 0.04 + 0.1, duration: 0.5 }}
                  />
                </div>
                <div className="text-[11px] text-slate-500">{w.label}</div>
              </div>
            ))}
          </div>
        </Card>
      </section>

      <section>
        <SectionTitle>
          <span className="inline-flex items-center gap-2">
            <Trophy className="h-4 w-4 text-amber-400" /> Bestwerte
          </span>
        </SectionTitle>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatTile label="Beste Ø-Pace Rudern" value={`${fmtPace500(bestPace)}`} sub="pro 500 m" />
          <StatTile label="Längste Ruder-Einheit" value={fmtKm(longestRow, 1)} />
          <StatTile label="Schnellster Lauf (Ø)" value={`${fmtSpeed(bestSpeed)} km/h`} />
          <StatTile label="Längster Lauf" value={fmtKm(longestRun, 1)} />
        </div>
      </section>

      <section className="grid gap-4 lg:grid-cols-2">
        <TrendCard
          kind="pm5"
          title="Ø-Pace Rudern"
          values={paceTrend}
          format={(v) => fmtPace500(v)}
          lowerIsBetter
        />
        <TrendCard kind="myrun" title="Ø-Tempo Laufen" values={speedTrend} format={(v) => `${fmtSpeed(v)} km/h`} />
      </section>
    </div>
  )
}

function TrendCard({
  kind,
  title,
  values,
  format,
  lowerIsBetter = false,
}: {
  kind: 'pm5' | 'myrun'
  title: string
  values: (number | null)[]
  format: (v: number) => string
  lowerIsBetter?: boolean
}) {
  const pts = values.map((v, i) => ({ v, i })).filter((p): p is { v: number; i: number } => p.v != null)
  if (pts.length < 2) return null
  const lo = Math.min(...pts.map((p) => p.v))
  const hi = Math.max(...pts.map((p) => p.v))
  const y = (v: number) => {
    const rel = hi === lo ? 0.5 : (v - lo) / (hi - lo)
    return 90 - (lowerIsBetter ? 1 - rel : rel) * 80
  }
  const x = (i: number) => 5 + (i / (values.length - 1)) * 290
  const path = pts.map((p, k) => `${k ? 'L' : 'M'}${x(p.i)},${y(p.v)}`).join(' ')
  const first = pts[0].v
  const lastV = pts[pts.length - 1].v
  const better = lowerIsBetter ? lastV < first : lastV > first
  const color = kind === 'pm5' ? '#22d3ee' : '#fb923c'

  return (
    <Card>
      <div className="flex items-start justify-between">
        <div className="flex items-center gap-2 text-sm font-medium text-slate-300">
          <KindIcon kind={kind} className="h-4 w-4" /> {title}
        </div>
        <div className={better ? 'text-sm font-semibold text-good' : 'text-sm font-semibold text-bad'}>
          {format(first)} → {format(lastV)}
        </div>
      </div>
      <svg viewBox="0 0 300 100" className="mt-3 h-32 w-full" preserveAspectRatio="none">
        <path d={path} fill="none" stroke={color} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
      </svg>
    </Card>
  )
}
