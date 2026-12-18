import clsx from 'clsx'
import { motion } from 'framer-motion'
import { FastForward, Flame, Heart, Pause, Play, RotateCcw, Square, Trophy, X } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { GhostRace } from '../components/GhostRace'
import { LineChart } from '../components/LineChart'
import { StepBar } from '../components/StepBar'
import { Card, KindBadge, StatTile } from '../components/ui'
import {
  DEFAULT_WORKOUT,
  plannedDistance,
  stepAt,
  workoutById,
  workoutDuration,
  type Step,
  type Workout,
} from '../data/workouts'
import { useLive, type DeviceLive } from '../live/store'
import type { DeviceKind } from '../live/types'
import { fmtKm, fmtMeters, fmtMinutes, fmtPace500, fmtPaceKm, fmtSpeed, fmtTime } from '../lib/format'
import { THEME, kindFromPath } from '../lib/theme'
import { hrZone } from '../lib/zones'

export default function Live() {
  const { kind: path } = useParams()
  const kind = kindFromPath(path)
  if (!kind) return <Navigate to="/" replace />
  return <LiveFor kind={kind} />
}

function targetLabel(kind: DeviceKind, s: Step): string {
  return kind === 'pm5' ? `${fmtPace500(s.pace_s_per_500m)} /500 m · ${s.spm} SPM` : `${fmtSpeed(s.speed_kmh)} km/h`
}

function LiveFor({ kind }: { kind: DeviceKind }) {
  const dev = useLive((s) => s.devices[kind])
  const [params] = useSearchParams()
  const requested = workoutById(params.get('workout'))
  const workout =
    (dev.phase === 'idle' ? (requested?.kind === kind ? requested : undefined) : workoutById(dev.workoutId)) ??
    workoutById(DEFAULT_WORKOUT[kind])!

  return (
    <div className="min-h-dvh px-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-[max(1rem,env(safe-area-inset-top))] md:px-8">
      <div className="mx-auto max-w-7xl">
        <TopBar kind={kind} workout={workout} dev={dev} />
        {dev.phase === 'idle' && <PreStart kind={kind} workout={workout} dev={dev} />}
        {(dev.phase === 'running' || dev.phase === 'paused') && <Running kind={kind} workout={workout} dev={dev} />}
        {dev.phase === 'finished' && <Finished kind={kind} workout={workout} dev={dev} />}
      </div>
    </div>
  )
}

// ───────────────────────────── Kopfzeile ─────────────────────────────

const SPEEDS = [1, 5, 20]

function TopBar({ kind, workout, dev }: { kind: DeviceKind; workout: Workout; dev: DeviceLive }) {
  const simSpeed = useLive((s) => s.simSpeed)
  const setSimSpeed = useLive((s) => s.setSimSpeed)
  const theme = THEME[kind]
  return (
    <div className="flex items-center gap-3">
      <Link
        to="/"
        aria-label="Schließen"
        className="flex h-10 w-10 items-center justify-center rounded-xl border border-line bg-panel/80 text-slate-300 hover:text-white"
      >
        <X className="h-5 w-5" />
      </Link>
      <div className="min-w-0 flex-1">
        <div className={clsx('text-xs font-semibold uppercase tracking-wider', theme.text)}>{theme.label}</div>
        <div className="truncate font-semibold text-white">{workout.title}</div>
      </div>
      {dev.phase === 'paused' && (
        <span className="rounded-full bg-amber-400/15 px-3 py-1 text-xs font-semibold text-amber-300">Pausiert</span>
      )}
      {dev.status.simulated && (
        <button
          onClick={() => setSimSpeed(SPEEDS[(SPEEDS.indexOf(simSpeed) + 1) % SPEEDS.length])}
          className="inline-flex items-center gap-1.5 rounded-full border border-amber-400/30 bg-amber-400/10 px-3 py-1.5 text-xs font-semibold text-amber-200"
          title="Simulation – tippen für Zeitraffer"
        >
          <FastForward className="h-3.5 w-3.5" />
          Simulation {simSpeed}×
        </button>
      )}
    </div>
  )
}

// ───────────────────────────── Vor dem Start ─────────────────────────────

