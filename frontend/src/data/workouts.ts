import type { Category, DeviceKind } from '../live/types'

export interface Step {
  label: string
  duration_s: number
  pace_s_per_500m?: number // Rudern
  spm?: number // Rudern
  speed_kmh?: number // Laufen
  incline_pct?: number // Laufen
  free?: boolean // keine Vorgabe anzeigen (Einschätzungstest)
  hr_max?: number // Puls-Obergrenze (Abnehm-Pläne)
  warmup?: boolean // 2-min-Warm-up vor jeder Einheit
  ramp_from_kmh?: number // Laufen: langsam anfangen und in 0,5er-Schritten auf speed_kmh steigern
  ramp_s?: number // Dauer dieses Anstiegs
  cooldown?: boolean // 2 min Auslaufen/Ausrudern am Ende: zur Ruhe kommen, Puls-Erholung messen
}

export type Intensity = 'locker' | 'mittel' | 'hart'

export interface Workout {
  id: string
  kind: DeviceKind
  title: string
  subtitle: string
  intensity: Intensity
  steps: Step[]
  damper?: number // empfohlene Klappenstellung am Concept2
  category?: Category
  assessment?: boolean
  planSessionId?: string
  part?: number
  partsTotal?: number
  nextKind?: DeviceKind // Kombi-Mix: Gerät für den nächsten Teil
  hrMax?: number // Puls-Obergrenze (Abnehm-Pläne)
  freeSetup?: boolean // freies Training: Ziel (Distanz/Dauer, Pace) wird vor dem Start abgefragt
  after?: import('../store/extras').Extras // Plan: Kraft und Dehnen nach der Einheit
  goalDistance_m?: number // Ziel ist eine Strecke (nach dem Warm-up): Ende, sobald sie geschafft ist
}

// ───────────────────────────── Warm-up ─────────────────────────────

export const WARMUP_S = 120

/** Jede Einheit beginnt mit 2 min Warm-up: Laufen von 4 auf 6,5 km/h flach, Rudern leichte Züge. */
export function warmupStep(kind: DeviceKind): Step {
  return kind === 'pm5'
    ? { label: 'Warm-up', duration_s: WARMUP_S, pace_s_per_500m: 165, spm: 18, warmup: true }
    : { label: 'Warm-up', duration_s: WARMUP_S, speed_kmh: 6.5, incline_pct: 0, warmup: true, ...WARMUP_RAMP }
}

const WARMUP_RAMP = { ramp_from_kmh: 4, ramp_s: 75 } // 4 → 6,5 km/h, alle 15 s +0,5

/** Tempo eines Abschnitts nach ``elapsed`` Sekunden (mit Anstieg im Warm-up). */
export function rampedSpeed(s: Step, elapsed: number): number | undefined {
  if (s.speed_kmh == null || s.ramp_from_kmh == null || !s.ramp_s || elapsed >= s.ramp_s) return s.speed_kmh
  const steps = Math.max(1, Math.round((s.speed_kmh - s.ramp_from_kmh) / 0.5))
  return Math.min(s.speed_kmh, s.ramp_from_kmh + 0.5 * Math.floor((Math.max(0, elapsed) / s.ramp_s) * steps))
}

const OWN_WARMUP = /^(ein(laufen|rudern|rollen)|warm)/i

export const COOLDOWN_S = 120

/** Jede Einheit endet mit 2 min locker: Laufen 5 km/h flach, Rudern leichte Züge. */
export function cooldownStep(kind: DeviceKind): Step {
  return kind === 'pm5'
    ? { label: 'Ausrudern', duration_s: COOLDOWN_S, pace_s_per_500m: 180, spm: 18, cooldown: true }
    : { label: 'Auslaufen', duration_s: COOLDOWN_S, speed_kmh: 5, incline_pct: 0, cooldown: true }
}

const OWN_COOLDOWN = /^(aus(laufen|rudern|rollen|gehen)|cool)/i

