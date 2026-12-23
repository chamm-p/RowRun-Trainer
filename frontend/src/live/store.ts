import { create } from 'zustand'
import { api } from '../auth/api'
import {
  ASSESS_TEST_S,
  ASSESS_WARMUP_S,
  cooldownStart,
  pctAt,
  planTime,
  plannedDistanceAdj,
  raceByDistance,
  scaleStep,
  rampedSpeed,
  stepAt,
  workoutDuration,
  type Adjust,
  type Workout,
} from '../data/workouts'
import { useHistory } from '../store/history'
import { usePlan } from '../store/plan'
import { useProfile } from '../store/profile'
import { useFeatures } from '../store/features'
import { useFitness } from '../store/fitness'
import { Analyzer } from './analysis'
import { kcalPerSecond, type Body } from './calories'
import { bridgeFor, deviceReady, freshReading, setDeviceSession, useDevices, type Reading } from './devices'
import { createSim, stepSim, type SimState } from './simulator'
import { announceBeep, countdownBeep } from './sound'
import {
  ANNOUNCE_S,
  CONTROL_OFF,
  clampTarget,
  sameTarget,
  sendTreadmill,
  wholeSpeedStep,
  type BeltTarget,
  type Control,
  type ControlMode,
  type TreadmillCommand,
} from './treadmill'
import type { DeviceKind, DeviceStatus, LiveSample, SaveResult, SessionSummary, Split } from './types'

export type Phase = 'idle' | 'countdown' | 'running' | 'paused' | 'finished'

export const ADJUST_STEP = 10 // Prozent je Tipp auf „leichter“/„härter“ (Laufen: ca. 1 km/h)
export const ADJUST_RANGE: [number, number] = [-30, 20]
export const COUNTDOWN_S = 5

export interface SaveState {
  state: 'idle' | 'saving' | 'saved' | 'error'
  result?: SaveResult
  error?: string
}

export interface DeviceLive {
  status: DeviceStatus
  phase: Phase
  workout: Workout | null
  current: LiveSample | null
  samples: LiveSample[]
  splits: Split[]
  adjust: Adjust[]
  summary: Omit<SessionSummary, 'id'> | null
  assessmentValid: boolean
  save: SaveState
  countdown: number | null // Sekunden bis zum Start
  control: Control // Laufbandsteuerung (nur MyRun)
  goalBase: number | null // Strecke am Ende des Warm-ups (Ziel „Distanz“ zählt ab hier)
  cooldownAt: number | null // Trainingszeit, ab der das Auslaufen läuft (Hauptteil geschafft)
  beltWait: boolean // Laufband läuft noch an: Zeit, Ghost und Plan stehen, bis das Band Tempo meldet
}

interface LiveStore {
  devices: Record<DeviceKind, DeviceLive>
  simSpeed: number // Zeitraffer für die Simulation (1 = Echtzeit)
  setSimSpeed: (n: number) => void
  start: (kind: DeviceKind, workout: Workout, opts?: { control?: ControlMode; countdown?: boolean; demo?: boolean; noPulse?: boolean }) => void
  pause: (kind: DeviceKind) => void
  resume: (kind: DeviceKind) => void
  stop: (kind: DeviceKind) => void
  reset: (kind: DeviceKind) => void
  adjustLevel: (kind: DeviceKind, delta: number) => void
  retrySave: (kind: DeviceKind) => void
  setControlMode: (kind: DeviceKind, mode: ControlMode) => void
  /** whole: Tempo auf den nächsten ganzen km/h-Wert in Richtung von dSpeed */
  nudgeBelt: (kind: DeviceKind, dSpeed: number, dIncline: number, whole?: boolean) => void
  stopBelt: (kind: DeviceKind) => void
}

const TICK_MS = 500
const MAX_SAMPLES = 1600
const SPLIT_M: Record<DeviceKind, number> = { pm5: 500, myrun: 1000 }
const MIN_TEST_S = 240 // so viel vom 5-min-Test muss gelaufen sein

type Source = 'bridge' | 'sim'

