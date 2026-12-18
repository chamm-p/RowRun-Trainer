import clsx from 'clsx'
import { motion } from 'framer-motion'
import { Bluetooth, ChevronRight, Flame, Play } from 'lucide-react'
import { Link } from 'react-router-dom'
import { SessionRow } from '../components/SessionRow'
import { StepBar } from '../components/StepBar'
import { Card, Chip, KindBadge, SectionTitle, StatTile } from '../components/ui'
import { DEFAULT_WORKOUT, WORKOUTS, workoutDuration } from '../data/workouts'
import { useLive, type DeviceLive } from '../live/store'
import type { DeviceKind, SessionSummary } from '../live/types'
import { fmtKm, fmtMinutes, fmtTime, weekStart } from '../lib/format'
import { INTENSITY_STYLE, THEME } from '../lib/theme'
import { useHistory } from '../store/history'

function greeting(): string {
  const h = new Date().getHours()
  if (h < 11) return 'Guten Morgen'
  if (h < 17) return 'Hallo'
  return 'Guten Abend'
}

function weekStats(sessions: SessionSummary[]) {
  const from = weekStart(new Date()).getTime()
  const week = sessions.filter((s) => new Date(s.startedAt).getTime() >= from)
  return {
    count: week.length,
    rowM: week.filter((s) => s.kind === 'pm5').reduce((a, s) => a + s.distance_m, 0),
    runM: week.filter((s) => s.kind === 'myrun').reduce((a, s) => a + s.distance_m, 0),
    time: week.reduce((a, s) => a + s.duration_s, 0),
  }
}

/** Trainingstage in Folge (Ruhetage dazwischen beenden die Serie nicht, solange max. 2 Tage Pause). */
function streak(sessions: SessionSummary[]): number {
  const days = [...new Set(sessions.map((s) => new Date(s.startedAt).toDateString()))].map((d) => new Date(d).getTime())
  days.sort((a, b) => b - a)
  let count = 0
  let ref = new Date(new Date().toDateString()).getTime()
  for (const d of days) {
    if ((ref - d) / 86_400_000 > 3) break
    count++
    ref = d
  }
  return count
}

export default function Home() {
  const sessions = useHistory((s) => s.sessions)
  const devices = useLive((s) => s.devices)
  const last = sessions[0]
  const suggestion = WORKOUTS.find((w) => w.id === (last?.kind === 'pm5' ? 'run-int' : 'row-4x4'))!
  const week = weekStats(sessions)
  const theme = THEME[suggestion.kind]

  return (
    <div className="space-y-7">
      <header>
        <p className="text-sm text-slate-400">
          {new Date().toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long' })}
        </p>
        <h1 className="mt-1 text-3xl font-bold tracking-tight text-white md:text-4xl">{greeting()} 👋</h1>
      </header>

      {/* Vorschlag für heute */}
      <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4 }}>
        <div
          className={clsx(
            'relative overflow-hidden rounded-3xl border bg-gradient-to-br p-5 md:p-7',
            theme.border,
            theme.gradient,
          )}
        >
          <div className="flex items-start justify-between gap-4">
            <div>
              <div className={clsx('text-xs font-semibold uppercase tracking-wider', theme.text)}>
                Vorschlag für heute · {theme.label}
              </div>
              <h2 className="mt-2 text-2xl font-bold text-white md:text-3xl">{suggestion.title}</h2>
              <p className="mt-1 text-slate-300">{suggestion.subtitle}</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <Chip className="bg-white/10 text-slate-200">{fmtMinutes(workoutDuration(suggestion))}</Chip>
                <Chip className={INTENSITY_STYLE[suggestion.intensity]}>{suggestion.intensity}</Chip>
              </div>
            </div>
            <KindBadge kind={suggestion.kind} size="lg" />
          </div>
          <StepBar workout={suggestion} className="mt-6" />
          <Link
            to={`/live/${theme.path}?workout=${suggestion.id}`}
            className={clsx(
              'mt-6 inline-flex items-center gap-2 rounded-xl px-5 py-3 font-semibold transition',
              theme.button,
            )}
          >
            <Play className="h-5 w-5 fill-current" /> Training starten
          </Link>
        </div>
      </motion.div>

      {/* Geräte */}
      <section>
        <SectionTitle>Geräte</SectionTitle>
        <div className="grid gap-3 sm:grid-cols-2">
          {(['pm5', 'myrun'] as const).map((k) => (
            <DeviceCard key={k} kind={k} live={devices[k]} />
          ))}
        </div>
      </section>

      {/* Woche */}
      <section>
        <SectionTitle>Diese Woche</SectionTitle>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatTile label="Einheiten" value={week.count} />
          <StatTile label="Trainingszeit" value={fmtTime(week.time)} />
          <StatTile label="Gerudert" value={fmtKm(week.rowM, 1)} />
          <StatTile
            label="Gelaufen"
            value={fmtKm(week.runM, 1)}
            sub={
              <span className="inline-flex items-center gap-1">
                <Flame className="h-3 w-3 text-orange-400" /> Serie: {streak(sessions)} Trainingstage
              </span>
            }
          />
        </div>
      </section>

      {/* Letzte Einheiten */}
      <section>
        <SectionTitle
          action={
            <Link to="/history" className="inline-flex items-center text-sm text-slate-400 hover:text-white">
              Alle <ChevronRight className="h-4 w-4" />
            </Link>
          }
        >
          Zuletzt
        </SectionTitle>
        <div className="space-y-2">
          {sessions.slice(0, 3).map((s) => (
            <SessionRow key={s.id} s={s} />
          ))}
        </div>
      </section>
    </div>
  )
}

function DeviceCard({ kind, live }: { kind: DeviceKind; live: DeviceLive }) {
  const theme = THEME[kind]
  const active = live.phase === 'running' || live.phase === 'paused'
  return (
    <Card className="flex items-center gap-4">
      <KindBadge kind={kind} size="lg" />
      <div className="min-w-0 flex-1">
        <div className="font-semibold text-white">{theme.device}</div>
        <div className="mt-1 flex items-center gap-2 text-xs text-slate-400">
          <Bluetooth className="h-3.5 w-3.5" />
          {active ? (
            <span className="inline-flex items-center gap-1.5 text-good">
              <span className="h-2 w-2 animate-pulse rounded-full bg-good" /> Training läuft
            </span>
          ) : (
            <span>Bridge {live.status.bridge} offline · Simulation</span>
          )}
        </div>
      </div>
      <Link
        to={`/live/${theme.path}${active ? '' : `?workout=${DEFAULT_WORKOUT[kind]}`}`}
        className="rounded-xl border border-line bg-white/5 px-3 py-2 text-sm font-medium text-slate-200 hover:bg-white/10"
      >
        {active ? 'Ansehen' : 'Frei starten'}
      </Link>
    </Card>
  )
}