/** Einheitliches Warm-up vorne und Auslaufen hinten; eigene Ein-/Auslauf-Abschnitte werden ersetzt. */
export function withWarmup(w: Workout): Workout {
  let steps = w.steps
  if (!steps[0]?.warmup) steps = [warmupStep(w.kind), ...(OWN_WARMUP.test(steps[0]?.label ?? '') ? steps.slice(1) : steps)]
  const last = steps[steps.length - 1]
  if (!last?.cooldown) steps = [...(OWN_COOLDOWN.test(last?.label ?? '') ? steps.slice(0, -1) : steps), cooldownStep(w.kind)]
  return steps === w.steps ? w : { ...w, steps }
}

/** Planzeit, zu der das Auslaufen beginnt (null: Einheit ohne Auslaufen). */
export function cooldownStart(w: Workout): number | null {
  const last = w.steps[w.steps.length - 1]
  return last?.cooldown ? workoutDuration(w) - last.duration_s : null
}

/**
 * Planzeit zur Trainingszeit t. Das Auslaufen beginnt erst, wenn der Hauptteil geschafft ist
 * (cooldownAt = Trainingszeit dieses Moments): Bis dahin bleibt der Plan im letzten Abschnitt,
 * danach läuft er im Auslaufen weiter – egal ob man früher oder später ins Ziel kam.
 */
export function planTime(w: Workout, t: number, cooldownAt: number | null | undefined): number {
  const cs = cooldownStart(w)
  if (cs == null) return t
  if (cooldownAt == null) return Math.min(t, cs - 0.05)
  return cs + Math.max(0, t - cooldownAt)
}

// ───────────────────────────── Freies Training ─────────────────────────────

export interface FreeGoal {
  mode: 'distance' | 'duration'
  distance_m: number
  duration_s: number
  pace_s_per_500m: number // Rudern
  speed_kmh: number // Laufen
}

export const FREE_DEFAULTS: Record<DeviceKind, FreeGoal> = {
  pm5: { mode: 'distance', distance_m: 5000, duration_s: 30 * 60, pace_s_per_500m: 130, speed_kmh: 0 },
  myrun: { mode: 'distance', distance_m: 5000, duration_s: 30 * 60, pace_s_per_500m: 0, speed_kmh: 10 },
}

/** Freies Training aus dem Ziel: Warm-up, dann ein Abschnitt mit Zielpace. */
export function freeWorkout(kind: DeviceKind, g: FreeGoal): Workout {
  const mps = kind === 'pm5' ? 500 / g.pace_s_per_500m : g.speed_kmh / 3.6
  const duration = g.mode === 'distance' ? Math.round(g.distance_m / mps) : g.duration_s
  const main: Step =
    kind === 'pm5'
      ? { label: 'Frei', duration_s: duration, pace_s_per_500m: g.pace_s_per_500m, spm: 22 }
      : { label: 'Frei', duration_s: duration, speed_kmh: g.speed_kmh, incline_pct: 1 }
  return {
    id: kind === 'pm5' ? 'row-free' : 'run-free',
    kind,
    title: kind === 'pm5' ? 'Freies Rudern' : 'Freies Laufen',
    subtitle: '',
    intensity: 'locker',
    freeSetup: true,
    goalDistance_m: g.mode === 'distance' ? g.distance_m : undefined,
    steps: [warmupStep(kind), main, cooldownStep(kind)],
  }
}

/** Klappenstellung: Ausdauer 4, Intervalle 5 (Drag Factor ca. 115–135). */
export function damperFor(w: Workout): number {
  return w.damper ?? (w.intensity === 'hart' ? 5 : 4)
}

export const ASSESSMENTS: Record<DeviceKind, Workout> = {
  pm5: {
    id: 'assess-row',
    kind: 'pm5',
    title: 'Einschätzungstest Rudern',
    subtitle: '2 min Warm-up, 5 min normales Tempo, 2 min locker',
    intensity: 'mittel',
    assessment: true,
    category: 'test',
    damper: 4,
    steps: [
      { label: 'Warm-up', duration_s: 120, pace_s_per_500m: 165, spm: 18, free: true, warmup: true },
      { label: 'Test · normales Tempo', duration_s: 300, pace_s_per_500m: 140, spm: 22, free: true },
      { ...cooldownStep('pm5'), free: true },
    ],
  },
  myrun: {
    id: 'assess-run',
    kind: 'myrun',
    title: 'Einschätzungstest Laufen',
    subtitle: '2 min Warm-up, 5 min normales Tempo, 2 min locker',
    intensity: 'mittel',
    assessment: true,
    category: 'test',
    steps: [
      { label: 'Warm-up', duration_s: 120, speed_kmh: 6.5, incline_pct: 0, free: true, warmup: true, ...WARMUP_RAMP },
      { label: 'Test · normales Tempo', duration_s: 300, speed_kmh: 9, incline_pct: 1, free: true },
      { ...cooldownStep('myrun'), free: true },
    ],
  },
}
export const ASSESS_WARMUP_S = 120
export const ASSESS_TEST_S = 300