interface Acc {
  source: Source // echte Daten von der Bridge oder Simulation
  sim: SimState
  t: number // Trainingszeit mit Bridge (ohne Pausen)
  dist: number // Distanz seit Start (Bridge)
  lastDist: number | null // letzter Zählerstand des Geräts, null = neu aufsetzen
  cal: number
  startedAt: string
  hrSum: number
  hrN: number
  hrMax: number
  wattSum: number
  inclineSum: number
  n: number
  splitStartDist: number
  splitStartT: number
  splitHrSum: number
  splitHrN: number
  splitWattSum: number
  splitN: number
  goalBase: number | null
  /** Abstand, als der Plan im Ziel war (negativ = dahinter); null, solange er unterwegs ist */
  ghostGap: number | null
  cooldownAt: number | null
  analyzer: Analyzer
}

const accs: Partial<Record<DeviceKind, Acc>> = {}
const BELT_MOVING_KMH = 0.3 // ab diesem gemeldeten Tempo läuft das Band
const timers: Partial<Record<DeviceKind, ReturnType<typeof setInterval>>> = {}
const payloads: Partial<Record<DeviceKind, Record<string, unknown>>> = {}
const sources: Partial<Record<DeviceKind, Source>> = {}

function newAcc(source: Source, kind: DeviceKind): Acc {
  const p = useProfile.getState().profile
  return {
    cooldownAt: null,
    analyzer: new Analyzer(kind, p?.max_hr_effective ?? 185, p?.resting_hr_effective ?? 60),
    source,
    sim: createSim(),
    t: 0,
    dist: 0,
    lastDist: null,
    cal: 0,
    startedAt: new Date().toISOString(),
    hrSum: 0, hrN: 0, hrMax: 0, wattSum: 0, inclineSum: 0, n: 0,
    splitStartDist: 0, splitStartT: 0, splitHrSum: 0, splitHrN: 0, splitWattSum: 0, splitN: 0,
    goalBase: null,
    ghostGap: null,
  }
}

function initialDevice(kind: DeviceKind): DeviceLive {
  return {
    status: { kind, bridge: kind === 'pm5' ? 'zulu-rower' : 'zulu-runner', state: 'offline', simulated: true },
    phase: 'idle',
    workout: null,
    current: null,
    samples: [],
    splits: [],
    adjust: [],
    summary: null,
    assessmentValid: false,
    save: { state: 'idle' },
    countdown: null,
    control: CONTROL_OFF,
    goalBase: null,
    cooldownAt: null,
    beltWait: false,
  }
}

function clearTimer(kind: DeviceKind) {
  const t = timers[kind]
  if (t) clearInterval(t)
  delete timers[kind]
}

const countdowns: Partial<Record<DeviceKind, ReturnType<typeof setInterval>>> = {}

function clearCountdown(kind: DeviceKind) {
  const t = countdowns[kind]
  if (t) clearInterval(t)
  delete countdowns[kind]
}

function body(): Body | null {
  const p = useProfile.getState().profile
  if (!p) return null
  return { weight_kg: p.weight_kg, age: p.birth_year ? new Date().getFullYear() - p.birth_year : null, sex: p.sex }
}

const maxSpeed = () => useProfile.getState().profile?.max_speed_kmh ?? 16

/** Laufbandsteuerung zum Start: Plan-Einheit Automatik, sonst Manuell; aus, wenn der Admin sie abschaltet. */
export function controlFor(w: Workout, canControl: boolean): ControlMode {
  if (w.kind !== 'myrun' || !canControl || !useFeatures.getState().treadmillControl) return 'off'
  return w.planSessionId ? 'auto' : 'manual'
}

/** Vorgabe des Plans zur Zeit t (mit Stufe), auf die Grenzen des Laufbands begrenzt. */
export function planTarget(w: Workout, t: number, adj: Adjust[], realT = t): BeltTarget {
  const pos = stepAt(w, Math.min(t, workoutDuration(w) - 0.1))
  const step = { ...pos.step, speed_kmh: rampedSpeed(pos.step, pos.elapsed) }
  const s = scaleStep('myrun', step, pctAt(adj, realT))
  return clampTarget({ speed: s.speed_kmh ?? 8, incline: s.incline_pct ?? 0 }, maxSpeed())
}

