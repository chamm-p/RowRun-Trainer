// Trainingsansicht: alles Wichtige auf einen Blick, ohne Scrollen.
// iPad: große Werte, Rennen gegen den Plan, optional Video. iPhone: kompakt, ohne Video.
// Unten immer die Bedienleiste: Tempo links, Pause/Beenden in der Mitte, Steigung rechts.

import clsx from 'clsx'
import { AnimatePresence, motion } from 'framer-motion'
import { ChevronDown, ChevronUp, FastForward, Flame, Hand, Heart, Pause, Play, Radio, Square, Wand2 } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { GhostRace } from '../components/GhostRace'
import { LineChart } from '../components/LineChart'
import { StepBar } from '../components/StepBar'
import { InclineKeys, PendingBanner, SpeedKeys, useCanSteer, useControlError } from '../components/TreadmillControl'
import { VideoPlayer } from '../components/VideoPlayer'
import {
  pctAt,
  plannedDistanceAdj,
  raceByDistance,
  scaleStep,
  stepAt,
  cooldownStart,
  planTime,
  workoutDuration,
  type Step,
  type Workout,
} from '../data/workouts'
import { useIsPhone, useLandscape } from '../lib/device'
import { fmtKm, fmtMeters, fmtPace500, fmtPaceKm, fmtSpeed, fmtTime } from '../lib/format'
import { THEME } from '../lib/theme'
import { hrZone } from '../lib/zones'
import { motivation, overtimeLine } from '../live/motivation'
import { phaseChime } from '../live/sound'
import { ADJUST_RANGE, ADJUST_STEP, useLive, type DeviceLive } from '../live/store'
import type { DeviceKind, LiveSample } from '../live/types'
import { usePrefs } from '../store/prefs'
import { useProfile } from '../store/profile'
import { bridgeFor, useDevices } from '../live/devices'
import { WatchList } from '../components/WatchPanel'
import { streamUrl, useVideoChoice, useVideos } from '../store/videos'

export function targetLabel(kind: DeviceKind, s: Step): string {
  if (s.free) return 'normales Tempo'
  if (kind === 'pm5') return `${fmtPace500(s.pace_s_per_500m)} /500 m · ${s.spm} SPM`
  return `${fmtSpeed(s.speed_kmh)} km/h${s.incline_pct != null ? ` · ${fmtSpeed(s.incline_pct)} %` : ''}`
}

function useWakeLock(active: boolean) {
  useEffect(() => {
    if (!active || !('wakeLock' in navigator)) return
    let lock: WakeLockSentinel | null = null
    navigator.wakeLock
      .request('screen')
      .then((l) => (lock = l))
      .catch(() => {}) // ohne HTTPS nicht verfügbar
    return () => {
      lock?.release().catch(() => {})
    }
  }, [active])
}

// ───────────────────────────── Werte ─────────────────────────────

interface Figures {
  t: number
  total: number
  pos: ReturnType<typeof stepAt>
  step: Step
  next: Step | undefined
  gap: number
  distance: number
  /** geplante Gesamtstrecke (Ziellinie) */
  finish: number
  /** bei Ziel „Distanz“: noch zu laufende Meter */
  leftM: number | null
  /** Ziel ist eine Strecke (freies Training) */
  goal: boolean
  /** Planzeit (hält am Ende des Hauptteils an, bis man im Ziel ist) */
  pt: number
  /** Auslaufen läuft */
  cooldown: boolean
  /** Plan ist im Ziel, man selbst noch nicht */
  overtime: boolean
  hrColor?: string
  hrSub: string
}

function useFigures(kind: DeviceKind, workout: Workout, dev: DeviceLive): Figures {
  const maxHr = useProfile((s) => s.profile?.max_hr_effective)
  const cur = dev.current
  const t = cur?.t ?? 0
  const total = workoutDuration(workout)
  const pt = planTime(workout, t, dev.cooldownAt)
  const mainEnd = cooldownStart(workout) ?? total
  const pos = stepAt(workout, pt)
  const pct = pctAt(dev.adjust, t)
  const step = scaleStep(kind, pos.step, pct)
  const next = pos.next && scaleStep(kind, pos.next, pct)
  const distance = cur?.distance_m ?? 0
  const gap = cur ? distance - plannedDistanceAdj(workout, t, dev.adjust) : 0
  const warm = workout.steps[0]?.warmup ? workout.steps[0].duration_s : 0
  const finish = workout.goalDistance_m
    ? (dev.goalBase ?? plannedDistanceAdj(workout, warm, dev.adjust)) + workout.goalDistance_m
    : plannedDistanceAdj(workout, mainEnd, dev.adjust)
  const cooldown = dev.cooldownAt != null
  const leftM = raceByDistance(workout) && !cooldown ? Math.max(0, finish - distance) : null
  const zone = hrZone(cur?.hr, maxHr)
  const over = !!workout.hrMax && (cur?.hr ?? 0) > workout.hrMax
  return {
    t,
    total,
    pos,
    step,
    next,
    gap,
    distance,
    finish,
    goal: !!workout.goalDistance_m,
    leftM,
    pt,
    cooldown,
    overtime: leftM != null && !workout.goalDistance_m && t >= mainEnd && leftM > 0,
    hrColor: over ? '#fb7185' : zone?.color,
    hrSub: over ? `über ${workout.hrMax}` : workout.hrMax ? `max ${workout.hrMax}` : zone ? `Zone ${zone.zone}` : 'kein Sensor',
  }
}

