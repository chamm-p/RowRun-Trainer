import clsx from 'clsx'
import { AnimatePresence, motion } from 'framer-motion'
import {
  ArrowRight,
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  FastForward,
  Flame,
  Gauge,
  Heart,
  Loader2,
  Pause,
  Play,
  Radio,
  RotateCcw,
  Settings2,
  Square,
  Trophy,
  X,
} from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { api } from '../auth/api'
import { GhostRace } from '../components/GhostRace'
import { LineChart } from '../components/LineChart'
import { StepBar } from '../components/StepBar'
import { Card, KindBadge, StatTile } from '../components/ui'
import {
  ASSESSMENTS,
  ASSESS_WARMUP_S,
  DEFAULT_WORKOUT,
  damperFor,
  pctAt,
  plannedDistanceAdj,
  scaleStep,
  stepAt,
  workoutById,
  workoutDuration,
  workoutFromPart,
  type Step,
  type Workout,
} from '../data/workouts'
import { ADJUST_RANGE, ADJUST_STEP, useLive, type DeviceLive } from '../live/store'
import { bridgeAction, bridgeFor, useDevices, wakeBridge, type BridgeView } from '../live/devices'
import { unlockAudio } from '../live/sound'
import { ModeSwitch, PendingBanner, TreadmillControl } from '../components/TreadmillControl'
import { usePrefs } from '../store/prefs'
import type { DeviceKind } from '../live/types'
import { fmtKm, fmtMeters, fmtMinutes, fmtPace500, fmtPaceKm, fmtSpeed, fmtTime } from '../lib/format'
import { THEME, kindFromPath } from '../lib/theme'
import { hrZone } from '../lib/zones'
import { useHistory } from '../store/history'
import type { PlanSession } from '../store/plan'
import { fmtLevel, useProfile } from '../store/profile'
import { streamUrl, useVideoChoice, useVideos } from '../store/videos'
import { VideoPicker } from '../components/VideoPicker'
import { VideoPlayer } from '../components/VideoPlayer'

export default function Live() {
  const { kind: path } = useParams()
  const kind = kindFromPath(path)
  if (!kind) return <Navigate to="/" replace />
  return <LiveFor kind={kind} />
}

function targetLabel(kind: DeviceKind, s: Step): string {
  if (s.free) return 'dein normales Tempo'
  if (kind === 'pm5') return `${fmtPace500(s.pace_s_per_500m)} /500 m · ${s.spm} SPM`
  return `${fmtSpeed(s.speed_kmh)} km/h${s.incline_pct != null ? ` · ${fmtSpeed(s.incline_pct)} %` : ''}`
}

/** Welche Einheit soll gestartet werden? Plan-Einheit (ps + part), Test (assess) oder feste Einheit (workout). */
function useRequestedWorkout(kind: DeviceKind): { workout?: Workout; loading: boolean; error?: string } {
  const [params] = useSearchParams()
  const psId = params.get('ps')
  const part = Number(params.get('part') ?? 0)
  const key = `${psId}:${part}`
  const [state, setState] = useState<{ key?: string; workout?: Workout; error?: string }>({})

  useEffect(() => {
    if (!psId) return
    let alive = true
    api<PlanSession>(`/api/plan-sessions/${psId}`)
      .then((ps) => alive && setState({ key, workout: workoutFromPart(ps, part) }))
      .catch((e: Error) => alive && setState({ key, error: e.message }))
    return () => {
      alive = false
    }
  }, [psId, part, key])

  if (psId) {
    if (state.key !== key) return { loading: true }
    if (state.workout && state.workout.kind !== kind) return { loading: false, error: 'Dieser Teil gehört zum anderen Gerät.' }
    return { workout: state.workout, error: state.error, loading: false }
  }
  if (params.get('assess')) return { workout: ASSESSMENTS[kind], loading: false }
  const w = workoutById(params.get('workout'))
  return { workout: w?.kind === kind ? w : undefined, loading: false }
}