/** Automatik: Änderungen 3 s vorher ankündigen, dann übernehmen. */
function autoControl(
  c: Control,
  w: Workout,
  t: number,
  cooldownAt: number | null,
  adj: Adjust[],
  quiet: boolean,
  send: (cmd: TreadmillCommand) => void,
): Control {
  // Anstieg im Warm-up: kleine Schritte sofort übernehmen, ohne Ankündigung
  const now = stepAt(w, planTime(w, t, cooldownAt))
  if (now.step.ramp_s && now.elapsed < now.step.ramp_s + 1) {
    const target = planTarget(w, planTime(w, t, cooldownAt), adj, t)
    if (sameTarget(target, c.target) && !c.pending) return c
    send({ type: 'set', ...target })
    return { ...c, target, pending: null }
  }
  // Blick 3 s voraus: So greift die Änderung genau zum Abschnittswechsel.
  const want = planTarget(w, planTime(w, t + ANNOUNCE_S, cooldownAt), adj, t)
  if (c.pending && t >= c.pending.at) {
    const { at: _at, ...target } = c.pending
    send({ type: 'set', ...target })
    return { ...c, target, pending: null }
  }
  if (sameTarget(want, c.target)) return c.pending ? { ...c, pending: null } : c
  if (!c.pending) {
    if (!quiet) announceBeep(want.speed > (c.target?.speed ?? 0) || want.incline > (c.target?.incline ?? 0))
    return { ...c, pending: { ...want, at: t + ANNOUNCE_S } }
  }
  if (!sameTarget(want, c.pending)) return { ...c, pending: { ...want, at: c.pending.at } }
  return c
}

const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : undefined)

/** Mittelwerte nur über die Testminuten (nach dem Einrollen). */
function testAverages(kind: DeviceKind, samples: LiveSample[]) {
  const test = samples.filter((s) => s.t > ASSESS_WARMUP_S && s.t <= ASSESS_WARMUP_S + ASSESS_TEST_S)
  const hr = avg(test.map((s) => s.hr).filter((h): h is number => h != null))
  const span = test.length ? test[test.length - 1].t - test[0].t : 0
  return {
    span,
    test_avg_hr: hr,
    ...(kind === 'pm5'
      ? { test_avg_watts: avg(test.map((s) => s.watts ?? 0)) }
      : {
          test_avg_speed_kmh: avg(test.map((s) => s.speed_kmh ?? 0)),
          test_avg_incline_pct: avg(test.map((s) => s.incline_pct ?? 0)),
        }),
  }
}