function PreStart({ kind, workout, dev }: { kind: DeviceKind; workout: Workout; dev: DeviceLive }) {
  const start = useLive((s) => s.start)
  const theme = THEME[kind]
  return (
    <motion.div
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      className="mx-auto mt-8 max-w-2xl md:mt-14"
    >
      <div className="flex flex-col items-center text-center">
        <KindBadge kind={kind} size="lg" />
        <h1 className="mt-4 text-3xl font-bold tracking-tight text-white md:text-5xl">{workout.title}</h1>
        <p className="mt-2 text-slate-400">
          {workout.subtitle} · {fmtMinutes(workoutDuration(workout))}
        </p>
      </div>

      <Card className="mt-8">
        <StepBar workout={workout} />
        <div className="mt-4 grid gap-x-6 gap-y-1.5 text-sm sm:grid-cols-2">
          {workout.steps.map((s, i) => (
            <div key={i} className="flex justify-between gap-3 border-b border-line/60 py-1.5">
              <span className="text-slate-300">{s.label}</span>
              <span className="tabular-nums text-slate-400">
                {fmtTime(s.duration_s)} · {targetLabel(kind, s)}
              </span>
            </div>
          ))}
        </div>
      </Card>

      <div className="mt-4 rounded-xl border border-amber-400/20 bg-amber-400/5 p-3 text-sm text-amber-200/90">
        Bridge <b>{dev.status.bridge}</b> ist noch nicht verbunden – das Training wird simuliert.
      </div>

      <button
        onClick={() => start(kind, workout.id)}
        className={clsx(
          'mt-6 flex w-full items-center justify-center gap-3 rounded-2xl py-5 text-xl font-bold shadow-lg transition active:scale-[0.99]',
          theme.button,
        )}
        style={{ boxShadow: `0 10px 40px -10px ${theme.hex}` }}
      >
        <Play className="h-6 w-6 fill-current" /> Los geht’s
      </button>
      <div className="mt-4 text-center">
        <Link to="/train" className="text-sm text-slate-400 hover:text-white">
          Andere Einheit wählen
        </Link>
      </div>
    </motion.div>
  )
}

// ───────────────────────────── Während des Trainings ─────────────────────────────

function Metric({
  label,
  value,
  unit,
  sub,
  tone,
  color,
  big = false,
  icon,
}: {
  label: string
  value: ReactNode
  unit?: string
  sub?: ReactNode
  tone?: 'good' | 'bad'
  color?: string
  big?: boolean
  icon?: ReactNode
}) {
  return (
    <div className={clsx('rounded-2xl border border-line bg-panel/80', big ? 'col-span-2 p-5 md:col-span-3' : 'p-4')}>
      <div className="flex items-center justify-between text-xs font-medium text-slate-400">
        <span>{label}</span>
        {icon}
      </div>
      <div
        className={clsx(
          'mt-1.5 font-semibold leading-none tracking-tight tabular-nums',
          big ? 'text-6xl md:text-8xl' : 'text-3xl md:text-4xl',
          tone === 'good' ? 'text-good' : tone === 'bad' ? 'text-bad' : 'text-white',
        )}
        style={color ? { color } : undefined}
      >
        {value}
        {unit && <span className="ml-1.5 text-base font-medium text-slate-500">{unit}</span>}
      </div>
      {sub && <div className="mt-2 text-xs text-slate-400">{sub}</div>}
    </div>
  )
}

function useWakeLock(active: boolean) {
  useEffect(() => {
    if (!active || !('wakeLock' in navigator)) return
    let lock: WakeLockSentinel | null = null
    navigator.wakeLock
      .request('screen')
      .then((l) => (lock = l))
      .catch(() => {}) // ohne HTTPS nicht verfügbar – dann „Automatische Sperre: Nie“ am iPad
    return () => {
      lock?.release().catch(() => {})
    }
  }, [active])
}