function LiveFor({ kind }: { kind: DeviceKind }) {
  const dev = useLive((s) => s.devices[kind])
  const requested = useRequestedWorkout(kind)
  const workout =
    (dev.phase === 'idle' ? requested.workout : dev.workout) ?? workoutById(DEFAULT_WORKOUT[kind])!
  // Laufband: Solange diese Seite offen ist, soll die Bridge verbunden bleiben. Sonst trennt sie
  // nach 1 min Leerlauf, damit die MyRun in den Standby gehen kann.
  const keepAwake = kind === 'myrun' && dev.phase !== 'finished'
  useEffect(() => {
    if (!keepAwake) return
    wakeBridge(kind)
    const t = setInterval(() => wakeBridge(kind), 30_000)
    return () => clearInterval(t)
  }, [keepAwake, kind])

  return (
    <div className="min-h-dvh px-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-[max(1rem,env(safe-area-inset-top))] md:px-8">
      <div className="mx-auto max-w-7xl">
        <TopBar kind={kind} workout={workout} dev={dev} />
        {dev.phase === 'idle' &&
          (requested.loading ? (
            <div className="flex justify-center py-24">
              <Loader2 className="h-7 w-7 animate-spin text-slate-500" />
            </div>
          ) : requested.error ? (
            <div className="mx-auto mt-16 max-w-md text-center text-slate-300">{requested.error}</div>
          ) : (
            <PreStart kind={kind} workout={workout} />
          ))}
        {(dev.phase === 'countdown' || dev.phase === 'running' || dev.phase === 'paused') && (
          <Running kind={kind} workout={workout} dev={dev} />
        )}
        <AnimatePresence>{dev.phase === 'countdown' && <Countdown kind={kind} dev={dev} />}</AnimatePresence>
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
        to={workout.planSessionId ? '/plan' : '/'}
        aria-label="Schließen"
        className="flex h-10 w-10 items-center justify-center rounded-xl border border-line bg-panel/80 text-slate-300 hover:text-white"
      >
        <X className="h-5 w-5" />
      </Link>
      <div className="min-w-0 flex-1">
        <div className={clsx('text-xs font-semibold uppercase tracking-wider', theme.text)}>
          {theme.label}
          {workout.partsTotal && workout.partsTotal > 1 ? ` · Teil ${(workout.part ?? 0) + 1}/${workout.partsTotal}` : ''}
        </div>
        <div className="truncate font-semibold text-white">{workout.title}</div>
      </div>
      {dev.phase === 'paused' && (
        <span className="rounded-full bg-amber-400/15 px-3 py-1 text-xs font-semibold text-amber-300">Pausiert</span>
      )}
      {!dev.status.simulated && (dev.phase === 'running' || dev.phase === 'paused') && (
        <span
          className={clsx(
            'inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold',
            dev.current?.stale ? 'bg-rose-500/15 text-rose-200' : 'bg-emerald-400/10 text-emerald-300',
          )}
          title={`Bridge ${dev.status.bridge}`}
        >
          <Radio className="h-3.5 w-3.5" />
          {dev.current?.stale ? 'Keine Daten vom Gerät' : 'Live'}
        </span>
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

function DamperHint({ workout }: { workout: Workout }) {
  const d = damperFor(workout)
  return (
    <div className="mt-4 flex items-center gap-4 rounded-2xl border border-row/30 bg-row/5 p-4">
      <div className="flex h-14 w-14 shrink-0 flex-col items-center justify-center rounded-xl bg-row/15 text-row">
        <span className="text-2xl font-bold leading-none">{d}</span>
        <span className="text-[10px] font-semibold uppercase">Klappe</span>
      </div>
      <div className="text-sm">
        <div className="font-semibold text-white">Stell die Klappe am Lüfterrad auf Stufe {d}</div>
        <div className="text-slate-400">
          {d >= 5 ? 'Für Intervalle etwas mehr Widerstand' : 'Für gleichmäßige Ausdauer'} – entspricht etwa einem Drag Factor
          von {d >= 5 ? '125–135' : '110–125'}. Mehr Widerstand macht nicht schneller, sondern müder.
        </div>
      </div>
    </div>
  )
}

function AssessmentIntro({ kind }: { kind: DeviceKind }) {
  const profile = useProfile((s) => s.profile)
  return (
    <div className="mt-4 space-y-3">
      <div className="rounded-2xl border border-line bg-panel/80 p-4 text-sm leading-relaxed text-slate-300">
        <div className="mb-1 font-semibold text-white">So funktioniert der Test</div>
        Erst 1 Minute locker {kind === 'pm5' ? 'einrudern' : 'einlaufen'}, dann 5 Minuten in deinem{' '}
        <b>normalen Tempo</b>: so, dass du dich noch in kurzen Sätzen unterhalten könntest. Nicht schneller werden,
        nicht auf Zeit gehen. {kind === 'myrun' && 'Stell Tempo und Steigung selbst ein und lass sie dann möglichst gleich. '}
        Aus Leistung und Puls berechnet die App dein Fitnesslevel.
      </div>
      {!profile?.complete && (
        <div className="rounded-xl border border-amber-400/30 bg-amber-400/5 p-3 text-sm text-amber-200">
          Trag vorher Geburtsjahr und Ruhepuls unter{' '}
          <Link to="/settings" className="underline">
            Einstellungen
          </Link>{' '}
          ein – sonst rechnet die App mit Schätzwerten.
        </div>
      )}
      <div className="rounded-xl border border-line bg-panel-2/60 p-3 text-sm text-slate-400">
        Ohne Pulssensor lässt sich der Test nicht auswerten.
      </div>
    </div>
  )
}

/** Vor dem Start: Soll die App das Laufband steuern? Vorgabe ist „aus“. */
function ControlChoice({ locked }: { locked: boolean }) {
  const control = usePrefs((s) => s.control)
  const setControl = usePrefs((s) => s.setControl)
  if (locked) {
    return (
      <div className="mt-4 rounded-2xl border border-line bg-panel/80 p-4 text-sm text-slate-400">
        <div className="font-semibold text-white">Laufband steuern</div>
        Dieses Laufband lässt sich über die Bridge (noch) nicht steuern. Du stellst Tempo und Steigung am Gerät ein.
      </div>
    )
  }
  return (
    <div className="mt-4 rounded-2xl border border-line bg-panel/80 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="font-semibold text-white">Laufband steuern</div>
          <div className="text-sm text-slate-400">
            {control === 'off'
              ? 'Aus: Du stellst Tempo und Steigung am Laufband selbst ein.'
              : control === 'auto'
                ? 'Automatik: Die App stellt Tempo und Steigung nach Plan ein und kündigt jede Änderung 3 s vorher an.'
                : 'Manuell: Tempo und Steigung über die Tasten in der App.'}
          </div>
        </div>
        <ModeSwitch value={control} onChange={setControl} />
      </div>
    </div>
  )
}

/** 5-Sekunden-Countdown vor dem Start, mit Ton. */
function Countdown({ kind, dev }: { kind: DeviceKind; dev: DeviceLive }) {
  const reset = useLive((s) => s.reset)
  const theme = THEME[kind]
  const n = dev.countdown ?? 0
  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0, transition: { duration: 0.4 } }}
      className="fixed inset-0 z-[60] flex flex-col items-center justify-center bg-ink/85 backdrop-blur-md"
    >
      <div className="text-sm font-semibold uppercase tracking-[0.3em] text-slate-400">Gleich geht’s los</div>
      <div className="relative mt-4 flex h-64 w-64 items-center justify-center">
        <svg viewBox="0 0 100 100" className="absolute inset-0 -rotate-90">
          <circle cx="50" cy="50" r="46" fill="none" stroke="rgba(255,255,255,0.08)" strokeWidth="4" />
          <motion.circle
            key={n}
            cx="50"
            cy="50"
            r="46"
            fill="none"
            stroke={theme.hex}
            strokeWidth="4"
            strokeLinecap="round"
            strokeDasharray={289}
            initial={{ strokeDashoffset: 0 }}
            animate={{ strokeDashoffset: 289 }}
            transition={{ duration: 1, ease: 'linear' }}
          />
        </svg>
        <AnimatePresence mode="popLayout">
          <motion.span
            key={n}
            initial={{ scale: 1.8, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={{ scale: 0.5, opacity: 0 }}
            transition={{ type: 'spring', stiffness: 260, damping: 18 }}
            className="text-[9rem] font-bold leading-none tabular-nums text-white"
          >
            {n}
          </motion.span>
        </AnimatePresence>
      </div>
      {dev.control.mode !== 'off' && dev.control.target && (
        <div className="mt-6 text-slate-300">
          Laufband startet mit {fmtSpeed(dev.control.target.speed)} km/h · {fmtSpeed(dev.control.target.incline)} %
        </div>
      )}
      <button
        onClick={() => reset(kind)}
        className="mt-8 rounded-xl border border-line bg-panel-2 px-5 py-2.5 text-sm font-semibold text-slate-300"
      >
        Abbrechen
      </button>
    </motion.div>
  )
}

/** Woher die Daten kommen: Bridge mit Gerät, Bridge sucht noch, oder Simulation. */
function DeviceState({ kind, bridge, ready }: { kind: DeviceKind; bridge: BridgeView | null; ready: boolean }) {
  const [busy, setBusy] = useState(false)
  const device = kind === 'pm5' ? 'PM5' : 'Laufband'
  const act = (action: 'rediscover' | 'resume') => {
    if (!bridge) return
    setBusy(true)
    bridgeAction(bridge.bridge, action).finally(() => setBusy(false))
  }
  if (ready && bridge) {
    const hr = bridge.hr
    return (
      <div className="mt-4 flex items-start gap-3 rounded-xl border border-emerald-400/25 bg-emerald-400/5 p-3 text-sm">
        <Radio className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300" />
        <div className="text-emerald-100/90">
          <b>{bridge.device?.name || device}</b> ist verbunden (Bridge {bridge.bridge}
          {bridge.simulated ? ', simuliert' : ''}). Die Werte kommen live vom Gerät.
          {kind === 'myrun' && !bridge.simulated && <> Du kannst auch am Laufband Start drücken – die Einheit beginnt dann sofort.</>}
          {hr && hr.state !== 'off' && <> Puls: {hr.state === 'connected' ? hr.name : 'Sensor wird gesucht …'}</>}
        </div>
      </div>
    )
  }
  if (bridge) {
    return (
      <div className="mt-4 flex flex-wrap items-center gap-3 rounded-xl border border-amber-400/20 bg-amber-400/5 p-3 text-sm text-amber-200/90">
        <Loader2 className={clsx('h-4 w-4 shrink-0', bridge.state === 'searching' && 'animate-spin')} />
        <div className="min-w-0 flex-1">
          {bridge.state === 'paused' ? (
            <>Bridge <b>{bridge.bridge}</b> ist pausiert (z. B. für ErgData).</>
          ) : bridge.state === 'standby' ? (
            <>Das Laufband ruht. Bridge <b>{bridge.bridge}</b> verbindet sich gleich wieder – Laufband ggf. einschalten.</>
          ) : (
            <>Bridge <b>{bridge.bridge}</b> sucht das {device}. {kind === 'pm5' ? 'PM5 aufwecken (Taste drücken).' : 'Laufband einschalten.'}</>
          )}{' '}
          Startest du jetzt, wird simuliert.
        </div>
        <button
          disabled={busy}
          onClick={() => act(bridge.state === 'paused' ? 'resume' : 'rediscover')}
          className="rounded-lg border border-amber-400/30 px-3 py-1.5 text-xs font-semibold text-amber-100 disabled:opacity-50"
        >
          {bridge.state === 'paused' ? 'Fortsetzen' : 'Neu suchen'}
        </button>
      </div>
    )
  }
  return (
    <div className="mt-4 rounded-xl border border-line bg-panel-2/60 p-3 text-sm text-slate-400">
      Keine Bridge für das {device} online – das Training wird simuliert.
    </div>
  )
}

function PreStart({ kind, workout }: { kind: DeviceKind; workout: Workout }) {
  const start = useLive((s) => s.start)
  const control = usePrefs((s) => s.control)
  const bridge = useDevices((s) => bridgeFor(kind, s.bridges))
  const reading = useDevices((s) => s.live[kind])
  const [, setNow] = useState(0)
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 2000) // Frische der Werte neu prüfen
    return () => clearInterval(t)
  }, [])
  const ready = !!bridge && bridge.state === 'connected' && !!reading && Date.now() - reading.received < 4000
  const locked = ready && !bridge?.control
  // Start am Laufband (grün → rot) startet die Einheit ohne Countdown. Nur auf einen Wechsel
  // reagieren, den wir gesehen haben – nicht auf ein Band, das beim Öffnen der Seite schon läuft.
  const beltState = kind === 'myrun' ? reading?.belt_state : undefined
  const lastBelt = useRef(beltState)
  useEffect(() => {
    if (!beltState) return // gerade neu verbunden (MyRun trennt beim Start kurz): letzten Stand behalten
    const prev = lastBelt.current
    lastBelt.current = beltState
    if (beltState === 'running' && prev && prev !== 'running' && ready) {
      start(kind, workout, { control: locked ? 'off' : control, countdown: false })
    }
  }, [beltState]) // eslint-disable-line react-hooks/exhaustive-deps
  const theme = THEME[kind]
  const multi = (workout.partsTotal ?? 1) > 1
  return (
    <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} className="mx-auto mt-8 max-w-2xl md:mt-14">
      <div className="flex flex-col items-center text-center">
        <KindBadge kind={kind} size="lg" />
        <h1 className="mt-4 text-3xl font-bold tracking-tight text-white md:text-5xl">{workout.title}</h1>
        <p className="mt-2 text-slate-400">
          {workout.subtitle} · {fmtMinutes(workoutDuration(workout))}
        </p>
        {multi && workout.nextKind && (
          <p className="mt-2 text-sm text-slate-300">
            Danach wechselst du zum {THEME[workout.nextKind].label === 'Laufen' ? 'Laufband' : 'Rudergerät'}.
          </p>
        )}
      </div>

      {workout.assessment ? (
        <AssessmentIntro kind={kind} />
      ) : (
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
      )}

      {kind === 'pm5' && <DamperHint workout={workout} />}
      {kind === 'myrun' && <ControlChoice locked={locked} />}
      {kind === 'myrun' && <VideoPicker />}

      <DeviceState kind={kind} bridge={bridge} ready={ready} />

      <button
        onClick={() => {
          unlockAudio()
          start(kind, workout, { control: locked ? 'off' : control })
        }}
        className={clsx(
          'mt-6 flex w-full items-center justify-center gap-3 rounded-2xl py-5 text-xl font-bold shadow-lg transition active:scale-[0.99]',
          theme.button,
        )}
        style={{ boxShadow: `0 10px 40px -10px ${theme.hex}` }}
      >
        <Play className="h-6 w-6 fill-current" /> {workout.assessment ? 'Test starten' : 'Los geht’s'}
      </button>
      {!workout.planSessionId && !workout.assessment && (
        <div className="mt-4 text-center">
          <Link to="/train" className="text-sm text-slate-400 hover:text-white">
            Andere Einheit wählen
          </Link>
        </div>
      )}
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

/** Stufe der laufenden Einheit: leichter/härter in 10-%-Schritten (Laufen ca. 1 km/h), fließt danach in den Plan ein. */
function LevelControl({ kind, dev }: { kind: DeviceKind; dev: DeviceLive }) {
  const adjustLevel = useLive((s) => s.adjustLevel)
  const pct = dev.adjust.length ? dev.adjust[dev.adjust.length - 1].pct : 0
  const theme = THEME[kind]
  return (
    <Card className="flex items-center gap-3">
      <Gauge className={clsx('h-5 w-5 shrink-0', theme.text)} />
      <div className="min-w-0 flex-1">
        <div className="text-xs font-semibold uppercase tracking-wider text-slate-400">Stufe</div>
        <div className="font-semibold text-white">
          {pct === 0 ? 'wie geplant' : pct < 0 ? `${Math.abs(pct)} % leichter` : `${pct} % härter`}
        </div>
      </div>
      <button
        onClick={() => adjustLevel(kind, -ADJUST_STEP)}
        disabled={pct <= ADJUST_RANGE[0]}
        className="flex h-12 items-center gap-1 rounded-xl border border-line bg-panel-2 px-4 font-semibold text-white disabled:opacity-30"
        aria-label="Leichter"
      >
        <ChevronDown className="h-5 w-5" /> Leichter
      </button>
      <button
        onClick={() => adjustLevel(kind, ADJUST_STEP)}
        disabled={pct >= ADJUST_RANGE[1]}
        className="flex h-12 items-center gap-1 rounded-xl border border-line bg-panel-2 px-4 font-semibold text-white disabled:opacity-30"
        aria-label="Härter"
      >
        <ChevronUp className="h-5 w-5" /> Härter
      </button>
    </Card>
  )
}

function Running({ kind, workout, dev }: { kind: DeviceKind; workout: Workout; dev: DeviceLive }) {
  const pause = useLive((s) => s.pause)
  const resume = useLive((s) => s.resume)
  const stop = useLive((s) => s.stop)
  const maxHr = useProfile((s) => s.profile?.max_hr_effective)
  const [confirmStop, setConfirmStop] = useState(false)
  const { showRace, showVideo, toggleRace, toggleVideo } = usePrefs()
  const videoId = useVideoChoice((s) => s.videoId)
  useWakeLock(dev.phase !== 'paused')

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
  const pct = pctAt(dev.adjust, t)
  const step = scaleStep(kind, pos.step, pct)
  const next = pos.next && scaleStep(kind, pos.next, pct)
  const gap = cur ? cur.distance_m - plannedDistanceAdj(workout, t, dev.adjust) : 0
  const zone = hrZone(cur?.hr, maxHr)
  const recent = dev.samples.slice(-240)
  const soon = next && pos.remaining <= 5
  const test = workout.assessment
  const overCeiling = !!workout.hrMax && (cur?.hr ?? 0) > workout.hrMax

  const hrMetric = (
    <Metric
      label="Puls"
      value={cur?.hr ?? '–'}
      unit="bpm"
      color={overCeiling ? '#fb7185' : zone?.color}
      sub={
        overCeiling
          ? `über ${workout.hrMax} – etwas langsamer`
          : workout.hrMax
            ? `ruhig bleiben: höchstens ${workout.hrMax}`
            : zone
              ? `Zone ${zone.zone} · ${zone.label}`
              : 'kein Pulssensor'
      }
      icon={<Heart className="h-4 w-4 animate-pulse text-rose-400" />}
    />
  )
  const kcal = (
    <Metric label="Kalorien" value={Math.round(cur?.calories ?? 0)} unit="kcal" icon={<Flame className="h-4 w-4 text-orange-400" />} />
  )

  const metrics =
    kind === 'pm5' ? (
      <>
        <Metric
          big
          label="Pace /500 m"
          value={fmtPace500(cur?.pace_s_per_500m)}
          tone={
            step.free || cur?.pace_s_per_500m == null
              ? undefined
              : cur.pace_s_per_500m <= (step.pace_s_per_500m ?? 999) + 1
                ? 'good'
                : 'bad'
          }
          sub={step.free ? 'Gleichmäßig bleiben' : `Ziel ${fmtPace500(step.pace_s_per_500m)}`}
        />
        <Metric label="Watt" value={cur?.watts ?? '–'} unit="W" />
        <Metric label="Schlagzahl" value={cur?.spm ?? '–'} unit="SPM" sub={step.free ? undefined : `Ziel ${step.spm ?? '–'}`} />
        <Metric label="Distanz" value={fmtMeters(cur?.distance_m ?? 0)} />
        <Metric label="Zeit" value={fmtTime(t)} sub={`noch ${fmtTime(total - t)}`} />
        {hrMetric}
        {kcal}
      </>
    ) : (
      <>
        <Metric
          big
          label="Tempo"
          value={fmtSpeed(cur?.speed_kmh)}
          unit="km/h"
          tone={
            step.free || cur?.speed_kmh == null ? undefined : cur.speed_kmh >= (step.speed_kmh ?? 0) - 0.05 ? 'good' : 'bad'
          }
          sub={step.free ? 'Gleichmäßig bleiben' : `Ziel ${fmtSpeed(step.speed_kmh)} km/h`}
        />
        <Metric
          label="Steigung"
          value={fmtSpeed(cur?.incline_pct ?? 0)}
          unit="%"
          sub={step.free || step.incline_pct == null ? undefined : `Ziel ${fmtSpeed(step.incline_pct)} %`}
        />
        <Metric label="Pace" value={fmtPaceKm(cur?.pace_s_per_km)} unit="/km" />
        <Metric label="Distanz" value={fmtKm(cur?.distance_m ?? 0)} />
        <Metric label="Zeit" value={fmtTime(t)} sub={`noch ${fmtTime(total - t)}`} />
        {hrMetric}
        {kcal}
      </>
    )

  const raceContent = test ? (
    <Card>
      <div className="text-xs font-semibold uppercase tracking-wider text-slate-400">Einschätzungstest</div>
      <div className="mt-1 text-lg font-semibold text-white">
        {t < ASSESS_WARMUP_S ? 'Einrollen – gleich geht’s los' : 'Normales Tempo halten'}
      </div>
      <p className="mt-1 text-sm text-slate-400">
        Kein Rennen: Es zählt, dass du gleichmäßig in deinem Wohlfühltempo bleibst. Der Puls macht den Rest.
      </p>
    </Card>
  ) : (
    <GhostRace
      kind={kind}
      gap={gap}
      distance={cur?.distance_m ?? 0}
      spm={cur?.spm}
      speed={cur?.speed_kmh}
      finish={plannedDistanceAdj(workout, total, dev.adjust)}
      paused={dev.phase === 'paused'}
    />
  )
  const race = showRace ? raceContent : null
  const hasVideo = kind === 'myrun' && !!videoId

  return (
    <div className="mt-5 pb-24 md:pb-0">
      <div className="grid gap-4 lg:grid-cols-5">
        <div className="space-y-4 lg:col-span-3">
          <div className="flex flex-wrap gap-2">
            {hasVideo && <PanelToggle on={showVideo} onClick={toggleVideo} label="Video" />}
            <PanelToggle on={showRace} onClick={toggleRace} label={test ? 'Hinweis' : 'Pacemaker'} />
          </div>
          {hasVideo && showVideo && (
            <TrainingVideo dev={dev} workout={workout} hrColor={overCeiling ? '#fb7185' : zone?.color} />
          )}
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3">{metrics}</div>

          {/* iPhone/iPad hochkant: Rennen direkt unter den Werten */}
          <div className="lg:hidden">{race}</div>

          <Card className={clsx(soon && 'border-white/40')}>
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0">
                <div className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                  Abschnitt {pos.index + 1}/{workout.steps.length}
                </div>
                <div className="mt-1 text-xl font-semibold text-white md:text-2xl">{step.label}</div>
                <div className="text-sm text-slate-400">Ziel: {targetLabel(kind, step)}</div>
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
            {next && (
              <div className={clsx('mt-3 text-sm', soon ? 'animate-pulse font-semibold text-white' : 'text-slate-400')}>
                {soon ? 'Gleich: ' : 'Danach: '}
                {next.label} · {targetLabel(kind, next)}
              </div>
            )}
            <StepBar workout={workout} progress={t / total} className="mt-4 h-8" />
          </Card>

          {kind === 'myrun' && <TreadmillControl dev={dev} />}

          {!test && <LevelControl kind={kind} dev={dev} />}
        </div>

        <div className="space-y-4 lg:col-span-2">
          <div className="hidden lg:block">{race}</div>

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
                      target: step.free ? undefined : step.pace_s_per_500m,
                      fill: true,
                    }
                  : {
                      values: recent.map((s) => s.speed_kmh),
                      color: theme.hex,
                      target: step.free ? undefined : step.speed_kmh,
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
          {dev.phase !== 'paused' ? (
            <button
              onClick={() => pause(kind)}
              disabled={dev.phase === 'countdown'}
              className="disabled:opacity-40 flex flex-1 items-center justify-center gap-2 rounded-xl border border-line bg-panel-2 py-3.5 font-semibold text-white"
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

function PanelToggle({ on, onClick, label }: { on: boolean; onClick: () => void; label: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={clsx(
        'inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition',
        on ? 'border-line bg-panel-2 text-slate-200' : 'border-dashed border-line text-slate-500',
      )}
    >
      {on ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
      {label} {on ? 'ausblenden' : 'einblenden'}
    </button>
  )
}

/** Werte und Bedienung als Einblendung über dem Vollbild-Video. */
function VideoHud({ dev, workout, hrColor }: { dev: DeviceLive; workout: Workout; hrColor?: string }) {
  const pause = useLive((s) => s.pause)
  const resume = useLive((s) => s.resume)
  const setMode = useLive((s) => s.setControlMode)
  const cur = dev.current
  const t = cur?.t ?? 0
  const total = workoutDuration(workout)
  const step = scaleStep('myrun', stepAt(workout, t).step, pctAt(dev.adjust, t))
  const values: { label: string; value: string; unit?: string; color?: string; sub?: string }[] = [
    { label: 'Puls', value: cur?.hr != null ? String(cur.hr) : '–', color: hrColor, sub: workout.hrMax ? `max ${workout.hrMax}` : undefined },
    { label: 'Tempo', value: fmtSpeed(cur?.speed_kmh), unit: 'km/h', sub: step.free ? undefined : `Ziel ${fmtSpeed(step.speed_kmh)}` },
    { label: 'Steigung', value: fmtSpeed(cur?.incline_pct ?? 0), unit: '%', sub: step.free ? undefined : `Ziel ${fmtSpeed(step.incline_pct ?? 0)}` },
    { label: 'Distanz', value: fmtKm(cur?.distance_m ?? 0) },
    { label: 'Noch', value: fmtTime(Math.max(0, total - t)) },
    { label: 'kcal', value: String(Math.round(cur?.calories ?? 0)) },
  ]
  return (
    <div className="pointer-events-auto absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/60 to-transparent px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-16 md:px-8">
      <div className="mx-auto max-w-6xl space-y-4">
        <div className="flex justify-center">
          <PendingBanner dev={dev} dark />
        </div>
        <div className="grid grid-cols-3 gap-x-4 gap-y-3 md:grid-cols-6">
          {values.map((v) => (
            <div key={v.label} className="text-center">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-white/60">{v.label}</div>
              <div className="text-3xl font-semibold leading-tight tabular-nums text-white md:text-5xl" style={v.color ? { color: v.color } : undefined}>
                {v.value}
                {v.unit && <span className="ml-1 text-sm font-medium text-white/50">{v.unit}</span>}
              </div>
              {v.sub && <div className="text-[11px] text-white/50">{v.sub}</div>}
            </div>
          ))}
        </div>
        <div className="flex flex-wrap items-center justify-center gap-4">
          {dev.control.mode === 'off' ? (
            <div className="flex flex-wrap items-center justify-center gap-3 text-sm text-white/70">
              Laufband steuern: <ModeSwitch value="off" onChange={(m) => setMode('myrun', m)} dark />
            </div>
          ) : (
            <TreadmillControl dev={dev} compact />
          )}
          {dev.phase === 'paused' ? (
            <button
              onClick={() => resume('myrun')}
              className="flex h-14 items-center gap-2 rounded-2xl bg-run px-5 font-bold text-ink"
            >
              <Play className="h-5 w-5 fill-current" /> Weiter
            </button>
          ) : (
            <button
              onClick={() => pause('myrun')}
              disabled={dev.phase === 'countdown'}
              className="flex h-14 items-center gap-2 rounded-2xl bg-white/15 px-5 font-bold text-white backdrop-blur disabled:opacity-40"
            >
              <Pause className="h-5 w-5" /> Pause
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

/** Laufvideo von der NAS: läuft nur bei Bewegung, im Verhältnis zum Tempo im Video, am Ende von vorn. */
function TrainingVideo({ dev, workout, hrColor }: { dev: DeviceLive; workout: Workout; hrColor?: string }) {
  const videoId = useVideoChoice((s) => s.videoId)
  const { videos, loaded, load, update, mediaToken } = useVideos()
  const [expanded, setExpanded] = useState(false)
  useEffect(() => {
    if (!loaded) load().catch(() => {})
  }, [loaded, load])
  const video = videos.find((v) => v.id === videoId)
  if (!video) return null

  const speed = dev.current?.speed_kmh ?? 0
  const moving = dev.phase === 'running' && speed > 0.5
  const rate = speed / video.base_speed_kmh

  return (
    <VideoPlayer
      src={streamUrl(video.id, mediaToken)}
      start={video.position_s}
      playing={moving}
      rate={rate}
      expanded={expanded}
      onToggleExpand={() => setExpanded((e) => !e)}
      onProgress={(pos, dur) => {
        update(video.id, { position_s: Math.round(pos), duration_s: dur ? Math.round(dur) : null }).catch(() => {})
      }}
      overlay={<VideoHud dev={dev} workout={workout} hrColor={hrColor} />}
    />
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

function SaveStatus({ kind, dev }: { kind: DeviceKind; dev: DeviceLive }) {
  const retry = useLive((s) => s.retrySave)
  if (dev.save.state === 'saving')
    return (
      <div className="flex items-center justify-center gap-2 text-sm text-slate-400">
        <Loader2 className="h-4 w-4 animate-spin" /> Wird gespeichert …
      </div>
    )
  if (dev.save.state === 'error')
    return (
      <div className="flex flex-wrap items-center justify-center gap-3 rounded-xl border border-rose-400/30 bg-rose-500/10 p-3 text-sm text-rose-200">
        Speichern fehlgeschlagen: {dev.save.error}
        <button onClick={() => retry(kind)} className="rounded-lg bg-white/10 px-3 py-1.5 font-semibold text-white">
          Nochmal versuchen
        </button>
      </div>
    )
  return null
}

const FEEDBACK: { value: -1 | 0 | 1; label: string; emoji: string }[] = [
  { value: -1, label: 'Zu leicht', emoji: '😌' },
  { value: 0, label: 'Passend', emoji: '💪' },
  { value: 1, label: 'Zu schwer', emoji: '🥵' },
]

function FeedbackCard({ sessionId, planned }: { sessionId: string; planned: boolean }) {
  const replace = useHistory((s) => s.replace)
  const [chosen, setChosen] = useState<number | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const send = async (value: -1 | 0 | 1) => {
    setBusy(true)
    try {
      const res = await api<{ session: Parameters<typeof replace>[0]; plan_note: string | null }>(
        `/api/sessions/${sessionId}/feedback`,
        { method: 'PATCH', body: { feedback: value } },
      )
      replace(res.session)
      setChosen(value)
      setNote(res.plan_note)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card>
      <div className="text-center text-sm font-semibold text-white">Wie war die Einheit?</div>
      <div className="mt-3 grid grid-cols-3 gap-2">
        {FEEDBACK.map((f) => (
          <button
            key={f.value}
            disabled={busy || chosen != null}
            onClick={() => send(f.value)}
            className={clsx(
              'flex flex-col items-center gap-1 rounded-xl border py-3 text-sm font-medium transition',
              chosen === f.value ? 'border-white/60 bg-white/10 text-white' : 'border-line bg-panel-2 text-slate-300',
              chosen != null && chosen !== f.value && 'opacity-40',
            )}
          >
            <span className="text-2xl">{f.emoji}</span>
            {f.label}
          </button>
        ))}
      </div>
      {chosen != null && (
        <p className="mt-3 text-center text-xs text-slate-400">
          {note ?? (planned ? 'Danke! Der Plan bleibt so.' : 'Danke für die Rückmeldung.')}
        </p>
      )}
    </Card>
  )
}

function AssessmentResult({ kind, dev }: { kind: DeviceKind; dev: DeviceLive }) {
  const a = dev.save.result?.assessment
  if (!dev.assessmentValid) {
    return (
      <Card className="text-center">
        <div className="font-semibold text-white">Test nicht ausgewertet</div>
        <p className="mt-1 text-sm text-slate-400">
          Für eine Bewertung braucht es mindestens 4 der 5 Testminuten und einen Pulswert. Die Einheit ist trotzdem
          gespeichert.
        </p>
      </Card>
    )
  }
  if (!a) return null
  const diff = a.previous_level != null ? a.level - a.previous_level : null
  return (
    <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }}>
      <Card className={clsx('text-center', THEME[kind].border)}>
        <div className="text-xs font-semibold uppercase tracking-wider text-slate-400">Fitnesslevel {THEME[kind].label}</div>
        <div className={clsx('mt-2 text-7xl font-bold tabular-nums', THEME[kind].text)}>{fmtLevel(a.level)}</div>
        <div className="text-sm text-slate-400">von 10</div>
        {diff != null && (
          <div className={clsx('mt-2 text-sm font-semibold', diff >= 0 ? 'text-good' : 'text-bad')}>
            {diff === 0 ? 'unverändert' : `${diff > 0 ? '+' : '−'}${fmtLevel(Math.abs(diff))} seit dem letzten Test`}
          </div>
        )}
        <p className="mx-auto mt-3 max-w-md text-sm text-slate-400">
          Ø Puls {a.avg_hr} ({a.hrr_pct} % deiner Pulsreserve) bei{' '}
          {kind === 'pm5' ? `${Math.round(a.work)} Watt` : `${fmtSpeed(a.work)} km/h (flach gerechnet)`}.
        </p>
      </Card>
    </motion.div>
  )
}

function Finished({ kind, workout, dev }: { kind: DeviceKind; workout: Workout; dev: DeviceLive }) {
  const start = useLive((s) => s.start)
  const reset = useLive((s) => s.reset)
  const navigate = useNavigate()
  const s = dev.summary
  const theme = THEME[kind]
  const result = dev.save.result
  const nextPart = result?.next_part

  const done = () => {
    reset(kind)
    navigate(workout.planSessionId || workout.assessment ? '/plan' : '/')
  }

  if (!s) {
    return (
      <div className="mx-auto mt-16 max-w-md text-center">
        <h1 className="text-2xl font-bold text-white">Training beendet</h1>
        <p className="mt-2 text-slate-400">Die Einheit war zu kurz und wurde nicht gespeichert.</p>
        <button onClick={done} className="mt-6 rounded-xl border border-line bg-panel-2 px-5 py-3 font-semibold text-white">
          Zurück
        </button>
      </div>
    )
  }

  const gap = s.ghost_gap_m ?? 0
  const won = !workout.assessment && gap >= 0

  return (
    <div className="relative mx-auto mt-8 max-w-3xl md:mt-12">
      {won && <Confetti />}
      <motion.div
        initial={{ scale: 0.9, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={{ type: 'spring', stiffness: 120, damping: 14 }}
        className="flex flex-col items-center text-center"
      >
        <div className={clsx('flex h-20 w-20 items-center justify-center rounded-3xl', won ? 'bg-amber-400/15' : theme.soft)}>
          <Trophy className={clsx('h-10 w-10', won ? 'text-amber-300' : theme.text)} />
        </div>
        <h1 className="mt-5 text-4xl font-bold tracking-tight text-white md:text-5xl">
          {workout.assessment ? 'Test geschafft!' : won ? 'Plan geschlagen!' : 'Geschafft!'}
        </h1>
        {!workout.assessment && (
          <p className="mt-2 text-lg text-slate-300">
            {won ? `Du warst am Ende ${gap} m vor dem Plan.` : `Der Plan war ${Math.abs(gap)} m vorne – nächstes Mal!`}
          </p>
        )}
      </motion.div>

      <div className="mt-6 space-y-3">
        <SaveStatus kind={kind} dev={dev} />
        {workout.assessment && <AssessmentResult kind={kind} dev={dev} />}

        <AnimatePresence>
          {nextPart && (
            <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }}>
              <div className={clsx('rounded-3xl border bg-gradient-to-br p-5', THEME[nextPart.kind].border, THEME[nextPart.kind].gradient)}>
                <div className={clsx('text-xs font-semibold uppercase tracking-wider', THEME[nextPart.kind].text)}>
                  Teil {nextPart.part + 1} · Gerätewechsel
                </div>
                <div className="mt-1 text-2xl font-bold text-white">
                  Jetzt zum {nextPart.kind === 'myrun' ? 'Laufband' : 'Rudergerät'}!
                </div>
                <p className="mt-1 text-sm text-slate-300">Kurz trinken, umsteigen – und weiter geht’s.</p>
                <button
                  onClick={() => {
                    reset(kind)
                    navigate(`/live/${THEME[nextPart.kind].path}?ps=${nextPart.plan_session_id}&part=${nextPart.part}`)
                  }}
                  className={clsx('mt-4 inline-flex items-center gap-2 rounded-xl px-5 py-3 font-semibold', THEME[nextPart.kind].button)}
                >
                  Weiter mit Teil {nextPart.part + 1} <ArrowRight className="h-5 w-5" />
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {result?.plan_notes.map((n) => (
          <div key={n} className="flex items-start gap-2 rounded-xl border border-line bg-panel-2/60 p-3 text-sm text-slate-300">
            <Settings2 className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" /> Plan angepasst: {n}
          </div>
        ))}

        {result && !workout.assessment && !nextPart && (
          <FeedbackCard sessionId={result.session.id} planned={!!workout.planSessionId} />
        )}
      </div>

      <div className="mt-6 grid grid-cols-2 gap-3 md:grid-cols-4">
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
        {workout.assessment ? (
          <StatTile label="Art" value="Test" />
        ) : (
          <StatTile label="Abstand zum Plan" value={`${gap >= 0 ? '+' : '−'}${Math.abs(gap)} m`} />
        )}
      </div>

      <div className="mt-8 flex flex-col gap-3 sm:flex-row">
        <button onClick={done} className={clsx('flex-1 rounded-xl py-3.5 font-semibold', nextPart ? 'border border-line bg-panel-2 text-white' : theme.button)}>
          {nextPart ? 'Für heute aufhören' : 'Fertig'}
        </button>
        {!workout.planSessionId && (
          <button
            onClick={() => {
              unlockAudio()
              start(kind, workout, { control: usePrefs.getState().control })
            }}
            className="flex flex-1 items-center justify-center gap-2 rounded-xl border border-line bg-panel-2 py-3.5 font-semibold text-white"
          >
            <RotateCcw className="h-4 w-4" /> Nochmal
          </button>
        )}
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