export const useLive = create<LiveStore>((set, get) => {
  const patch = (kind: DeviceKind, p: Partial<DeviceLive>) =>
    set((s) => ({ devices: { ...s.devices, [kind]: { ...s.devices[kind], ...p } } }))

  /** Befehl ans Laufband: mit Bridge über das Backend, sonst folgt der Simulator direkt. */
  const belt = (cmd: TreadmillCommand) => {
    sendTreadmill(cmd)
    if (sources.myrun !== 'bridge') return
    const setError = (error: string | null) => {
      const c = get().devices.myrun.control
      if ((c.error ?? null) !== error) patch('myrun', { control: { ...c, error } })
    }
    api('/api/devices/myrun/cmd', { body: cmd })
      .then(() => setError(null))
      .catch((e) => setError((e as Error).message))
  }

  const send = async (kind: DeviceKind) => {
    const body = payloads[kind]
    if (!body) return
    patch(kind, { save: { state: 'saving' } })
    try {
      const result = await api<SaveResult>('/api/sessions', { body })
      useHistory.getState().add(result.session)
      useFitness.getState().load().catch(() => {})
      patch(kind, { save: { state: 'saved', result } })
      delete payloads[kind]
      if (result.session.plan_session_id || result.assessment) usePlan.getState().load().catch(() => {})
      if (result.assessment) useProfile.getState().load().catch(() => {})
    } catch (e) {
      patch(kind, { save: { state: 'error', error: (e as Error).message } })
    }
  }

  const finish = (kind: DeviceKind) => {
    clearTimer(kind)
    const dev = get().devices[kind]
    if (dev.control.mode !== 'off') belt({ type: 'stop' }) // Ende der Einheit: Band anhalten
    if (sources[kind] === 'bridge') setDeviceSession(kind, false)
    const acc = accs[kind]
    const w = dev.workout
    const cur = dev.current
    let summary: DeviceLive['summary'] = null
    let assessmentValid = false
    if (acc && w && cur && cur.t >= 10 && cur.distance_m >= 10) {
      const adjustPct = dev.adjust.length ? dev.adjust[dev.adjust.length - 1].pct : 0
      summary = {
        kind,
        workout_id: w.id,
        title: w.title,
        started_at: acc.startedAt,
        duration_s: Math.round(cur.t),
        distance_m: Math.round(cur.distance_m),
        avg_hr: acc.hrN ? Math.round(acc.hrSum / acc.hrN) : null,
        max_hr: acc.hrN ? acc.hrMax : null,
        calories: Math.round(cur.calories),
        ghost_gap_m: w.assessment ? null : Math.round(acc.ghostGap ?? cur.distance_m - plannedDistanceAdj(w, cur.t, dev.adjust)),
        level_adjust_pct: adjustPct,
        category: w.category ?? null,
        plan_session_id: w.planSessionId ?? null,
        part: w.part ?? null,
        ...(kind === 'pm5'
          ? {
              avg_pace_s_per_500m: (cur.t * 500) / cur.distance_m,
              avg_watts: Math.round(acc.wattSum / Math.max(1, acc.n)),
            }
          : {
              avg_speed_kmh: (cur.distance_m / cur.t) * 3.6,
              avg_incline_pct: Math.round((acc.inclineSum / Math.max(1, acc.n)) * 10) / 10,
            }),
      }
      let extra: Record<string, unknown> = {}
      if (w.assessment) {
        const t = testAverages(kind, dev.samples)
        assessmentValid = t.span >= MIN_TEST_S && t.test_avg_hr != null
        if (assessmentValid) {
          const { span: _span, ...values } = t
          extra = { is_assessment: true, ...values }
        }
      }
      const { series, analysis } = acc.analyzer.result()
      summary = { ...summary, analysis, series }
      payloads[kind] = { ...summary, ...extra }
    }
    patch(kind, { phase: 'finished', summary, assessmentValid, status: { ...dev.status, state: 'offline' } })
    if (summary) send(kind)
  }

  const tick = (kind: DeviceKind) => {
    const dev = get().devices[kind]
    const acc = accs[kind]
    const w = dev.workout
    if (!acc || !w || dev.phase !== 'running') return
    const total = workoutDuration(w)
    const splitLen = SPLIT_M[kind]
    let sample = dev.current
    let splits = dev.splits
    const fresh: LiveSample[] = []
    let control = dev.control
    const b = body()
    const dt = TICK_MS / 1000
    const warmEnd = w.steps[0]?.warmup ? w.steps[0].duration_s : 0
    // Hauptteil geschafft, wenn man selbst im Ziel ist (spätestens nach doppelter Planzeit);
    // Ziel Strecke zählt ab dem Ende des Warm-ups. Danach 2 min Auslaufen, dann ist Schluss.
    const mainEnd = cooldownStart(w) ?? total
    const cooldownLen = total - mainEnd
    const race = raceByDistance(w)
    const finishLine = race && !w.goalDistance_m ? plannedDistanceAdj(w, mainEnd, dev.adjust) : 0
    const mainDone = (s: LiveSample) =>
      w.goalDistance_m
        ? (acc.goalBase != null && s.distance_m - acc.goalBase >= w.goalDistance_m) || s.t >= mainEnd * 2
        : finishLine
          ? s.distance_m >= finishLine || s.t >= mainEnd * 2
          : s.t >= mainEnd
    const isDone = (s: LiveSample) =>
      cooldownLen > 0 ? acc.cooldownAt != null && s.t - acc.cooldownAt >= cooldownLen : mainDone(s)

    const record = (sample: LiveSample) => {
      fresh.push(sample)
      if (acc.goalBase == null && sample.t >= warmEnd) acc.goalBase = sample.distance_m
      if (acc.cooldownAt == null && acc.ghostGap == null && sample.t >= mainEnd && race) {
        // Der Plan ist im Ziel, man selbst noch nicht: Rückstand festhalten
        const line = w.goalDistance_m ? (acc.goalBase ?? 0) + w.goalDistance_m : finishLine
        acc.ghostGap = sample.distance_m - line
      }
      if (cooldownLen > 0 && acc.cooldownAt == null && mainDone(sample)) {
        acc.cooldownAt = sample.t
        // Vor dem Plan im Ziel: Vorsprung festhalten
        if (acc.ghostGap == null && race) acc.ghostGap = sample.distance_m - plannedDistanceAdj(w, sample.t, dev.adjust)
      }
      const pos = stepAt(w, planTime(w, sample.t, acc.cooldownAt))
      acc.analyzer.add(sample, pos.step, pos.index, pos.step.hr_max ?? w.hrMax)
      if (sample.hr != null) {
        acc.hrSum += sample.hr
        acc.hrN++
        acc.hrMax = Math.max(acc.hrMax, sample.hr)
        acc.splitHrSum += sample.hr
        acc.splitHrN++
      }
      acc.wattSum += sample.watts ?? 0
      acc.inclineSum += sample.incline_pct ?? 0
      acc.n++
      acc.splitWattSum += sample.watts ?? 0
      acc.splitN++
      if (sample.distance_m - acc.splitStartDist >= splitLen) {
        const time = sample.t - acc.splitStartT
        splits = [
          ...splits,
          {
            index: splits.length + 1,
            distance_m: splitLen,
            time_s: time,
            avg_hr: acc.splitHrN ? Math.round(acc.splitHrSum / acc.splitHrN) : null,
            ...(kind === 'pm5'
              ? { pace_s_per_500m: (time * 500) / splitLen, watts: Math.round(acc.splitWattSum / Math.max(1, acc.splitN)) }
              : { pace_s_per_km: (time * 1000) / splitLen }),
          },
        ]
        acc.splitStartDist += splitLen
        acc.splitStartT = sample.t
        acc.splitHrSum = acc.splitHrN = acc.splitWattSum = acc.splitN = 0
      }
    }

    if (acc.source === 'bridge' && dev.beltWait) {
      // Band läuft an (dauert 5–10 s): erst zählen, wenn es Tempo meldet.
      const r = freshReading(kind)
      if ((r?.speed_kmh ?? 0) < BELT_MOVING_KMH) {
        if (r?.distance_m != null) acc.lastDist = r.distance_m // Zählerstand mitführen, nichts anrechnen
        return
      }
      patch(kind, { beltWait: false })
    }
    if (acc.source === 'bridge') {
      // Echte Werte: Zeit führt die App (pausierbar), Distanz kommt als Zählerstand vom Gerät.
      acc.t += dt
      if (control.mode === 'auto') control = autoControl(control, w, acc.t, acc.cooldownAt, dev.adjust, false, belt)
      const r = freshReading(kind)
      if (r?.distance_m != null) {
        const d = r.distance_m
        // Zähler springt zurück (neues Workout am PM5, Band neu gestartet): neu aufsetzen.
        const delta = acc.lastDist != null && d >= acc.lastDist ? d - acc.lastDist : 0
        if (delta < 60) acc.dist += delta // unplausible Sprünge ignorieren
        acc.lastDist = d
      }
      const hr = r?.hr ?? null
      const work = kind === 'pm5'
        ? { watts: r?.watts ?? 0 }
        : { speed_kmh: r?.speed_kmh ?? 0, incline_pct: r?.incline_pct ?? 0 }
      if (r) acc.cal += kcalPerSecond(kind, b, hr, work) * dt
      sample = {
        t: acc.t,
        distance_m: acc.dist,
        hr,
        calories: acc.cal,
        stale: !r,
        ...(kind === 'pm5'
          ? { pace_s_per_500m: r?.pace_s_per_500m, watts: r?.watts ?? 0, spm: r?.spm ?? 0 }
          : {
              speed_kmh: r?.speed_kmh ?? 0,
              pace_s_per_km: r?.pace_s_per_km ?? 0,
              incline_pct: r?.incline_pct ?? 0,
            }),
      }
      record(sample)
    } else {
      for (let i = 0; i < get().simSpeed; i++) {
        if (control.mode === 'auto') {
          const before = control.pending
          control = autoControl(control, w, acc.sim.t, acc.cooldownAt, dev.adjust, i > 0, belt)
          if (i > 0 && !before && control.pending) announceBeep(true) // im Zeitraffer trotzdem ankündigen
        }
        sample = stepSim(kind, w, acc.sim, dt, dev.adjust, {
          belt: control.mode !== 'off' ? control.target : null,
          body: b,
          cooldownAt: acc.cooldownAt,
        })
        record(sample)
        if (isDone(sample)) break
      }
    }

    patch(kind, {
      current: sample,
      samples: [...dev.samples, ...fresh].slice(-MAX_SAMPLES),
      splits,
      control,
      goalBase: acc.goalBase,
      cooldownAt: acc.cooldownAt,
    })
    if (sample && isDone(sample)) finish(kind)
  }

  const run = (kind: DeviceKind) => {
    clearTimer(kind)
    timers[kind] = setInterval(() => tick(kind), TICK_MS)
  }

  return {
    devices: { pm5: initialDevice('pm5'), myrun: initialDevice('myrun') },
    simSpeed: 1,
    setSimSpeed: (n) => set({ simSpeed: n }),
    start: (kind, workout, opts) => {
      // Simuliert wird nur auf ausdrücklichen Wunsch (demo). Ohne Verbindung startet nichts.
      const real = !opts?.demo
      if (real && !deviceReady(kind)) return
      clearTimer(kind)
      clearCountdown(kind)
      delete accs[kind]
      delete payloads[kind]
      const dev = get().devices[kind]
      sources[kind] = real ? 'bridge' : 'sim'
      if (real) setDeviceSession(kind, !opts?.noPulse) // läuft die Uhr schon, ändert das nichts
      // Mit echter Bridge nur steuern, wenn das Laufband es kann.
      const canControl = !real || !!bridgeFor(kind)?.control
      const mode: ControlMode = kind === 'myrun' && canControl ? (opts?.control ?? 'off') : 'off'
      const control: Control = mode === 'off' ? CONTROL_OFF : { mode, target: planTarget(workout, 0, []), pending: null }
      patch(kind, {
        ...initialDevice(kind),
        phase: 'countdown',
        countdown: COUNTDOWN_S,
        workout,
        control,
        status: { ...dev.status, bridge: bridgeFor(kind)?.bridge ?? dev.status.bridge, state: 'active', simulated: !real },
      })
      const begin = () => {
        clearCountdown(kind)
        accs[kind] = newAcc(sources[kind] ?? 'sim', kind) // Startzeit erst nach dem Countdown
        const c = get().devices[kind].control
        if (c.mode !== 'off' && c.target) belt({ type: 'set', ...c.target })
        patch(kind, { phase: 'running', countdown: null, beltWait: kind === 'myrun' && sources[kind] === 'bridge' })
        run(kind)
      }
      // Am Laufband gestartet: Das Band läuft schon, kein Countdown.
      if (opts?.countdown === false) return begin()
      countdownBeep(COUNTDOWN_S)
      countdowns[kind] = setInterval(() => {
        const n = (get().devices[kind].countdown ?? 1) - 1
        countdownBeep(n)
        if (n > 0) {
          patch(kind, { countdown: n })
          return
        }
        begin()
      }, 1000)
    },
    pause: (kind) => {
      clearTimer(kind)
      if (get().devices[kind].control.mode !== 'off') belt({ type: 'stop' })
      patch(kind, { phase: 'paused' })
    },
    resume: (kind) => {
      const c = get().devices[kind].control
      if (c.error) patch(kind, { control: { ...c, error: null } })
      if (c.mode !== 'off' && c.target) belt({ type: 'set', ...c.target })
      const acc = accs[kind]
      if (acc) acc.lastDist = null // Weg während der Pause nicht mitzählen
      // Das Band muss nach der Pause wieder anlaufen
      patch(kind, { phase: 'running', beltWait: kind === 'myrun' && acc?.source === 'bridge' })
      run(kind)
    },
    stop: (kind) => {
      clearCountdown(kind)
      finish(kind)
    },
    reset: (kind) => {
      clearTimer(kind)
      clearCountdown(kind)
      if (get().devices[kind].control.mode !== 'off') belt({ type: 'stop' })
      if (sources[kind] === 'bridge' && get().devices[kind].phase !== 'finished') setDeviceSession(kind, false)
      delete accs[kind]
      delete payloads[kind]
      patch(kind, initialDevice(kind))
    },
    setControlMode: (kind, mode) => {
      if (kind !== 'myrun') return
      const dev = get().devices[kind]
      if (mode === 'off') {
        patch(kind, { control: CONTROL_OFF })
        return
      }
      // Beim Einschalten mitten im Lauf vom aktuellen Bandwert ausgehen, nicht springen.
      const cur = dev.current
      const fromBelt =
        cur?.speed_kmh != null ? clampTarget({ speed: cur.speed_kmh, incline: cur.incline_pct ?? 0 }, maxSpeed()) : null
      const target =
        dev.control.target ?? fromBelt ?? (dev.workout ? planTarget(dev.workout, cur?.t ?? 0, dev.adjust) : null)
      patch(kind, { control: { mode, target, pending: null } })
    },
    nudgeBelt: (kind, dSpeed, dIncline, whole = false) => {
      if (kind !== 'myrun') return
      const dev = get().devices[kind]
      if (dev.phase === 'finished' || dev.phase === 'idle') return
      const cur = dev.current
      const base: BeltTarget = dev.control.target ??
        (cur?.speed_kmh != null
          ? { speed: cur.speed_kmh, incline: cur.incline_pct ?? 0 }
          : dev.workout
            ? planTarget(dev.workout, 0, dev.adjust)
            : { speed: 6, incline: 1 })
      const speed = whole && dSpeed !== 0 ? wholeSpeedStep(base.speed, dSpeed > 0 ? 1 : -1) : base.speed + dSpeed
      const target = clampTarget({ speed, incline: base.incline + dIncline }, maxSpeed())
      if (dev.phase === 'running') belt({ type: 'set', ...target })
      // Eingriff von Hand schaltet die Automatik ab
      patch(kind, { control: { mode: 'manual', target, pending: null } })
    },
    stopBelt: (kind) => {
      belt({ type: 'stop' })
      get().stop(kind)
    },
    adjustLevel: (kind, delta) => {
      const dev = get().devices[kind]
      const t = dev.current?.t ?? 0
      const cur = dev.adjust.length ? dev.adjust[dev.adjust.length - 1].pct : 0
      const pct = Math.max(ADJUST_RANGE[0], Math.min(ADJUST_RANGE[1], cur + delta))
      if (pct === cur) return
      patch(kind, { adjust: [...dev.adjust, { t, pct }] })
    },
    retrySave: (kind) => {
      send(kind)
    },
  }
})