function Tile({
  label,
  value,
  unit,
  sub,
  color,
  tone,
  hero,
  phone,
  icon,
  className,
}: {
  label: string
  value: ReactNode
  unit?: string
  sub?: ReactNode
  color?: string
  tone?: 'good' | 'bad'
  hero?: boolean
  phone?: boolean
  icon?: ReactNode
  className?: string
}) {
  // iPhone: Einheit in die (kurze) Überschrift, damit der Wert passt; lange Überschriften ohne Einheit
  const inlineUnit = phone && !hero && !!unit && label.length <= 5
  const hideUnit = phone && !hero
  return (
    <div className={clsx('flex min-w-0 flex-col justify-start rounded-2xl border border-line bg-panel/80', phone ? 'px-3 py-2' : 'px-4 py-3', className)}>
      <div className="flex items-center justify-between gap-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
        <span className="truncate">
          {label}
          {inlineUnit && <span className="ml-1 normal-case text-slate-500">{unit}</span>}
        </span>
        {icon}
      </div>
      <div
        className={clsx(
          'mt-1 truncate font-semibold leading-none tracking-tight tabular-nums',
          hero
            ? phone
              ? 'text-[2.75rem]'
              : 'text-[clamp(3.5rem,12vh,8.5rem)]'
            : phone
              ? 'text-xl'
              : 'text-[clamp(1.75rem,5vh,3.25rem)]',
          tone === 'good' ? 'text-good' : tone === 'bad' ? 'text-bad' : 'text-white',
        )}
        style={color ? { color } : undefined}
      >
        {value}
        {unit && !hideUnit && <span className={clsx('ml-1 font-medium text-slate-500', hero && !phone ? 'text-2xl' : 'text-sm')}>{unit}</span>}
      </div>
      {sub && <div className={clsx('truncate text-slate-400', phone ? 'mt-0.5 text-[11px]' : 'mt-1.5 text-xs')}>{sub}</div>}
    </div>
  )
}

/** Hauptwert (Tempo bzw. Pace) und die übrigen Werte. */
function useTiles(kind: DeviceKind, dev: DeviceLive, f: Figures, phone: boolean) {
  const cur = dev.current
  const s = f.step
  const run = kind === 'myrun'
  const hero = run ? (
    <Tile
      hero
      phone={phone}
      label="Tempo"
      value={fmtSpeed(cur?.speed_kmh)}
      unit="km/h"
      tone={s.free || cur?.speed_kmh == null ? undefined : cur.speed_kmh >= (s.speed_kmh ?? 0) - 0.05 ? 'good' : 'bad'}
      sub={s.free ? 'gleichmäßig bleiben' : `Ziel ${fmtSpeed(s.speed_kmh)} km/h`}
      className="h-full"
    />
  ) : (
    <Tile
      hero
      phone={phone}
      label="Pace /500 m"
      value={fmtPace500(cur?.pace_s_per_500m)}
      tone={s.free || cur?.pace_s_per_500m == null ? undefined : cur.pace_s_per_500m <= (s.pace_s_per_500m ?? 999) + 1 ? 'good' : 'bad'}
      sub={s.free ? 'gleichmäßig bleiben' : `Ziel ${fmtPace500(s.pace_s_per_500m)}`}
      className="h-full"
    />
  )
  const dist = run ? fmtKm(f.distance).replace(' km', '') : fmtMeters(f.distance).replace(' m', '')
  const finishLabel = run ? fmtKm(f.finish) : fmtMeters(f.finish)
  const tiles = [
    <Tile key="d" phone={phone} label="Strecke" value={dist} unit={run ? 'km' : 'm'} sub={`von ${finishLabel}`} />,
    <Tile
      key="t"
      phone={phone}
      label="Zeit"
      value={fmtTime(f.t)}
      sub={f.leftM != null && (f.goal || f.overtime) ? `noch ${run ? fmtKm(f.leftM) : fmtMeters(f.leftM)}` : `noch ${fmtTime(Math.max(0, f.total - f.pt))}`}
    />,
    <Tile
      key="hr"
      phone={phone}
      label="Puls"
      value={cur?.hr ?? '–'}
      color={f.hrColor}
      sub={f.hrSub}
      icon={<Heart className="h-3.5 w-3.5 text-rose-400" />}
    />,
    ...(run
      ? [
          <Tile key="p" phone={phone} label="Pace" value={fmtPaceKm(cur?.pace_s_per_km)} unit="/km" />,
          <Tile
            key="i"
            phone={phone}
            label="Steigung"
            value={fmtSpeed(cur?.incline_pct ?? 0)}
            unit="%"
            sub={s.free || s.incline_pct == null ? undefined : `Ziel ${fmtSpeed(s.incline_pct)} %`}
          />,
        ]
      : [
          <Tile key="w" phone={phone} label="Watt" value={cur?.watts ?? '–'} unit="W" />,
          <Tile key="spm" phone={phone} label="Schlagzahl" value={cur?.spm ?? '–'} unit="SPM" sub={s.free ? undefined : `Ziel ${s.spm ?? '–'}`} />,
        ]),
    <Tile
      key="k"
      phone={phone}
      label="kcal"
      value={Math.round(cur?.calories ?? 0)}
      icon={<Flame className="h-3.5 w-3.5 text-orange-400" />}
    />,
  ]
  return { hero, tiles }
}

