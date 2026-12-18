import { create } from 'zustand'
import { plannedDistance, workoutById, workoutDuration } from '../data/workouts'
import { useHistory } from '../store/history'
import { createSim, stepSim, type SimState } from './simulator'
import type { DeviceKind, DeviceStatus, LiveSample, SessionSummary, Split } from './types'

export type Phase = 'idle' | 'running' | 'paused' | 'finished'

export interface DeviceLive {
  status: DeviceStatus
  phase: Phase
  workoutId: string | null
  current: LiveSample | null
  samples: LiveSample[]
  splits: Split[]
  summary: SessionSummary | null
}

interface LiveStore {
  devices: Record<DeviceKind, DeviceLive>
  simSpeed: number // Zeitraffer für die Simulation (1 = Echtzeit)
  setSimSpeed: (n: number) => void
  start: (kind: DeviceKind, workoutId: string) => void
  pause: (kind: DeviceKind) => void
  resume: (kind: DeviceKind) => void
  stop: (kind: DeviceKind) => void
  reset: (kind: DeviceKind) => void
}

const TICK_MS = 500
const MAX_SAMPLES = 1200
const SPLIT_M: Record<DeviceKind, number> = { pm5: 500, myrun: 1000 }

interface Acc {
  sim: SimState
  startedAt: string
  hrSum: number
  hrN: number
  hrMax: number
  wattSum: number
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

function newAcc(): Acc {
  return {
    sim: createSim(),
    startedAt: new Date().toISOString(),
    hrSum: 0, hrN: 0, hrMax: 0, wattSum: 0, n: 0,
    splitStartDist: 0, splitStartT: 0, splitHrSum: 0, splitHrN: 0, splitWattSum: 0, splitN: 0,
  }
}

function initialDevice(kind: DeviceKind): DeviceLive {
  return {
    status: { kind, bridge: kind === 'pm5' ? 'zulu-rower' : 'zulu-runner', state: 'offline', simulated: true },
    phase: 'idle',
    workoutId: null,
    current: null,
    samples: [],
    splits: [],
    summary: null,
  }
}

function clearTimer(kind: DeviceKind) {
  const t = timers[kind]
  if (t) clearInterval(t)
  delete timers[kind]
}

const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`

export const useLive = create<LiveStore>((set, get) => {
  const patch = (kind: DeviceKind, p: Partial<DeviceLive>) =>
    set((s) => ({ devices: { ...s.devices, [kind]: { ...s.devices[kind], ...p } } }))

  const finish = (kind: DeviceKind) => {
    clearTimer(kind)
    const dev = get().devices[kind]
    const acc = accs[kind]
    const w = workoutById(dev.workoutId)
    const cur = dev.current
    let summary: SessionSummary | null = null
    if (acc && w && cur && cur.t >= 10 && cur.distance_m >= 10) {
      summary = {
        id: newId(),
        kind,
        workoutId: w.id,
        title: w.title,
        startedAt: acc.startedAt,
        duration_s: Math.round(cur.t),
        distance_m: Math.round(cur.distance_m),
        avg_hr: acc.hrN ? Math.round(acc.hrSum / acc.hrN) : null,
        max_hr: acc.hrN ? acc.hrMax : null,
        calories: Math.round(cur.calories),
        ghost_gap_m: Math.round(cur.distance_m - plannedDistance(w, cur.t)),
        ...(kind === 'pm5'
          ? { avg_pace_s_per_500m: (cur.t * 500) / cur.distance_m, avg_watts: Math.round(acc.wattSum / Math.max(1, acc.n)) }
          : { avg_speed_kmh: (cur.distance_m / cur.t) * 3.6 }),
      }
      useHistory.getState().add(summary)
    }
    patch(kind, { phase: 'finished', summary, status: { ...dev.status, state: 'offline' } })
  }

  const tick = (kind: DeviceKind) => {
    const dev = get().devices[kind]
    const acc = accs[kind]
    const w = workoutById(dev.workoutId)
    if (!acc || !w || dev.phase !== 'running') return
    const total = workoutDuration(w)
    const splitLen = SPLIT_M[kind]
    let sample = dev.current
    let splits = dev.splits
    const fresh: LiveSample[] = []

    for (let i = 0; i < get().simSpeed; i++) {
      sample = stepSim(kind, w, acc.sim, TICK_MS / 1000)
      fresh.push(sample)
      if (sample.hr != null) {
        acc.hrSum += sample.hr
        acc.hrN++
        acc.hrMax = Math.max(acc.hrMax, sample.hr)
        acc.splitHrSum += sample.hr
        acc.splitHrN++
      }
      acc.wattSum += sample.watts ?? 0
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
    start: (kind, workoutId) => {
      accs[kind] = newAcc()
      const dev = get().devices[kind]
      patch(kind, {
        ...initialDevice(kind),
        phase: 'running',
        workoutId,
        status: { ...dev.status, state: 'active' },
      })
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
      patch(kind, initialDevice(kind))
    },
  }
})
