import { create } from 'zustand'
import { api } from '../auth/api'
import { ASSESS_WARMUP_S, plannedDistanceAdj, workoutDuration, type Adjust, type Workout } from '../data/workouts'
import { useHistory } from '../store/history'
import { usePlan } from '../store/plan'
import { useProfile } from '../store/profile'
import { createSim, stepSim, type SimState } from './simulator'
import type { DeviceKind, DeviceStatus, LiveSample, SaveResult, SessionSummary, Split } from './types'

export type Phase = 'idle' | 'running' | 'paused' | 'finished'

export const ADJUST_STEP = 5 // Prozent je Tipp auf „leichter“/„härter“
export const ADJUST_RANGE: [number, number] = [-20, 15]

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
}

interface LiveStore {
  devices: Record<DeviceKind, DeviceLive>
  simSpeed: number // Zeitraffer für die Simulation (1 = Echtzeit)
  setSimSpeed: (n: number) => void
  start: (kind: DeviceKind, workout: Workout) => void
  pause: (kind: DeviceKind) => void
  resume: (kind: DeviceKind) => void
  stop: (kind: DeviceKind) => void
  reset: (kind: DeviceKind) => void
  adjustLevel: (kind: DeviceKind, delta: number) => void
  retrySave: (kind: DeviceKind) => void
}

const TICK_MS = 500
const MAX_SAMPLES = 1600
const SPLIT_M: Record<DeviceKind, number> = { pm5: 500, myrun: 1000 }
const MIN_TEST_S = 240 // so viel vom 5-min-Test muss gelaufen sein

interface Acc {
  sim: SimState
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
}

const accs: Partial<Record<DeviceKind, Acc>> = {}
const timers: Partial<Record<DeviceKind, ReturnType<typeof setInterval>>> = {}
const payloads: Partial<Record<DeviceKind, Record<string, unknown>>> = {}

function newAcc(): Acc {
  return {
    sim: createSim(),
    startedAt: new Date().toISOString(),
    hrSum: 0, hrN: 0, hrMax: 0, wattSum: 0, inclineSum: 0, n: 0,
    splitStartDist: 0, splitStartT: 0, splitHrSum: 0, splitHrN: 0, splitWattSum: 0, splitN: 0,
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
  }
}

function clearTimer(kind: DeviceKind) {
  const t = timers[kind]
  if (t) clearInterval(t)
  delete timers[kind]
}

const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : undefined)

/** Mittelwerte nur über die Testminuten (nach dem Einrollen). */
function testAverages(kind: DeviceKind, samples: LiveSample[]) {
  const test = samples.filter((s) => s.t > ASSESS_WARMUP_S)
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

  const send = async (kind: DeviceKind) => {
    const body = payloads[kind]
    if (!body) return
    patch(kind, { save: { state: 'saving' } })
    try {
      const result = await api<SaveResult>('/api/sessions', { body })
      useHistory.getState().add(result.session)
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
        ghost_gap_m: w.assessment ? null : Math.round(cur.distance_m - plannedDistanceAdj(w, cur.t, dev.adjust)),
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

    for (let i = 0; i < get().simSpeed; i++) {
      sample = stepSim(kind, w, acc.sim, TICK_MS / 1000, dev.adjust)
      fresh.push(sample)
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
      if (sample.t >= total) break
    }

    patch(kind, { current: sample, samples: [...dev.samples, ...fresh].slice(-MAX_SAMPLES), splits })
    if (sample && sample.t >= total) finish(kind)
  }

  const run = (kind: DeviceKind) => {
    clearTimer(kind)
    timers[kind] = setInterval(() => tick(kind), TICK_MS)
  }

  return {
    devices: { pm5: initialDevice('pm5'), myrun: initialDevice('myrun') },
    simSpeed: 1,
    setSimSpeed: (n) => set({ simSpeed: n }),
    start: (kind, workout) => {
      accs[kind] = newAcc()
      delete payloads[kind]
      const dev = get().devices[kind]
      patch(kind, { ...initialDevice(kind), phase: 'running', workout, status: { ...dev.status, state: 'active' } })
      run(kind)
    },
    pause: (kind) => {
      clearTimer(kind)
      patch(kind, { phase: 'paused' })
    },
    resume: (kind) => {
      patch(kind, { phase: 'running' })
      run(kind)
    },
    stop: (kind) => finish(kind),
    reset: (kind) => {
      clearTimer(kind)
      delete accs[kind]
      delete payloads[kind]
      patch(kind, initialDevice(kind))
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
