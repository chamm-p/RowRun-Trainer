import clsx from 'clsx'
import { AnimatePresence, motion } from 'framer-motion'
import { ArrowRight, ChevronDown, Loader2, Minus, Play, Plus, RotateCcw, Settings2, Trophy, X } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { api } from '../auth/api'
import { StepBar } from '../components/StepBar'
import { Card, Chip, KindBadge } from '../components/ui'
import {
  ASSESSMENTS,
  DEFAULT_WORKOUT,
  FREE_DEFAULTS,
  WORKOUTS,
  damperFor,
  freeWorkout,
  plannedDistance,
  workoutById,
  workoutDuration,
  workoutFromPart,
  type FreeGoal,
  type Workout,
} from '../data/workouts'
import { controlFor, useLive, type DeviceLive } from '../live/store'
import { bridgeFor, useDevices, wakeBridge } from '../live/devices'
import { finishFanfare, unlockAudio } from '../live/sound'
import { useFeatures } from '../store/features'
import { usePrefs } from '../store/prefs'
import type { DeviceKind } from '../live/types'
import { useIsPhone } from '../lib/device'
import { fmtKm, fmtMeters, fmtMinutes, fmtPace500, fmtPaceKm, fmtSpeed } from '../lib/format'
import { INTENSITY_STYLE, THEME, kindFromPath } from '../lib/theme'
import { useHistory } from '../store/history'
import type { PlanSession } from '../store/plan'
import { fmtLevel, useProfile } from '../store/profile'
import { VideoPicker } from '../components/VideoPicker'
import { ConnectPanel, useConnection } from '../components/ConnectPanel'
import { WatchPanel, useRememberWatch } from '../components/WatchPanel'
import { SafetyClipDialog } from '../components/SafetyClip'
import { Running } from './LiveRunning'
import { ExtrasLinks } from '../components/ExtrasLinks'
import { SessionReport } from '../components/SessionReport'

export default function Live() {
  const { kind: path } = useParams()
  const kind = kindFromPath(path)
  if (!kind) return <Navigate to="/" replace />
  return <LiveFor key={kind} kind={kind} />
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
  useRememberWatch(kind)
  const workout =
    (dev.phase === 'idle' ? requested.workout : dev.workout) ?? workoutById(DEFAULT_WORKOUT[kind])!
  // Solange diese Seite offen ist, soll die Bridge verbunden bleiben. Sonst trennt sie
  // nach 1 min Leerlauf, damit Laufband und PM5 einschlafen können.
  const keepAwake = dev.phase !== 'finished'
  // Auch sofort wecken, wenn die Bridge erst nach dem Öffnen auftaucht oder gerade ruht.
  const bridgeKey = useDevices((s) => {
    const b = bridgeFor(kind, s.bridges)
    return b && `${b.bridge}:${b.state === 'standby'}`
  })
  useEffect(() => {
    if (!keepAwake || !bridgeKey) return
    wakeBridge(kind)
    const t = setInterval(() => wakeBridge(kind), 30_000)
    return () => clearInterval(t)
  }, [keepAwake, kind, bridgeKey])
  useEffect(() => {
    useFeatures.getState().load()
  }, [])

  const active = dev.phase === 'countdown' || dev.phase === 'running' || dev.phase === 'paused'
  return (
    <>
      {!active && (
        <div className="min-h-dvh px-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-[max(0.75rem,env(safe-area-inset-top))] md:px-8">
          <div className="mx-auto max-w-3xl">
            <TopBar kind={kind} workout={workout} />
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
            {dev.phase === 'finished' && <Finished kind={kind} workout={workout} dev={dev} />}
          </div>
        </div>
      )}
      {active && <Running kind={kind} workout={workout} dev={dev} />}
      <AnimatePresence>{dev.phase === 'countdown' && <Countdown kind={kind} dev={dev} />}</AnimatePresence>
    </>
  )
}