// ───────────── Start, Pause und Ende am Laufband selbst ─────────────
// Die Bridge meldet, ob das Band läuft (belt_state). Läuft eine Einheit mit echtem Laufband:
//   Pause oder Stopp am Gerät (zurück auf Grün) → Einheit pausieren, beendet wird nur in der App,
//   Start am Gerät während der Pause → fortsetzen. Den Start aus dem Stand übernimmt PreStart.
// Eigene Stopps der App (Pause, Ende) ändern die Phase vorher und lösen hier nichts aus.

let beltPrev: Reading['belt_state']
useDevices.subscribe((s) => {
  const state = s.live.myrun?.belt_state
  if (!state || state === beltPrev) return // fehlt = gerade neu verbunden, letzten Stand behalten
  const prev = beltPrev
  beltPrev = state
  if (sources.myrun !== 'bridge') return
  const live = useLive.getState()
  const dev = live.devices.myrun
  if (dev.phase === 'running' && prev === 'running' && (state === 'idle' || state === 'paused')) {
    // Stopp oder Pause am Gerät: Einheit nur pausieren. Beendet wird sie bewusst in der App.
    live.pause('myrun')
    const c = useLive.getState().devices.myrun.control
    const text =
      state === 'idle'
        ? 'Am Laufband gestoppt – Start am Laufband oder „Fortsetzen“ läuft weiter, „Beenden“ schließt ab'
        : 'Am Laufband pausiert – Start am Laufband oder „Fortsetzen“ tippen'
    useLive.setState((st) => ({
      devices: { ...st.devices, myrun: { ...st.devices.myrun, control: { ...c, error: text } } },
    }))
  } else if (dev.phase === 'paused' && state === 'running') {
    live.resume('myrun')
  }
})

// ───────────── Hebel am Laufband ─────────────
// Verstellt man Tempo oder Steigung am Gerät, übernimmt die Bridge den Wert (über dem Höchsttempo
// fährt sie zurück) und meldet ihn. Die App übernimmt ihn ebenfalls und schaltet die Automatik ab –
// wie bei einem Tipp auf Plus oder Minus in der App.
let leverPrev: number | undefined
useDevices.subscribe((s) => {
  const lever = s.live.myrun?.lever
  if (!lever || lever.n === leverPrev) return
  const first = leverPrev === undefined
  leverPrev = lever.n
  if (first || sources.myrun !== 'bridge') return // alte Meldung nach dem Verbinden
  const dev = useLive.getState().devices.myrun
  if (dev.phase !== 'running' || dev.control.mode === 'off') return
  const auto = dev.control.mode === 'auto'
  useLive.setState((st) => ({
    devices: {
      ...st.devices,
      myrun: {
        ...st.devices.myrun,
        control: {
          mode: 'manual',
          target: { speed: lever.speed, incline: lever.incline },
          pending: null,
          error: auto ? 'Am Laufband per Hebel verstellt – Automatik aus, Plus/Minus und Hebel gehen weiter' : null,
        },
      },
    },
  }))
})