interface PlanSessionLike {
  id: string
  category: Category
  parts: {
    kind: DeviceKind
    title: string
    subtitle: string
    intensity: Intensity
    steps: Step[]
    damper?: number
    hr_max?: number
    after?: import('../store/extras').Extras
  }[]
}

export function workoutFromPart(ps: PlanSessionLike, part: number): Workout | undefined {
  const p = ps.parts[part]
  if (!p) return undefined
  return withWarmup({
    id: `plan-${ps.category}`,
    kind: p.kind,
    title: p.title,
    subtitle: p.subtitle,
    intensity: p.intensity,
    steps: p.steps,
    damper: p.damper,
    hrMax: p.hr_max,
    category: ps.category,
    planSessionId: ps.id,
    part,
    partsTotal: ps.parts.length,
    nextKind: ps.parts[part + 1]?.kind,
    after: p.after,
  })
}

// ───────────────────────────── Stufe im Training ─────────────────────────────

/** Änderung der Stufe während der Einheit: ab Zeitpunkt t gilt pct (kumuliert, z. B. −10 = 10 % leichter). */
export interface Adjust {
  t: number
  pct: number
}

export function pctAt(adj: Adjust[], t: number): number {
  let pct = 0
  for (const a of adj) if (a.t <= t) pct = a.pct
  return pct
}

/** Zielwerte eines Abschnitts mit Stufe: Rudern skaliert die Watt (Pace mit ^1/3), Laufen das Tempo. */
export function scaleStep(kind: DeviceKind, s: Step, pct: number): Step {
  if (!pct) return s
  const f = 1 + pct / 100
  return kind === 'pm5'
    ? { ...s, pace_s_per_500m: s.pace_s_per_500m && s.pace_s_per_500m / Math.cbrt(f) }
    : { ...s, speed_kmh: s.speed_kmh && Math.round(s.speed_kmh * f * 10) / 10 }
}