function Running({ kind, workout, dev }: { kind: DeviceKind; workout: Workout; dev: DeviceLive }) {
  const pause = useLive((s) => s.pause)
  const resume = useLive((s) => s.resume)
  const stop = useLive((s) => s.stop)
  const [confirmStop, setConfirmStop] = useState(false)
  useWakeLock(dev.phase === 'running')

  useEffect(() => {
    if (!confirmStop) return
    const t = setTimeout(() => setConfirmStop(false), 3000)
    return () => clearTimeout(t)
  }, [confirmStop])

  const theme = THEME[kind]
  const cur = dev.current
  const t = cur?.t ?? 0
  const total = workoutDuration(workout)
  const pos = stepAt(workout, t)
  const gap = cur ? cur.distance_m - plannedDistance(workout, t) : 0
  const zone = hrZone(cur?.hr)
  const recent = dev.samples.slice(-240)
  const soon = pos.next && pos.remaining <= 5

  const hrMetric = (
    <Metric
      label="Puls"
      value={cur?.hr ?? '–'}
      unit="bpm"
      color={zone?.color}
      sub={zone ? `Zone ${zone.zone} · ${zone.label}` : 'kein Pulssensor'}
      icon={<Heart className="h-4 w-4 animate-pulse text-rose-400" />}
    />
  )

  const metrics =
    kind === 'pm5' ? (
      <>
        <Metric
          big
          label="Pace /500 m"
          value={fmtPace500(cur?.pace_s_per_500m)}
          tone={
            cur?.pace_s_per_500m == null
              ? undefined
              : cur.pace_s_per_500m <= (pos.step.pace_s_per_500m ?? 999) + 1
                ? 'good'
                : 'bad'
          }
          sub={`Ziel ${fmtPace500(pos.step.pace_s_per_500m)}`}
        />
        <Metric label="Watt" value={cur?.watts ?? '–'} unit="W" />
        <Metric label="Schlagzahl" value={cur?.spm ?? '–'} unit="SPM" sub={`Ziel ${pos.step.spm ?? '–'}`} />
        <Metric label="Distanz" value={fmtMeters(cur?.distance_m ?? 0)} />
        <Metric label="Zeit" value={fmtTime(t)} sub={`noch ${fmtTime(total - t)}`} />
        {hrMetric}
        <Metric
          label="Kalorien"
          value={Math.round(cur?.calories ?? 0)}
          unit="kcal"
          icon={<Flame className="h-4 w-4 text-orange-400" />}
        />
      </>
    ) : (
      <>
        <Metric
          big
          label="Tempo"
          value={fmtSpeed(cur?.speed_kmh)}
          unit="km/h"
          tone={
            cur?.speed_kmh == null ? undefined : cur.speed_kmh >= (pos.step.speed_kmh ?? 0) - 0.05 ? 'good' : 'bad'
          }
          sub={`Ziel ${fmtSpeed(pos.step.speed_kmh)} km/h`}
        />
        <Metric label="Pace" value={fmtPaceKm(cur?.pace_s_per_km)} unit="/km" />
        <Metric label="Ø Tempo" value={fmtSpeed(t > 0 ? ((cur?.distance_m ?? 0) / t) * 3.6 : undefined)} unit="km/h" />
        <Metric label="Distanz" value={fmtKm(cur?.distance_m ?? 0)} />
        <Metric label="Zeit" value={fmtTime(t)} sub={`noch ${fmtTime(total - t)}`} />
        {hrMetric}
        <Metric
          label="Kalorien"
          value={Math.round(cur?.calories ?? 0)}
          unit="kcal"
          icon={<Flame className="h-4 w-4 text-orange-400" />}
        />
      </>
    )

  return (
    <div className="mt-5 pb-24 md:pb-0">
      <div className="grid gap-4 lg:grid-cols-5">
        <div className="space-y-4 lg:col-span-3">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3">{metrics}</div>

          {/* iPhone/iPad hochkant: Rennen direkt unter den Werten */}
          <div className="lg:hidden">
            <GhostRace kind={kind} gap={gap} />
          </div>

          <Card className={clsx(soon && 'border-white/40')}>
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0">
                <div className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                  Abschnitt {pos.index + 1}/{workout.steps.length}
                </div>
                <div className="mt-1 text-xl font-semibold text-white md:text-2xl">{pos.step.label}</div>
                <div className="text-sm text-slate-400">Ziel: {targetLabel(kind, pos.step)}</div>
              </div>
              <div className="text-right">
                <div className="text-4xl font-semibold tabular-nums text-white md:text-5xl">{fmtTime(pos.remaining)}</div>
                <div className="text-xs text-slate-500">verbleibend</div>
              </div>
            </div>
            <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-white/10">
              <div
                className={clsx('h-full rounded-full transition-[width] duration-500', theme.bg)}
                style={{ width: `${(pos.elapsed / pos.step.duration_s) * 100}%` }}
              />
            </div>
            {pos.next && (
              <div className={clsx('mt-3 text-sm', soon ? 'animate-pulse font-semibold text-white' : 'text-slate-400')}>
                {soon ? 'Gleich: ' : 'Danach: '}
                {pos.next.label} · {targetLabel(kind, pos.next)}
              </div>
            )}
            <StepBar workout={workout} progress={t / total} className="mt-4 h-8" />
          </Card>
        </div>

        <div className="space-y-4 lg:col-span-2">
          <div className="hidden lg:block">
            <GhostRace kind={kind} gap={gap} />
          </div>

          <Card>
            <div className="mb-2 flex items-center justify-between text-xs text-slate-400">
              <span className="font-semibold uppercase tracking-wider">Letzte 2 Minuten</span>
              <span className="flex gap-3">
                <span className="inline-flex items-center gap-1.5">
                  <span className={clsx('h-2 w-2 rounded-full', theme.bg)} />
                  {kind === 'pm5' ? 'Pace' : 'Tempo'}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-rose-400" /> Puls
                </span>
              </span>
            </div>
            <LineChart
              series={[
                kind === 'pm5'
                  ? {
                      values: recent.map((s) => s.pace_s_per_500m),
                      color: theme.hex,
                      invert: true,
                      target: pos.step.pace_s_per_500m,
                      fill: true,
                    }
                  : {
                      values: recent.map((s) => s.speed_kmh),
                      color: theme.hex,
                      target: pos.step.speed_kmh,
                      fill: true,
                    },
                { values: recent.map((s) => s.hr), color: '#fb7185' },
              ]}
            />
          </Card>

          <SplitsCard kind={kind} dev={dev} />
        </div>
      </div>

      {/* Steuerung: auf dem iPhone unten fixiert */}
      <div className="fixed inset-x-0 bottom-0 z-10 border-t border-line bg-ink/90 px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 backdrop-blur-xl md:static md:mt-5 md:border-0 md:bg-transparent md:p-0">
        <div className="mx-auto flex max-w-7xl gap-3">
          {dev.phase === 'running' ? (
            <button
              onClick={() => pause(kind)}
              className="flex flex-1 items-center justify-center gap-2 rounded-xl border border-line bg-panel-2 py-3.5 font-semibold text-white"
            >
              <Pause className="h-5 w-5" /> Pause
            </button>
          ) : (
            <button
              onClick={() => resume(kind)}
              className={clsx('flex flex-1 items-center justify-center gap-2 rounded-xl py-3.5 font-semibold', theme.button)}
            >
              <Play className="h-5 w-5 fill-current" /> Weiter
            </button>
          )}
          <button
            onClick={() => (confirmStop ? stop(kind) : setConfirmStop(true))}
            className={clsx(
              'flex flex-1 items-center justify-center gap-2 rounded-xl border py-3.5 font-semibold transition',
              confirmStop ? 'border-rose-400 bg-rose-500 text-white' : 'border-line bg-panel-2 text-rose-300',
            )}
          >
            <Square className="h-4 w-4 fill-current" /> {confirmStop ? 'Wirklich beenden?' : 'Beenden'}
          </button>
        </div>
      </div>
    </div>
  )
}