/** Aktueller Abschnitt: Name, Ziel, Restzeit, Danach, Verlauf der Einheit. */
function PhaseCard({ kind, workout, f, phone }: { kind: DeviceKind; workout: Workout; f: Figures; phone: boolean }) {
  const theme = THEME[kind]
  const soon = f.next && f.pos.remaining <= 5
  const overtime = f.overtime
  return (
    <div className={clsx('rounded-2xl border bg-panel/80', soon ? 'border-white/40' : 'border-line', phone ? 'px-3 py-2' : 'px-4 py-3')}>
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className={clsx('truncate font-semibold text-white', phone ? 'text-base' : 'text-xl')}>{overtime ? 'Endspurt – ab ins Ziel' : f.step.label}</div>
          <div className="truncate text-xs text-slate-400">{overtime ? 'Der Plan ist schon da' : targetLabel(kind, f.step)}</div>
        </div>
        <div className={clsx('shrink-0 font-semibold tabular-nums text-white', phone ? 'text-2xl' : 'text-4xl')}>
          {overtime ? (kind === 'pm5' ? fmtMeters(f.leftM!) : fmtKm(f.leftM!)) : fmtTime(f.pos.remaining)}
        </div>
      </div>
      <div className="mt-2 h-1 overflow-hidden rounded-full bg-white/10">
        <div className={clsx('h-full rounded-full transition-[width] duration-500', theme.bg)} style={{ width: `${(f.pos.elapsed / f.pos.step.duration_s) * 100}%` }} />
      </div>
      {f.next && (
        <div className={clsx('mt-1.5 truncate text-xs', soon ? 'animate-pulse font-semibold text-white' : 'text-slate-500')}>
          {soon ? 'Gleich: ' : 'Danach: '}
          {f.next.label} · {targetLabel(kind, f.next)}
        </div>
      )}
      {!phone && <StepBar workout={workout} progress={f.pt / f.total} className="mt-2 h-6" />}
    </div>
  )
}

/** Verlauf der letzten 2 Minuten: Tempo bzw. Pace und Puls. */
function Trend({ kind, dev, f }: { kind: DeviceKind; dev: DeviceLive; f: Figures }) {
  const recent = dev.samples.slice(-240)
  const theme = THEME[kind]
  return (
    <div className="flex h-full min-h-0 flex-col rounded-2xl border border-line bg-panel/80 px-4 py-3">
      <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-slate-400">
        <span>Letzte 2 min</span>
        <span className="flex gap-3 normal-case tracking-normal">
          <span className="inline-flex items-center gap-1.5">
            <span className={clsx('h-2 w-2 rounded-full', theme.bg)} />
            {kind === 'pm5' ? 'Pace' : 'Tempo'}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-rose-400" /> Puls
          </span>
        </span>
      </div>
      <div className="mt-2 min-h-0 flex-1">
        <LineChart
          height="100%"
          series={[
            kind === 'pm5'
              ? { values: recent.map((s) => s.pace_s_per_500m), color: theme.hex, invert: true, target: f.step.free ? undefined : f.step.pace_s_per_500m, fill: true }
              : { values: recent.map((s) => s.speed_kmh), color: theme.hex, target: f.step.free ? undefined : f.step.speed_kmh, fill: true },
            { values: recent.map((s) => s.hr), color: '#fb7185' },
          ]}
        />
      </div>
    </div>
  )
}