/** Strecke des Geistes mit Stufenänderungen (abschnittsweise integriert). */
export function plannedDistanceAdj(w: Workout, t: number, adj: Adjust[]): number {
  if (!adj.length) return plannedDistance(w, t)
  const cuts = adj.map((a) => a.t).filter((x) => x > 0 && x < t)
  let start = 0
  let d = 0
  for (const s of w.steps) {
    const end = Math.min(start + s.duration_s, t)
    const points = [start, ...cuts.filter((c) => c > start && c < end), end]
    for (let i = 0; i < points.length - 1; i++) {
      d += (points[i + 1] - points[i]) * stepSpeedMps(w.kind, scaleStep(w.kind, s, pctAt(adj, points[i])))
    }
    start += s.duration_s
    if (t <= start) break
  }
  return d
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
    subtitle: 'Ohne Vorgabe – der Geist läuft 9,5 km/h bei 1 %',
    intensity: 'locker',
    steps: [{ label: 'Frei', duration_s: min(60), speed_kmh: 9.5, incline_pct: 1 }],
  },
  {
    id: 'run-easy',
    kind: 'myrun',
    title: 'Lockerer Dauerlauf 35 min',
    subtitle: '9,8 km/h bei 1 % Steigung, zum Schluss 5 min auslaufen',
    intensity: 'locker',
    steps: [
      { label: 'Einlaufen', duration_s: min(5), speed_kmh: 8.5, incline_pct: 1 },
      { label: 'Dauerlauf', duration_s: min(25), speed_kmh: 9.8, incline_pct: 1 },
      { label: 'Auslaufen', duration_s: min(5), speed_kmh: 8, incline_pct: 1 },
    ],
  },
  {
    id: 'run-int',
    kind: 'myrun',
    title: 'Intervalle 5 × 3 min',
    subtitle: '12,5 km/h bei 1 %, 2 min Trabpause',
    intensity: 'hart',
    steps: [
      { label: 'Einlaufen', duration_s: min(6), speed_kmh: 8.5, incline_pct: 1 },
      ...repeat(5, [
        { label: 'Schnell', duration_s: min(3), speed_kmh: 12.5, incline_pct: 1 },
        { label: 'Trabpause', duration_s: min(2), speed_kmh: 8, incline_pct: 1 },
      ]),
      { label: 'Auslaufen', duration_s: min(5), speed_kmh: 7.5, incline_pct: 1 },
    ],
  },
  {
    id: 'run-pyramid',
    kind: 'myrun',
    title: 'Tempo-Pyramide',
    subtitle: '10 – 11 – 12 – 11 – 10 km/h, je 4 min',
    intensity: 'mittel',
    steps: [
      { label: 'Einlaufen', duration_s: min(5), speed_kmh: 8.5, incline_pct: 1 },
      { label: 'Stufe 1', duration_s: min(4), speed_kmh: 10, incline_pct: 1 },
      { label: 'Stufe 2', duration_s: min(4), speed_kmh: 11, incline_pct: 1 },
      { label: 'Spitze', duration_s: min(4), speed_kmh: 12, incline_pct: 1 },
      { label: 'Stufe 4', duration_s: min(4), speed_kmh: 11, incline_pct: 1 },
      { label: 'Stufe 5', duration_s: min(4), speed_kmh: 10, incline_pct: 1 },
      { label: 'Auslaufen', duration_s: min(5), speed_kmh: 8, incline_pct: 1 },
    ],
  },
  {
    id: 'run-hills',
    kind: 'myrun',
    title: 'Hügel 6 × 2 min',
    subtitle: '9 km/h bei 6 % bergauf, 2 min locker flach',
    intensity: 'hart',
    steps: [
      { label: 'Einlaufen', duration_s: min(6), speed_kmh: 8.5, incline_pct: 1 },
      ...repeat(6, [
        { label: 'Bergauf', duration_s: min(2), speed_kmh: 9, incline_pct: 6 },
        { label: 'Locker', duration_s: min(2), speed_kmh: 7.5, incline_pct: 0.5 },
      ]),
      { label: 'Auslaufen', duration_s: min(4), speed_kmh: 7.5, incline_pct: 1 },
    ],
  },
  {
    id: 'run-incline-walk',
    kind: 'myrun',
    title: 'Steigungs-Walk 40 min',
    subtitle: '5,5 km/h, Steigung wechselt 4 – 8 – 10 % · Puls bleibt ruhig',
    intensity: 'locker',
    category: 'calm',
    steps: [
      { label: 'Einlaufen', duration_s: min(5), speed_kmh: 5, incline_pct: 1 },
      ...repeat(4, [
        { label: 'Steigung 4 %', duration_s: min(3), speed_kmh: 5.5, incline_pct: 4 },
        { label: 'Steigung 8 %', duration_s: min(3), speed_kmh: 5.5, incline_pct: 8 },
        { label: 'Steigung 10 %', duration_s: min(2), speed_kmh: 5.2, incline_pct: 10 },
      ]),
      { label: 'Ausgehen', duration_s: min(3), speed_kmh: 4.5, incline_pct: 0 },
    ],
  },
]

export const DEFAULT_WORKOUT: Record<DeviceKind, string> = { pm5: 'row-free', myrun: 'run-free' }

export function workoutById(id: string | null | undefined): Workout | undefined {
  const w = WORKOUTS.find((x) => x.id === id)
  if (w) return w.id === 'row-free' || w.id === 'run-free' ? freeWorkout(w.kind, FREE_DEFAULTS[w.kind]) : withWarmup(w)
  return Object.values(ASSESSMENTS).find((x) => x.id === id)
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

/** Rennen gegen den Plan: fertig, wenn man selbst die Ziellinie erreicht – nicht, wenn die Planzeit um ist.
 *  Ausnahmen: Tests und freies Training mit gewählter Dauer laufen nach Zeit. */
export function raceByDistance(w: Workout): boolean {
  return !w.assessment && !(w.freeSetup && !w.goalDistance_m)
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
