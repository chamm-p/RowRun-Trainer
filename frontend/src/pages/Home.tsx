import clsx from 'clsx'
import { motion } from 'framer-motion'
import { Bluetooth, ChevronRight, Flame } from 'lucide-react'
import { Link } from 'react-router-dom'
import { SessionRow } from '../components/SessionRow'
import { Card, KindBadge, SectionTitle, StatTile } from '../components/ui'
import { FitnessTile } from '../components/FitnessScore'
import { DEFAULT_WORKOUT } from '../data/workouts'
import { useLive, type DeviceLive } from '../live/store'
import type { DeviceKind, SessionSummary } from '../live/types'
import { fmtKm, fmtTime, weekStart } from '../lib/format'
import { THEME } from '../lib/theme'
import { nextSession, usePlan } from '../store/plan'
import { useProfile } from '../store/profile'
import { NextSessionCard } from './Plan'
import { useHistory } from '../store/history'
import { bridgeFor, useDevices } from '../live/devices'

function greeting(): string {
  const h = new Date().getHours()
  if (h < 11) return 'Guten Morgen'
  if (h < 17) return 'Hallo'
  return 'Guten Abend'
}

function weekStats(sessions: SessionSummary[]) {
  const from = weekStart(new Date()).getTime()
  const week = sessions.filter((s) => new Date(s.started_at).getTime() >= from)
  return {
    count: week.length,
    rowM: week.filter((s) => s.kind === 'pm5').reduce((a, s) => a + s.distance_m, 0),
    runM: week.filter((s) => s.kind === 'myrun').reduce((a, s) => a + s.distance_m, 0),
    time: week.reduce((a, s) => a + s.duration_s, 0),
    kcal: week.reduce((a, s) => a + (s.calories ?? 0), 0),
  }
}

/** Trainingstage in Folge (Ruhetage dazwischen beenden die Serie nicht, solange max. 2 Tage Pause). */
function streak(sessions: SessionSummary[]): number {
  const days = [...new Set(sessions.map((s) => new Date(s.started_at).toDateString()))].map((d) => new Date(d).getTime())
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

function PlanTeaser() {
  const { plan, loaded } = usePlan()
  const profile = useProfile((s) => s.profile)
  if (!loaded) return <div className="h-48 animate-pulse rounded-3xl border border-line bg-panel/60" />
  const next = nextSession(plan)
  if (plan && next) return <NextSessionCard ps={next} ahead={next.week > plan.current_week} />

  const tested = profile?.level_row != null || profile?.level_run != null
  const title = plan ? 'Diese Woche ist geschafft!' : tested ? 'Leg deinen Trainingsplan an' : 'Wie fit bist du?'
  const text = plan
    ? 'Alle Einheiten der Woche sind erledigt. Gönn dir Erholung – oder trainiere frei.'
    : tested
      ? 'Ziel wählen, Zieldatum und Trainingstage festlegen – der Plan passt sich jede Woche an.'
      : 'Starte mit dem Einschätzungstest: 5 Minuten in normalem Tempo. Daraus entsteht dein Fitnesslevel und dein Plan.'
  return (
    <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4 }}>
      <div className="relative overflow-hidden rounded-3xl border border-row/30 bg-gradient-to-br from-row/20 via-run/10 to-transparent p-5 md:p-7">
        <div className="text-xs font-semibold uppercase tracking-wider text-row">Trainingsplan</div>
        <h2 className="mt-2 text-2xl font-bold text-white md:text-3xl">{title}</h2>
        <p className="mt-1 max-w-xl text-slate-300">{text}</p>
        <Link to="/plan" className="mt-6 inline-flex items-center gap-2 rounded-xl bg-row px-5 py-3 font-semibold text-ink hover:bg-cyan-300">
          {plan ? 'Zum Plan' : tested ? 'Plan anlegen' : 'Zum Test'} <ChevronRight className="h-5 w-5" />
        </Link>
      </div>
    </motion.div>
  )
}

export default function Home() {
  const sessions = useHistory((s) => s.sessions)
  const devices = useLive((s) => s.devices)
  const week = weekStats(sessions)

  return (
    <div className="space-y-7">
      <header>
        <p className="text-sm text-slate-400">
          {new Date().toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long' })}
        </p>
        <h1 className="mt-1 text-3xl font-bold tracking-tight text-white md:text-4xl">{greeting()} 👋</h1>
      </header>

      <PlanTeaser />

      <FitnessTile />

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
          <StatTile label="Trainingszeit" value={fmtTime(week.time)} sub={`ca. ${Math.round(week.kcal)} kcal`} />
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
          {sessions.length === 0 && (
            <div className="rounded-2xl border border-dashed border-line p-6 text-center text-sm text-slate-500">
              Noch keine Einheiten – deine erste erscheint hier.
            </div>
          )}
        </div>
      </section>
    </div>
  )
}

function DeviceCard({ kind, live }: { kind: DeviceKind; live: DeviceLive }) {
  const theme = THEME[kind]
  const active = live.phase === 'running' || live.phase === 'paused'
  const bridge = useDevices((s) => bridgeFor(kind, s.bridges))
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
          ) : bridge ? (
            <span className={clsx(bridge.state === 'connected' && 'text-good')}>
              {bridge.state === 'connected'
                ? `${bridge.device?.name || 'Gerät'} verbunden`
                : bridge.state === 'paused'
                  ? `Bridge ${bridge.bridge} pausiert`
                  : bridge.state === 'standby'
                    ? `${bridge.kind === 'pm5' ? 'PM5' : 'Laufband'} ruht`
                  : `Bridge ${bridge.bridge} sucht das Gerät`}
              {bridge.simulated ? ' · Simulation' : ''}
            </span>
          ) : (
            <span>Keine Bridge online · Simulation</span>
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