/** Auslaufen: Wie schnell fällt der Puls? (Grundlage für die Erholungs-Bewertung) */
function CooldownPanel({ dev, phone }: { dev: DeviceLive; phone: boolean }) {
  const at = dev.cooldownAt ?? 0
  const before = dev.samples.filter((s) => s.t >= at - 15 && s.t <= at && s.hr != null).map((s) => s.hr!)
  const start = before.length ? Math.max(...before) : null
  const now = dev.current?.hr ?? null
  const since = Math.max(0, (dev.current?.t ?? at) - at)
  const drop = start != null && now != null ? start - now : null
  return (
    <div className={clsx('rounded-2xl border border-good/30 bg-good/5 text-center', phone ? 'p-3' : 'p-4')}>
      <div className="text-[11px] font-semibold uppercase tracking-wider text-good">Zur Ruhe kommen</div>
      {start != null && now != null ? (
        <>
          <div className={clsx('mt-1 font-semibold tabular-nums text-white', phone ? 'text-2xl' : 'text-4xl')}>
            {start} → {now}
            <span className="ml-2 text-good">−{Math.max(0, drop ?? 0)}</span>
          </div>
          <div className="mt-1 text-xs text-slate-400">Puls seit Zieleinlauf ({fmtTime(since)}) · nach 1 min wird gemessen</div>
        </>
      ) : (
        <div className="mt-1 text-sm text-slate-300">Locker weiter – mit Pulsgurt messen wir hier deine Erholung.</div>
      )}
    </div>
  )
}

// ───────────────────────────── Phasenwechsel ─────────────────────────────

const baseLabel = (l: string) => l.replace(/\s*\d+\/\d+$/, '')

function effortOf(kind: DeviceKind, samples: LiveSample[]): number | null {
  const xs = samples.map((s) => (kind === 'pm5' ? s.watts : s.speed_kmh)).filter((x): x is number => x != null && x > 0)
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null
}

interface Toast {
  id: number
  label: string
  target: string
  text: string
}

/** Erkennt den Wechsel des Abschnitts: Ton, große Einblendung mit Spruch. */
function usePhaseToast(kind: DeviceKind, workout: Workout, dev: DeviceLive, f: Figures): Toast | null {
  const [toast, setToast] = useState<Toast | null>(null)
  const last = useRef<number | null>(null)
  const rounds = useRef(new Map<string, number>())
  const index = f.pos.index
  useEffect(() => {
    if (dev.phase !== 'running') return
    const prevIndex = last.current
    last.current = index
    if (prevIndex == null || prevIndex === index) return
    // Leistung im gerade beendeten Abschnitt mit der letzten Runde gleichen Namens vergleichen
    const prev = workout.steps[prevIndex]
    const prevStart = workout.steps.slice(0, prevIndex).reduce((a, s) => a + s.duration_s, 0)
    const done = effortOf(kind, dev.samples.filter((s) => s.t >= prevStart && s.t < prevStart + prev.duration_s))
    const key = baseLabel(prev.label)
    const before = rounds.current.get(key)
    let vs = 0
    if (done != null && before != null && !prev.warmup) vs = done > before * 1.01 ? 1 : done < before * 0.97 ? -1 : 0
    if (done != null) rounds.current.set(key, done)
    phaseChime()
    setToast({
      id: Date.now(),
      label: f.step.label,
      target: targetLabel(kind, f.step),
      text: motivation({
        kind,
        prev,
        step: workout.steps[index],
        left: 1 - f.pt / f.total,
        gap: f.gap,
        vsLastRound: vs,
        last: index === workout.steps.length - (workout.steps[workout.steps.length - 1]?.cooldown ? 2 : 1),
      }),
    })
  }, [index]) // eslint-disable-line react-hooks/exhaustive-deps
  // Plan ist im Ziel, du noch nicht: Endspurt ansagen
  const overtime = f.overtime
  useEffect(() => {
    if (!overtime || dev.phase !== 'running') return
    phaseChime()
    const left = kind === 'pm5' ? fmtMeters(f.leftM!) : fmtKm(f.leftM!)
    setToast({ id: Date.now(), label: 'Endspurt', target: `noch ${left}`, text: overtimeLine() })
  }, [overtime]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(null), 4500)
    return () => clearTimeout(t)
  }, [toast])
  return toast
}