function SplitsCard({ kind, dev }: { kind: DeviceKind; dev: DeviceLive }) {
  const splits = [...dev.splits].reverse().slice(0, 6)
  return (
    <Card>
      <div className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
        Splits ({kind === 'pm5' ? '500 m' : '1 km'})
      </div>
      {splits.length === 0 ? (
        <div className="py-3 text-sm text-slate-500">Der erste Split kommt nach {kind === 'pm5' ? '500 m' : '1 km'}.</div>
      ) : (
        <table className="w-full text-sm tabular-nums">
          <thead className="text-left text-xs text-slate-500">
            <tr>
              <th className="py-1 font-medium">#</th>
              <th className="py-1 font-medium">Zeit</th>
              <th className="py-1 font-medium">{kind === 'pm5' ? '/500 m' : '/km'}</th>
              {kind === 'pm5' && <th className="py-1 font-medium">Watt</th>}
              <th className="py-1 text-right font-medium">Puls</th>
            </tr>
          </thead>
          <tbody>
            {splits.map((s) => (
              <motion.tr key={s.index} initial={{ opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0 }} className="border-t border-line/60">
                <td className="py-1.5 text-slate-500">{s.index}</td>
                <td className="py-1.5 text-white">{fmtTime(s.time_s)}</td>
                <td className="py-1.5 text-white">
                  {kind === 'pm5' ? fmtPace500(s.pace_s_per_500m) : fmtPaceKm(s.pace_s_per_km)}
                </td>
                {kind === 'pm5' && <td className="py-1.5 text-slate-300">{s.watts}</td>}
                <td className="py-1.5 text-right text-slate-300">{s.avg_hr ?? '–'}</td>
              </motion.tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
  )
}

// ───────────────────────────── Nach dem Training ─────────────────────────────

function Confetti() {
  const colors = ['#22d3ee', '#fb923c', '#4ade80', '#facc15', '#f472b6', '#a78bfa']
  const [pieces] = useState(() =>
    Array.from({ length: 40 }, (_, i) => ({
      id: i,
      x: (Math.random() - 0.5) * 700,
      y: -150 - Math.random() * 300,
      r: Math.random() * 540,
      c: colors[i % colors.length],
      d: 0.9 + Math.random() * 0.8,
    })),
  )
  return (
    <div className="pointer-events-none absolute left-1/2 top-24">
      {pieces.map((p) => (
        <motion.div
          key={p.id}
          className="absolute h-2.5 w-1.5 rounded-sm"
          style={{ background: p.c }}
          initial={{ x: 0, y: 0, opacity: 1, rotate: 0 }}
          animate={{ x: p.x, y: [0, p.y, p.y + 500], opacity: [1, 1, 0], rotate: p.r }}
          transition={{ duration: p.d * 2.2, ease: 'easeOut' }}
        />
      ))}
    </div>
  )
}

function Finished({ kind, workout, dev }: { kind: DeviceKind; workout: Workout; dev: DeviceLive }) {
  const start = useLive((s) => s.start)
  const reset = useLive((s) => s.reset)
  const navigate = useNavigate()
  const s = dev.summary
  const theme = THEME[kind]

  const done = () => {
    reset(kind)
    navigate('/')
  }

  if (!s) {
    return (
      <div className="mx-auto mt-16 max-w-md text-center">
        <h1 className="text-2xl font-bold text-white">Training beendet</h1>
        <p className="mt-2 text-slate-400">Die Einheit war zu kurz und wurde nicht gespeichert.</p>
        <button onClick={done} className="mt-6 rounded-xl border border-line bg-panel-2 px-5 py-3 font-semibold text-white">
          Zur Startseite
        </button>
      </div>
    )
  }

  const gap = s.ghost_gap_m ?? 0
  const won = gap >= 0

  return (
    <div className="relative mx-auto mt-8 max-w-3xl md:mt-12">
      {won && <Confetti />}
      <motion.div
        initial={{ scale: 0.9, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={{ type: 'spring', stiffness: 120, damping: 14 }}
        className="flex flex-col items-center text-center"
      >
        <div
          className={clsx('flex h-20 w-20 items-center justify-center rounded-3xl', won ? 'bg-amber-400/15' : theme.soft)}
        >
          <Trophy className={clsx('h-10 w-10', won ? 'text-amber-300' : theme.text)} />
        </div>
        <h1 className="mt-5 text-4xl font-bold tracking-tight text-white md:text-5xl">
          {won ? 'Plan geschlagen!' : 'Geschafft!'}
        </h1>
        <p className="mt-2 text-lg text-slate-300">
          {won ? `Du warst am Ende ${gap} m vor dem Plan.` : `Der Plan war ${Math.abs(gap)} m vorne – nächstes Mal!`}
        </p>
      </motion.div>

      <div className="mt-8 grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatTile label="Zeit" value={fmtTime(s.duration_s)} />
        <StatTile label="Distanz" value={kind === 'pm5' ? fmtMeters(s.distance_m) : fmtKm(s.distance_m)} />
        {kind === 'pm5' ? (
          <>
            <StatTile label="Ø Pace" value={fmtPace500(s.avg_pace_s_per_500m)} sub="pro 500 m" />
            <StatTile label="Ø Leistung" value={`${s.avg_watts} W`} />
          </>
        ) : (
          <>
            <StatTile label="Ø Tempo" value={`${fmtSpeed(s.avg_speed_kmh)} km/h`} />
            <StatTile label="Ø Pace" value={fmtPaceKm(s.avg_speed_kmh ? 3600 / s.avg_speed_kmh : undefined)} sub="pro km" />
          </>
        )}
        <StatTile label="Ø Puls" value={s.avg_hr ?? '–'} sub={s.max_hr ? `max. ${s.max_hr}` : undefined} />
        <StatTile label="Kalorien" value={`${s.calories} kcal`} />
        <StatTile label="Splits" value={dev.splits.length} />
        <StatTile label="Abstand zum Plan" value={`${gap >= 0 ? '+' : '−'}${Math.abs(gap)} m`} />
      </div>

      <div className="mt-8 flex flex-col gap-3 sm:flex-row">
        <button onClick={done} className={clsx('flex-1 rounded-xl py-3.5 font-semibold', theme.button)}>
          Fertig
        </button>
        <button
          onClick={() => start(kind, workout.id)}
          className="flex flex-1 items-center justify-center gap-2 rounded-xl border border-line bg-panel-2 py-3.5 font-semibold text-white"
        >
          <RotateCcw className="h-4 w-4" /> Nochmal
        </button>
        <Link
          to="/history"
          onClick={() => reset(kind)}
          className="flex flex-1 items-center justify-center rounded-xl border border-line bg-panel-2 py-3.5 font-semibold text-white"
        >
          Zum Verlauf
        </Link>
      </div>
    </div>
  )
}