// ───────────────────────────── Kopfzeile ─────────────────────────────

function TopBar({ kind, workout }: { kind: DeviceKind; workout: Workout }) {
  const theme = THEME[kind]
  return (
    <div className="flex items-center gap-3">
      <Link
        to={workout.planSessionId || workout.assessment ? '/plan' : '/train'}
        aria-label="Schließen"
        className="flex h-10 w-10 items-center justify-center rounded-xl border border-line bg-panel/80 text-slate-300 hover:text-white"
      >
        <X className="h-5 w-5" />
      </Link>
      <div className={clsx('text-xs font-semibold uppercase tracking-wider', theme.text)}>
        {theme.label}
        {workout.partsTotal && workout.partsTotal > 1 ? ` · Teil ${(workout.part ?? 0) + 1}/${workout.partsTotal}` : ''}
      </div>
    </div>
  )
}

// ───────────────────────────── Vor dem Start ─────────────────────────────

function Stepper({ value, onMinus, onPlus, sub }: { value: ReactNode; onMinus: () => void; onPlus: () => void; sub?: ReactNode }) {
  const key = 'flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-white/10 text-white active:bg-white/25'
  return (
    <div className="flex items-center gap-2">
      <button type="button" onClick={onMinus} className={key} aria-label="weniger">
        <Minus className="h-5 w-5" />
      </button>
      <div className="min-w-[7rem] flex-1 text-center">
        <div className="text-2xl font-semibold tabular-nums text-white">{value}</div>
        {sub && <div className="text-xs text-slate-400">{sub}</div>}
      </div>
      <button type="button" onClick={onPlus} className={key} aria-label="mehr">
        <Plus className="h-5 w-5" />
      </button>
    </div>
  )
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

/** Freies Training: Distanz oder Dauer, dazu die Zielpace. */
function FreeSetup({ kind, goal, onChange }: { kind: DeviceKind; goal: FreeGoal; onChange: (g: FreeGoal) => void }) {
  const run = kind === 'myrun'
  const set = (p: Partial<FreeGoal>) => onChange({ ...goal, ...p })
  const presets = goal.mode === 'distance' ? (run ? [3000, 5000, 10000, 21100] : [2000, 5000, 10000]) : [20 * 60, 30 * 60, 45 * 60, 60 * 60]
  const dStep = run ? 500 : 500
  const mps = run ? goal.speed_kmh / 3.6 : 500 / goal.pace_s_per_500m
  const theme = THEME[kind]
  return (
    <div className="space-y-3 rounded-2xl border border-line bg-panel/80 p-3">
      <div className="grid grid-cols-2 gap-1 rounded-xl bg-panel-2 p-1">
        {(['distance', 'duration'] as const).map((m) => (
          <button
            key={m}
            onClick={() => set({ mode: m })}
            className={clsx('rounded-lg py-2 text-sm font-semibold', goal.mode === m ? clsx(theme.bg, 'text-ink') : 'text-slate-300')}
          >
            {m === 'distance' ? 'Distanz' : 'Dauer'}
          </button>
        ))}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          {goal.mode === 'distance' ? (
            <Stepper
              value={run ? fmtKm(goal.distance_m, 1) : fmtMeters(goal.distance_m)}
              sub={`≈ ${fmtMinutes(goal.distance_m / mps)}`}
              onMinus={() => set({ distance_m: clamp(goal.distance_m - dStep, 500, 50000) })}
              onPlus={() => set({ distance_m: clamp(goal.distance_m + dStep, 500, 50000) })}
            />
          ) : (
            <Stepper
              value={fmtMinutes(goal.duration_s)}
              sub={`≈ ${run ? fmtKm(goal.duration_s * mps, 1) : fmtMeters(goal.duration_s * mps)}`}
              onMinus={() => set({ duration_s: clamp(goal.duration_s - 300, 300, 3 * 3600) })}
              onPlus={() => set({ duration_s: clamp(goal.duration_s + 300, 300, 3 * 3600) })}
            />
          )}
          <div className="mt-2 flex flex-wrap justify-center gap-1.5">
            {presets.map((p) => {
              const on = goal.mode === 'distance' ? goal.distance_m === p : goal.duration_s === p
              return (
                <button
                  key={p}
                  onClick={() => set(goal.mode === 'distance' ? { distance_m: p } : { duration_s: p })}
                  className={clsx('rounded-full px-3 py-1 text-xs font-semibold', on ? 'bg-white text-ink' : 'bg-white/5 text-slate-300')}
                >
                  {goal.mode === 'distance' ? (run ? fmtKm(p, p % 1000 ? 1 : 0) : fmtMeters(p)) : fmtMinutes(p)}
                </button>
              )
            })}
          </div>
        </div>
        <div>
          <div className="mb-1 text-center text-[11px] font-semibold uppercase tracking-wider text-slate-400">Zielpace</div>
          {run ? (
            <Stepper
              value={`${fmtPaceKm(3600 / goal.speed_kmh)} /km`}
              sub={`${fmtSpeed(goal.speed_kmh)} km/h`}
              onMinus={() => set({ speed_kmh: clamp(Math.round((goal.speed_kmh - 0.5) * 2) / 2, 4, 18) })}
              onPlus={() => set({ speed_kmh: clamp(Math.round((goal.speed_kmh + 0.5) * 2) / 2, 4, 18) })}
            />
          ) : (
            <Stepper
              value={`${fmtPace500(goal.pace_s_per_500m).replace(/\.\d$/, '')} /500 m`}
              sub={`${fmtSpeed(1800 / goal.pace_s_per_500m)} km/h`}
              onMinus={() => set({ pace_s_per_500m: clamp(goal.pace_s_per_500m + 2, 95, 200) })}
              onPlus={() => set({ pace_s_per_500m: clamp(goal.pace_s_per_500m - 2, 95, 200) })}
            />
          )}
        </div>
      </div>
    </div>
  )
}

/** Direkt zum anderen Gerät, ohne Umweg über die Übersicht. Bei Plan-Einheiten gibt der Plan das Gerät vor. */
function DeviceSwitch({ kind, query }: { kind: DeviceKind; query: (k: DeviceKind) => string }) {
  return (
    <div className="grid grid-cols-2 gap-1 rounded-xl border border-line bg-panel-2 p-1">
      {(['pm5', 'myrun'] as const).map((k) => (
        <Link
          key={k}
          replace
          to={`/live/${THEME[k].path}?${query(k)}`}
          aria-current={k === kind ? 'page' : undefined}
          className={clsx('rounded-lg py-2.5 text-center text-sm font-semibold', k === kind ? clsx(THEME[k].bg, 'text-ink') : 'text-slate-300')}
        >
          {THEME[k].label}
        </Link>
      ))}
    </div>
  )
}

/** Andere Einheit für dasselbe Gerät, aufklappbar. */
function WorkoutPicker({ kind, current, query }: { kind: DeviceKind; current: string; query: (id: string) => string }) {
  const [open, setOpen] = useState(false)
  return (
    <div>
      <button
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        className="mx-auto flex items-center gap-1 px-3 py-1.5 text-sm text-slate-400 hover:text-white"
      >
        Andere Einheit <ChevronDown className={clsx('h-4 w-4 transition', open && 'rotate-180')} />
      </button>
      {open && (
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          {WORKOUTS.filter((w) => w.kind === kind).map((w) => (
            <Link
              key={w.id}
              replace
              to={`/live/${THEME[kind].path}?${query(w.id)}`}
              onClick={() => {
                setOpen(false)
                window.scrollTo(0, 0)
              }}
              className={clsx(
                'flex items-center gap-2 rounded-xl border bg-panel/80 px-3 py-2.5',
                w.id === current ? THEME[kind].border : 'border-line hover:bg-panel-2',
              )}
            >
              <span className="min-w-0 flex-1 truncate font-semibold text-white">{w.title}</span>
              <Chip className={INTENSITY_STYLE[w.intensity]}>{w.intensity}</Chip>
            </Link>
          ))}
        </div>
      )}
    </div>
  )
}

function PreStart({ kind, workout: base }: { kind: DeviceKind; workout: Workout }) {
  const start = useLive((s) => s.start)
  const phone = useIsPhone()
  const goal = usePrefs((s) => s.freeGoals[kind])
  const setGoal = usePrefs((s) => s.setFreeGoal)
  const [params] = useSearchParams()
  const demo = params.get('demo') === '1' // Simulation nur auf ausdrücklichen Wunsch
  const { stage, bridge } = useConnection(kind)
  const reading = useDevices((s) => s.live[kind])
  const profile = useProfile((s) => s.profile)
  const navigate = useNavigate()
  const [clipOk, setClipOk] = useState(kind !== 'myrun' || demo)
  const [noPulse, setNoPulse] = useState(false)
  const ready = stage === 'ready'
  const workout = base.freeSetup ? freeWorkout(kind, goal ?? FREE_DEFAULTS[kind]) : base
  const theme = THEME[kind]
  const canStart = demo || ready
  const begin = (fromBelt = false) => {
    if (!fromBelt) unlockAudio()
    start(kind, workout, { control: controlFor(workout, demo || !!bridge?.control), countdown: fromBelt ? false : undefined, demo, noPulse })
  }

  // Start am Laufband (grün → rot) startet die Einheit ohne Countdown. Nur auf einen Wechsel
  // reagieren, den wir gesehen haben – nicht auf ein Band, das beim Öffnen der Seite schon läuft.
  const beltState = kind === 'myrun' ? reading?.belt_state : undefined
  const lastBelt = useRef<typeof beltState>(undefined)
  useEffect(() => {
    if (!beltState || !ready || demo) return // gerade neu verbunden (MyRun trennt beim Start kurz): letzten Stand behalten
    const prev = lastBelt.current
    lastBelt.current = beltState
    if (beltState === 'running' && prev && prev !== 'running' && clipOk) begin(true)
  }, [beltState, ready]) // eslint-disable-line react-hooks/exhaustive-deps

  const dist = workout.goalDistance_m ?? plannedDistance(workout, workoutDuration(workout))
  return (
    <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} className="mt-4 space-y-3">
      {!workout.planSessionId && (
        <DeviceSwitch
          kind={kind}
          query={(k) => `${workout.assessment ? 'assess=1' : `workout=${DEFAULT_WORKOUT[k]}`}${demo ? '&demo=1' : ''}`}
        />
      )}
      <div className="flex items-center gap-3">
        <KindBadge kind={kind} size="lg" />
        <div className="min-w-0">
          <h1 className="truncate text-2xl font-bold tracking-tight text-white md:text-3xl">{workout.title}</h1>
          <div className="mt-1 flex flex-wrap gap-1.5">
            <Chip className="bg-white/5 text-slate-300">{fmtMinutes(workoutDuration(workout))}</Chip>
            <Chip className="bg-white/5 text-slate-300">{kind === 'pm5' ? fmtMeters(dist) : fmtKm(dist, 1)}</Chip>
            <Chip className={INTENSITY_STYLE[workout.intensity]}>{workout.intensity}</Chip>
            {kind === 'pm5' && <Chip className="bg-row/15 text-row">Klappe {damperFor(workout)}</Chip>}
            <Chip className="bg-white/5 text-slate-400">2 min Warm-up</Chip>
          </div>
        </div>
      </div>

      <StepBar workout={workout} className="h-10" />

      {workout.freeSetup && <FreeSetup kind={kind} goal={goal} onChange={(g) => setGoal(kind, g)} />}

      {workout.assessment && (
        <div className="rounded-xl border border-line bg-panel/60 px-3 py-2 text-sm text-slate-300">
          Nach dem Warm-up 5 min im <b className="text-white">normalen Tempo</b> – du könntest dich noch unterhalten.
          Pulsuhr nötig.
          {!profile?.complete && (
            <>
              {' '}
              <Link to="/settings" className="text-amber-300 underline">
                Geburtsjahr und Ruhepuls eintragen
              </Link>
            </>
          )}
        </div>
      )}

      {demo ? (
        <div className="rounded-xl border border-amber-400/30 bg-amber-400/10 px-3 py-2 text-center text-sm text-amber-200">
          Demo ohne Gerät – alle Werte sind simuliert
        </div>
      ) : (
        <>
          <ConnectPanel kind={kind} stage={stage} bridge={bridge} />
          <WatchPanel kind={kind} ready={ready} bridge={bridge} off={noPulse} setOff={setNoPulse} />
        </>
      )}

      {!phone && <VideoPicker kind={kind} />}

      <button
        onClick={() => begin()}
        disabled={!canStart}
        className={clsx(
          'flex w-full items-center justify-center gap-3 rounded-2xl py-5 text-xl font-bold transition',
          canStart ? clsx('shadow-lg active:scale-[0.99]', theme.button) : 'cursor-not-allowed border border-line bg-panel-2 text-slate-500',
        )}
        style={canStart ? { boxShadow: `0 10px 40px -10px ${theme.hex}` } : undefined}
      >
        {canStart ? (
          <>
            <Play className="h-6 w-6 fill-current" /> {workout.assessment ? 'Test starten' : 'Los geht’s'}
          </>
        ) : (
          'Start, sobald verbunden'
        )}
      </button>
      {!workout.planSessionId && !workout.assessment && (
        <WorkoutPicker kind={kind} current={workout.id} query={(id) => `workout=${id}${demo ? '&demo=1' : ''}`} />
      )}

      {!clipOk && <SafetyClipDialog onConfirm={() => setClipOk(true)} onCancel={() => navigate('/train')} />}
    </motion.div>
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
  const reset = useLive((s) => s.reset)
  const navigate = useNavigate()
  const s = dev.summary
  const theme = THEME[kind]
  const result = dev.save.result
  const nextPart = result?.next_part
  useEffect(() => {
    if (dev.summary) finishFanfare()
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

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
      <Confetti />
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

        {!nextPart && workout.after && workout.planSessionId && (
          <div className="rounded-3xl border border-line bg-panel/80 p-5">
            <div className="text-xs font-semibold uppercase tracking-wider text-slate-400">Noch dran</div>
            <p className="mt-1 text-sm text-slate-300">
              {workout.after.strength ? 'Erst Kraft, solange die Muskeln warm sind, dann dehnen.' : 'Zum Abschluss ein paar Minuten dehnen.'}
            </p>
            <div className="mt-3">
              <ExtrasLinks psId={workout.planSessionId} part={workout.part ?? 0} after={workout.after} big />
            </div>
          </div>
        )}

        {result && !workout.assessment && !nextPart && (
          <FeedbackCard sessionId={result.session.id} planned={!!workout.planSessionId} />
        )}
      </div>

      <div className="mt-6">
        <SessionReport s={{ ...s, ghost_gap_m: workout.assessment ? null : s.ghost_gap_m }} />
      </div>

      <div className="mt-8 flex flex-col gap-3 sm:flex-row">
        <button onClick={done} className={clsx('flex-1 rounded-xl py-3.5 font-semibold', nextPart ? 'border border-line bg-panel-2 text-white' : theme.button)}>
          {nextPart ? 'Für heute aufhören' : 'Fertig'}
        </button>
        {!workout.planSessionId && (
          <button
            onClick={() => {
              reset(kind) // zurück zur Startseite der Einheit: dort wird die Verbindung geprüft
              window.scrollTo(0, 0)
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