function PhaseToast({ toast, kind }: { toast: Toast | null; kind: DeviceKind }) {
  return (
    <AnimatePresence>
      {toast && (
        <motion.div
          key={toast.id}
          initial={{ opacity: 0, scale: 0.85, y: -20 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.95, y: -10 }}
          transition={{ type: 'spring', stiffness: 220, damping: 20 }}
          className="pointer-events-none fixed inset-x-0 top-[18%] z-[55] mx-auto w-fit max-w-[92vw] text-center"
        >
          <div className={clsx('rounded-3xl border-2 bg-ink/90 px-8 py-5 shadow-2xl backdrop-blur-xl', THEME[kind].border)}>
            <div className={clsx('text-xs font-bold uppercase tracking-[0.25em]', THEME[kind].text)}>Neuer Abschnitt</div>
            <div className="mt-1 text-3xl font-bold text-white md:text-5xl">{toast.label}</div>
            <div className="mt-1 text-sm text-slate-300 md:text-base">{toast.target}</div>
            <div className="mt-3 text-lg font-semibold text-amber-200 md:text-2xl">{toast.text}</div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

// ───────────────────────────── Bedienleiste ─────────────────────────────

function PauseStop({ kind, dev, phone }: { kind: DeviceKind; dev: DeviceLive; phone: boolean }) {
  const pause = useLive((s) => s.pause)
  const resume = useLive((s) => s.resume)
  const stop = useLive((s) => s.stop)
  const [confirm, setConfirm] = useState(false)
  useEffect(() => {
    if (!confirm) return
    const t = setTimeout(() => setConfirm(false), 3000)
    return () => clearTimeout(t)
  }, [confirm])
  const h = phone ? 'h-14' : 'h-16'
  return (
    <div className="flex min-w-0 flex-1 gap-2">
      {dev.phase !== 'paused' ? (
        <button
          onClick={() => pause(kind)}
          disabled={dev.phase === 'countdown'}
          aria-label="Pause"
          className={clsx(h, 'flex flex-1 items-center justify-center gap-2 rounded-2xl bg-white/10 font-bold text-white active:bg-white/25 disabled:opacity-40')}
        >
          <Pause className="h-6 w-6" /> {!phone && 'Pause'}
        </button>
      ) : (
        <button
          onClick={() => resume(kind)}
          aria-label="Weiter"
          className={clsx(h, 'flex flex-1 items-center justify-center gap-2 rounded-2xl font-bold', THEME[kind].button)}
        >
          <Play className="h-6 w-6 fill-current" /> {!phone && 'Weiter'}
        </button>
      )}
      <button
        onClick={() => (confirm ? stop(kind) : setConfirm(true))}
        aria-label="Beenden"
        className={clsx(
          h,
          'flex flex-1 items-center justify-center gap-2 rounded-2xl font-bold transition',
          confirm ? 'bg-rose-500 text-white' : 'bg-white/10 text-rose-300 active:bg-white/25',
        )}
      >
        <Square className="h-5 w-5 fill-current" /> {confirm ? 'Wirklich?' : !phone && 'Beenden'}
      </button>
    </div>
  )
}

function LevelKeys({ kind, dev, phone, side }: { kind: DeviceKind; dev: DeviceLive; phone: boolean; side: 'down' | 'up' }) {
  const adjust = useLive((s) => s.adjustLevel)
  const pct = dev.adjust.length ? dev.adjust[dev.adjust.length - 1].pct : 0
  const down = side === 'down'
  return (
    <button
      onClick={() => adjust(kind, down ? -ADJUST_STEP : ADJUST_STEP)}
      disabled={down ? pct <= ADJUST_RANGE[0] : pct >= ADJUST_RANGE[1]}
      className={clsx(
        phone ? 'h-14 px-3' : 'h-16 px-5',
        'flex shrink-0 flex-col items-center justify-center rounded-2xl bg-white/10 font-bold text-white active:bg-white/25 disabled:opacity-30',
      )}
    >
      <span className="flex items-center gap-1">
        {down ? <ChevronDown className="h-5 w-5" /> : <ChevronUp className="h-5 w-5" />}
        {down ? 'Leichter' : 'Härter'}
      </span>
      <span className="text-[10px] font-medium text-slate-400">
        Stufe {pct === 0 ? '±0' : `${pct > 0 ? '+' : '−'}${Math.abs(pct)} %`}
      </span>
    </button>
  )
}

/** Unten fixiert: Tempo | Pause · Beenden | Steigung (Laufband) bzw. Leichter | … | Härter. */
function BottomBar({ kind, workout, dev, phone, overlay = false }: { kind: DeviceKind; workout: Workout; dev: DeviceLive; phone: boolean; overlay?: boolean }) {
  const canSteer = useCanSteer(dev)
  const wide = useLandscape()
  const size = wide ? 'lg' : 'md'
  const steer = kind === 'myrun' && canSteer
  const level = !workout.assessment
  const wrap = clsx(
    'px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2.5',
    overlay ? 'bg-gradient-to-t from-black/90 to-black/50' : 'border-t border-line bg-ink/95',
  )
  if (steer && phone) {
    return (
      <div className={clsx(wrap, 'space-y-2')}>
        <div className="flex justify-center">
          <SpeedKeys dev={dev} size="md" />
        </div>
        <div className="flex items-center gap-2">
          <InclineKeys dev={dev} size="md" />
          <PauseStop kind={kind} dev={dev} phone />
        </div>
      </div>
    )
  }
  return (
    <div className={clsx(wrap, 'flex items-center gap-3')}>
      {steer ? <SpeedKeys dev={dev} size={size} /> : level && <LevelKeys kind={kind} dev={dev} phone={phone} side="down" />}
      <PauseStop kind={kind} dev={dev} phone={phone} />
      {steer ? <InclineKeys dev={dev} size={size} /> : level && <LevelKeys kind={kind} dev={dev} phone={phone} side="up" />}
    </div>
  )
}

/** Hinweise direkt über der Bedienleiste: angekündigte Änderung, Fehler der Steuerung. */
function Notices({ dev }: { dev: DeviceLive }) {
  const error = useControlError(dev)
  const kind = dev.status.kind
  const watches = useDevices((s) => (dev.status.simulated ? null : bridgeFor(kind, s.bridges)?.hr))
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-full mb-2 space-y-2 px-3">
      {dev.beltWait && dev.phase === 'running' && (
        <div className="mx-auto flex w-fit max-w-full items-center gap-2 rounded-xl border border-amber-300/40 bg-black/80 px-3 py-1.5 text-sm font-semibold text-amber-200">
          <span className="h-2 w-2 animate-pulse rounded-full bg-amber-300" />
          Band läuft an – die Zeit startet, sobald es sich bewegt
        </div>
      )}
      {watches?.state === 'choose' && !!watches.sensors?.length && (
        <div className="pointer-events-auto mx-auto max-w-sm rounded-xl border border-line bg-black/85 p-3">
          <div className="mb-2 text-center text-sm font-semibold text-white">Welche Uhr ist deine?</div>
          <WatchList kind={kind} sensors={watches.sensors} compact />
        </div>
      )}
      <PendingBanner dev={dev} />
      {error && (
        <div className="mx-auto w-fit max-w-full rounded-xl border border-rose-400/30 bg-rose-950/90 px-3 py-1.5 text-sm text-rose-200">
          {error}
        </div>
      )}
    </div>
  )
}

// ───────────────────────────── Kopfzeile ─────────────────────────────

const SPEEDS = [1, 5, 20]

function Header({ kind, workout, dev, phone }: { kind: DeviceKind; workout: Workout; dev: DeviceLive; phone: boolean }) {
  const simSpeed = useLive((s) => s.simSpeed)
  const setSimSpeed = useLive((s) => s.setSimSpeed)
  const setMode = useLive((s) => s.setControlMode)
  const canSteer = useCanSteer(dev)
  const steer = kind === 'myrun' && canSteer
  const theme = THEME[kind]
  const mode = dev.control.mode
  return (
    <div className="flex items-center gap-2 px-3 pb-2 pt-[max(0.5rem,env(safe-area-inset-top))]">
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-semibold text-white">
          <span className={theme.text}>{theme.label}</span> · {workout.title}
          {workout.partsTotal && workout.partsTotal > 1 ? ` · Teil ${(workout.part ?? 0) + 1}/${workout.partsTotal}` : ''}
        </div>
      </div>
      {dev.phase === 'paused' && <span className="rounded-full bg-amber-400/15 px-2.5 py-1 text-xs font-semibold text-amber-300">Pause</span>}
      {steer && (
        <button
          onClick={() => setMode('myrun', mode === 'auto' ? 'manual' : 'auto')}
          className="inline-flex items-center gap-1.5 rounded-full border border-line bg-panel-2 px-2.5 py-1 text-xs font-semibold text-slate-200"
          title="Steuerung: Automatik folgt dem Plan, Manuell über die Tasten"
        >
          {mode === 'auto' ? <Wand2 className="h-3.5 w-3.5" /> : <Hand className="h-3.5 w-3.5" />}
          {mode === 'auto' ? 'Automatik' : 'Manuell'}
        </button>
      )}
      {dev.status.simulated ? (
        <button
          onClick={() => setSimSpeed(SPEEDS[(SPEEDS.indexOf(simSpeed) + 1) % SPEEDS.length])}
          className="inline-flex items-center gap-1 rounded-full border border-amber-400/30 bg-amber-400/10 px-2.5 py-1 text-xs font-semibold text-amber-200"
          title="Simulation – tippen für Zeitraffer"
        >
          <FastForward className="h-3.5 w-3.5" />
          {phone ? `${simSpeed}×` : `Simulation ${simSpeed}×`}
        </button>
      ) : (
        <span
          className={clsx(
            'inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold',
            dev.current?.stale ? 'bg-rose-500/15 text-rose-200' : 'bg-emerald-400/10 text-emerald-300',
          )}
        >
          <Radio className="h-3.5 w-3.5" />
          {dev.current?.stale ? 'keine Daten' : 'Live'}
        </span>
      )}
    </div>
  )
}

// ───────────────────────────── Video ─────────────────────────────

/** Video von der NAS: läuft nur bei Bewegung, im Verhältnis zum Tempo im Video. */
function TrainingVideo({ kind, workout, dev, phone, fill }: { kind: DeviceKind; workout: Workout; dev: DeviceLive; phone: boolean; fill?: boolean }) {
  const videoId = useVideoChoice((s) => s.ids[kind] ?? null)
  const { videos, loaded, load, update, mediaToken } = useVideos()
  const [expanded, setExpanded] = useState(false)
  const sourceError = useVideos((s) => s.error)
  useEffect(() => {
    if (!loaded) load().catch(() => {})
    if (!sourceError) return
    const t = setInterval(() => load().catch(() => {}), 20_000) // NAS war weg: weiter versuchen
    return () => clearInterval(t)
  }, [loaded, load, sourceError])
  const video = videos.find((v) => v.id === videoId)
  if (!video) return null
  const cur = dev.current
  const kmh = kind === 'pm5' ? (cur?.pace_s_per_500m ? 1800 / cur.pace_s_per_500m : 0) : (cur?.speed_kmh ?? 0)
  const moving = dev.phase === 'running' && kmh > 0.5 && (kind !== 'pm5' || (cur?.spm ?? 0) > 0)
  return (
    <VideoPlayer
      src={streamUrl(video.id, mediaToken)}
      start={video.position_s}
      playing={moving}
      rate={kmh / video.base_speed_kmh}
      fill={fill}
      expanded={expanded}
      onToggleExpand={() => setExpanded((e) => !e)}
      onProgress={(pos, dur) => {
        update(video.id, { position_s: Math.round(pos), duration_s: dur ? Math.round(dur) : null }).catch(() => {})
      }}
      overlay={<VideoOverlay kind={kind} workout={workout} dev={dev} phone={phone} />}
    />
  )
}

/** Vollbild-Video: Werte oben, Bedienleiste unten – wie in der normalen Ansicht. */
function VideoOverlay({ kind, workout, dev, phone }: { kind: DeviceKind; workout: Workout; dev: DeviceLive; phone: boolean }) {
  const f = useFigures(kind, workout, dev)
  const cur = dev.current
  const run = kind === 'myrun'
  const values: { label: string; value: string; unit?: string; color?: string }[] = [
    run
      ? { label: 'Tempo', value: fmtSpeed(cur?.speed_kmh), unit: 'km/h' }
      : { label: 'Pace', value: fmtPace500(cur?.pace_s_per_500m), unit: '/500' },
    run ? { label: 'Steigung', value: fmtSpeed(cur?.incline_pct ?? 0), unit: '%' } : { label: 'SPM', value: String(cur?.spm ?? '–') },
    { label: 'Puls', value: cur?.hr != null ? String(cur.hr) : '–', color: f.hrColor },
    { label: 'Strecke', value: run ? fmtKm(f.distance, 2).replace(/ ?km$/, '') : String(Math.round(f.distance)), unit: `/ ${run ? fmtKm(f.finish, 1) : fmtMeters(f.finish)}` },
    { label: f.step.label, value: fmtTime(f.pos.remaining) },
    { label: 'Plan', value: `${f.gap >= 0 ? '+' : '−'}${Math.abs(Math.round(f.gap))} m`, color: f.gap >= 0 ? '#4ade80' : '#f87171' },
  ]
  return (
    <div className="pointer-events-auto absolute inset-0 flex flex-col justify-between">
      <div className="bg-gradient-to-b from-black/85 to-transparent px-4 pb-10 pt-[max(0.75rem,env(safe-area-inset-top))]">
        <div className="mx-auto grid max-w-6xl grid-cols-3 gap-x-4 gap-y-2 pr-24 md:grid-cols-6">
          {values.map((v) => (
            <div key={v.label} className="min-w-0 text-center">
              <div className="truncate text-[11px] font-semibold uppercase tracking-wider text-white/60">{v.label}</div>
              <div className="truncate text-3xl font-semibold leading-tight tabular-nums text-white md:text-4xl" style={v.color ? { color: v.color } : undefined}>
                {v.value}
                {v.unit && <span className="ml-1 text-sm font-medium text-white/50">{v.unit}</span>}
              </div>
            </div>
          ))}
        </div>
      </div>
      <div className="relative">
        <Notices dev={dev} />
        <BottomBar kind={kind} workout={workout} dev={dev} phone={phone} overlay />
      </div>
    </div>
  )
}

// ───────────────────────────── Ansicht ─────────────────────────────

export function Running({ kind, workout, dev }: { kind: DeviceKind; workout: Workout; dev: DeviceLive }) {
  const phone = useIsPhone()
  const landscape = useLandscape()
  useWakeLock(dev.phase !== 'paused')
  const f = useFigures(kind, workout, dev)
  const toast = usePhaseToast(kind, workout, dev, f)
  const { hero, tiles } = useTiles(kind, dev, f, phone)
  const videoId = useVideoChoice((s) => s.ids[kind] ?? null)
  const showVideo = usePrefs((s) => s.showVideo)
  const withVideo = !phone && !!videoId && showVideo

  const race = f.cooldown ? (
    <CooldownPanel dev={dev} phone={phone} />
  ) : workout.assessment ? (
    <div className="flex items-center justify-center rounded-2xl border border-line bg-panel/80 p-3 text-center text-sm text-slate-300">
      {f.t < workout.steps[0].duration_s ? 'Warm-up – gleich beginnt der Test' : 'Normales Tempo halten – der Puls macht den Rest'}
    </div>
  ) : (
    <GhostRace
      compact
      kind={kind}
      gap={f.gap}
      distance={f.distance}
      spm={dev.current?.spm}
      speed={dev.current?.speed_kmh}
      finish={f.finish}
      paused={dev.phase === 'paused'}
    />
  )
  const phase = <PhaseCard kind={kind} workout={workout} f={f} phone={phone} />

  let body: ReactNode
  if (phone) {
    body = (
      <div className="flex h-full flex-col gap-2">
        {phase}
        <div className="grid grid-cols-4 gap-2">
          <div className="col-span-2">{hero}</div>
          {[2, 1, 0, 3, 4, 5].map((i) => tiles[i])}
        </div>
        <div className="mt-auto">{race}</div>
      </div>
    )
  } else if (withVideo) {
    body = landscape ? (
      <div className="grid h-full grid-cols-[1.7fr_1fr] gap-3">
        <div className="flex min-h-0 flex-col gap-3">
          <div className="min-h-0 flex-1">
            <TrainingVideo kind={kind} workout={workout} dev={dev} phone={phone} fill />
          </div>
          {race}
        </div>
        <div className="flex min-h-0 flex-col gap-3">
          {phase}
          <div className="grid min-h-0 flex-1 grid-cols-2 grid-rows-[1.3fr_1fr_1fr] gap-3 overflow-hidden">
            <div className="col-span-2 min-h-0">{hero}</div>
            {tiles.slice(0, 4)}
          </div>
        </div>
      </div>
    ) : (
      <div className="flex h-full flex-col gap-3">
        <div className="min-h-0 flex-1">
          <TrainingVideo kind={kind} workout={workout} dev={dev} phone={phone} fill />
        </div>
        {phase}
        <div className="grid grid-cols-4 gap-3">
          {hero}
          {tiles.slice(0, 3)}
        </div>
        {race}
      </div>
    )
  } else {
    body = landscape ? (
      <div className="grid h-full grid-cols-[1.35fr_1fr] gap-3">
        <div className="flex min-h-0 flex-col gap-3">
          <div className="min-h-0 flex-[1.3]">{hero}</div>
          <div className="grid min-h-0 flex-1 grid-cols-3 grid-rows-2 gap-3">{tiles}</div>
        </div>
        <div className="flex min-h-0 flex-col gap-3">
          {phase}
          <div className="min-h-0 flex-1">
            <Trend kind={kind} dev={dev} f={f} />
          </div>
          {race}
        </div>
      </div>
    ) : (
      <div className="flex h-full flex-col gap-3">
        {phase}
        <div className="min-h-0 flex-1">{hero}</div>
        <div className="grid grid-cols-3 gap-3">{tiles}</div>
        {race}
      </div>
    )
  }

  return (
    <div className="fixed inset-0 z-40 flex flex-col bg-ink">
      <Header kind={kind} workout={workout} dev={dev} phone={phone} />
      <main className="min-h-0 flex-1 overflow-hidden px-3 pb-2">{body}</main>
      <div className="relative">
        <Notices dev={dev} />
        <BottomBar kind={kind} workout={workout} dev={dev} phone={phone} />
      </div>
      <PhaseToast toast={toast} kind={kind} />
    </div>
  )
}
