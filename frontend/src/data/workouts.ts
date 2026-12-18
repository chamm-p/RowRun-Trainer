import type { DeviceKind } from '../live/types'

export interface Step {
  label: string
  duration_s: number
  pace_s_per_500m?: number // Rudern
  spm?: number // Rudern
  speed_kmh?: number // Laufen
}

export type Intensity = 'locker' | 'mittel' | 'hart'

export interface Workout {
  id: string
  kind: DeviceKind
  title: string
  subtitle: string
  intensity: Intensity
  steps: Step[]
}

const min = (m: number) => m * 60

function repeat(n: number, block: Step[]): Step[] {
  return Array.from({ length: n }, (_, i) => block.map((s) => ({ ...s, label: `${s.label} ${i + 1}/${n}` }))).flat()
}

export const WORKOUTS: Workout[] = [
  {
    id: 'row-free',
    kind: 'pm5',
    title: 'Freies Rudern',
    subtitle: 'Ohne Vorgabe – der Geist rudert 2:10 /500 m',
    intensity: 'locker',
    steps: [{ label: 'Frei', duration_s: min(60), pace_s_per_500m: 130, spm: 22 }],
  },
  {
    id: 'row-ut2',
    kind: 'pm5',
    title: 'Grundlage 30 min',
    subtitle: 'Gleichmäßig 2:12 /500 m bei 20 SPM',
    intensity: 'locker',
    steps: [{ label: 'Grundlage', duration_s: min(30), pace_s_per_500m: 132, spm: 20 }],
  },
  {
    id: 'row-tempo',
    kind: 'pm5',
    title: 'Tempo 3 × 8 min',
    subtitle: '2:02 /500 m bei 24 SPM, 3 min Pause',
    intensity: 'mittel',
    steps: [
      { label: 'Einrudern', duration_s: min(5), pace_s_per_500m: 136, spm: 20 },
      ...repeat(3, [
        { label: 'Tempo', duration_s: min(8), pace_s_per_500m: 122, spm: 24 },
        { label: 'Pause', duration_s: min(3), pace_s_per_500m: 150, spm: 18 },
      ]),
      { label: 'Ausrudern', duration_s: min(4), pace_s_per_500m: 140, spm: 18 },
    ],
  },
  {
    id: 'row-4x4',
    kind: 'pm5',
    title: 'Intervalle 4 × 4 min',
    subtitle: 'Hart 1:58 /500 m bei 28 SPM, 2 min Pause',
    intensity: 'hart',
    steps: [
      { label: 'Einrudern', duration_s: min(5), pace_s_per_500m: 135, spm: 20 },
      ...repeat(4, [
        { label: 'Belastung', duration_s: min(4), pace_s_per_500m: 118, spm: 28 },
        { label: 'Pause', duration_s: min(2), pace_s_per_500m: 150, spm: 18 },
      ]),
      { label: 'Ausrudern', duration_s: min(5), pace_s_per_500m: 140, spm: 18 },
    ],
  },
  {
    id: 'run-free',
    kind: 'myrun',
    title: 'Freies Laufen',
    subtitle: 'Ohne Vorgabe – der Geist läuft 9,5 km/h',
    intensity: 'locker',
    steps: [{ label: 'Frei', duration_s: min(60), speed_kmh: 9.5 }],
  },
  {
    id: 'run-easy',
    kind: 'myrun',
    title: 'Lockerer Dauerlauf 35 min',
    subtitle: '9,8 km/h, zum Schluss 5 min auslaufen',
    intensity: 'locker',
    steps: [
      { label: 'Einlaufen', duration_s: min(5), speed_kmh: 8.5 },
      { label: 'Dauerlauf', duration_s: min(25), speed_kmh: 9.8 },
      { label: 'Auslaufen', duration_s: min(5), speed_kmh: 8 },
    ],
  },
  {
    id: 'run-int',
    kind: 'myrun',
    title: 'Intervalle 5 × 3 min',
    subtitle: '12,5 km/h, 2 min Trabpause',
    intensity: 'hart',
    steps: [
      { label: 'Einlaufen', duration_s: min(6), speed_kmh: 8.5 },
      ...repeat(5, [
        { label: 'Schnell', duration_s: min(3), speed_kmh: 12.5 },
        { label: 'Trabpause', duration_s: min(2), speed_kmh: 8 },
      ]),
      { label: 'Auslaufen', duration_s: min(5), speed_kmh: 7.5 },
    ],
  },
  {
    id: 'run-pyramid',
    kind: 'myrun',
    title: 'Tempo-Pyramide',
    subtitle: '10 – 11 – 12 – 11 – 10 km/h, je 4 min',
    intensity: 'mittel',
    steps: [
      { label: 'Einlaufen', duration_s: min(5), speed_kmh: 8.5 },
      { label: 'Stufe 1', duration_s: min(4), speed_kmh: 10 },
      { label: 'Stufe 2', duration_s: min(4), speed_kmh: 11 },
      { label: 'Spitze', duration_s: min(4), speed_kmh: 12 },
      { label: 'Stufe 4', duration_s: min(4), speed_kmh: 11 },
      { label: 'Stufe 5', duration_s: min(4), speed_kmh: 10 },
      { label: 'Auslaufen', duration_s: min(5), speed_kmh: 8 },
    ],
  },
]

export const DEFAULT_WORKOUT: Record<DeviceKind, string> = { pm5: 'row-free', myrun: 'run-free' }

export function workoutById(id: string | null | undefined): Workout | undefined {
  return WORKOUTS.find((w) => w.id === id)
}

export function workoutDuration(w: Workout): number {
  return w.steps.reduce((sum, s) => sum + s.duration_s, 0)
}

export function stepSpeedMps(kind: DeviceKind, s: Step): number {
  return kind === 'pm5' ? 500 / (s.pace_s_per_500m ?? 130) : (s.speed_kmh ?? 9) / 3.6
}

export interface StepPosition {
  index: number
  step: Step
  next: Step | undefined
  elapsed: number
  remaining: number
}

export function stepAt(w: Workout, t: number): StepPosition {
  let start = 0
  for (let i = 0; i < w.steps.length; i++) {
    const step = w.steps[i]
    if (t < start + step.duration_s) {
      return { index: i, step, next: w.steps[i + 1], elapsed: t - start, remaining: start + step.duration_s - t }
    }
    start += step.duration_s
  }
  const last = w.steps.length - 1
  return { index: last, step: w.steps[last], next: undefined, elapsed: w.steps[last].duration_s, remaining: 0 }
}

/** Strecke, die der „Geist“ bei exakter Einhaltung des Plans nach t Sekunden zurückgelegt hat. */
export function plannedDistance(w: Workout, t: number): number {
  let start = 0
  let d = 0
  for (const s of w.steps) {
    const dur = Math.min(s.duration_s, Math.max(0, t - start))
    d += dur * stepSpeedMps(w.kind, s)
    start += s.duration_s
    if (t <= start) break
  }
  return d
}
