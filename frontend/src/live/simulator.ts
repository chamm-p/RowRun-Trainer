// Simulierte Gerätedaten für die Demo (?demo=1). Ein normales Training nutzt sie nie.
// Erzeugt plausible Werte für PM5 (Pace, Watt, Schlagzahl) und MyRun (Geschwindigkeit, Steigung)
// inklusive Puls, der der Belastung verzögert folgt.

import { pctAt, plannedDistanceAdj, planTime, scaleStep, stepAt, type Adjust, type Workout } from '../data/workouts'
import { kcalPerSecond, type Body } from './calories'
import { RAMP_KMH_PER_S, type BeltTarget } from './treadmill'
import type { DeviceKind, LiveSample } from './types'

export interface SimState {
  t: number
  distance: number
  hr: number
  calories: number
  speed: number // Laufband: aktuelle Bandgeschwindigkeit
  incline: number // Laufband: aktuelle Steigung
  form: number // Tagesform 0,97 … 1,03
  drift: number // langsam schwankende Leistung
}

export function createSim(): SimState {
  return { t: 0, distance: 0, hr: 72, calories: 0, speed: 0, incline: 0, form: 0.97 + Math.random() * 0.06, drift: 0 }
}

const noise = (a: number) => (Math.random() * 2 - 1) * a

export interface SimOptions {
  belt?: BeltTarget | null // Laufbandsteuerung aktiv: das Band fährt diese Werte an
  body?: Body | null
  cooldownAt?: number | null // Planuhr: Auslaufen beginnt erst, wenn der Hauptteil geschafft ist
}

export function stepSim(
  kind: DeviceKind,
  w: Workout,
  s: SimState,
  dt: number,
  adj: Adjust[] = [],
  opts: SimOptions = {},
): LiveSample {
  s.t += dt
  const step = scaleStep(kind, stepAt(w, planTime(w, s.t, opts.cooldownAt)).step, pctAt(adj, s.t))
  s.drift = s.drift * 0.985 + noise(0.003)
  // Wie ein echter Sportler: Wer hinten liegt, legt zu; wer weit vorne liegt, nimmt etwas raus.
  const gap = s.distance - plannedDistanceAdj(w, s.t, adj)
  const push = step.free || step.cooldown ? 0 : Math.max(-0.04, Math.min(0.04, -gap / 400))

  if (kind === 'pm5') {
    const target = step.pace_s_per_500m ?? 130
    const fatigue = 1 + (s.t / 3600) * 0.03
    const ramp = s.t < 8 ? 1 + ((8 - s.t) / 8) * 0.6 : 1 // die ersten Schläge sind langsamer
    const pace = (target / s.form) * fatigue * ramp * (1 - push) * (1 + s.drift + noise(0.008))
    s.distance += (500 / pace) * dt
    const watts = 2.8 / Math.pow(pace / 500, 3)
    const hrTarget = 92 + 95 * Math.min(1, watts / 330)
    s.hr = Math.min(198, s.hr + ((hrTarget - s.hr) * dt) / 22 + noise(0.5))
    s.calories += kcalPerSecond(kind, opts.body ?? null, s.hr, { watts }) * dt
    return {
      t: s.t,
      distance_m: s.distance,
      hr: Math.round(s.hr),
      calories: s.calories,
      pace_s_per_500m: pace,
      watts: Math.round(watts),
      spm: Math.max(14, Math.round((step.spm ?? 22) + noise(1.2))),
    }
  }

  // Laufband: Die eingestellte Geschwindigkeit liegt je nach Tagesform etwas über oder unter dem Plan.
  // Mit Steuerung fährt das Band die Vorgabe der App an; sonst stellt der (simulierte) Läufer selbst ein.
  const setSpeed = opts.belt
    ? opts.belt.speed
    : Math.round((step.speed_kmh ?? 9.5) * s.form * (1 + push) * 10) / 10
  const setIncline = opts.belt ? opts.belt.incline : (step.incline_pct ?? 0)
  const diff = setSpeed - s.speed
  s.speed += Math.sign(diff) * Math.min(Math.abs(diff), RAMP_KMH_PER_S * dt) // höchstens 1 km/h pro s
  const incDiff = setIncline - s.incline
  s.incline += Math.sign(incDiff) * Math.min(Math.abs(incDiff), 0.5 * dt) // ca. 0,5 % pro s
  s.distance += (s.speed / 3.6) * dt
  const effort = s.speed * (1 + 0.045 * s.incline)
  const hrTarget = 82 + Math.max(0, effort - 5) * 10.5
  s.hr = Math.min(198, s.hr + ((hrTarget - s.hr) * dt) / 25 + noise(0.5))
  s.calories += kcalPerSecond(kind, opts.body ?? null, s.hr, { speed_kmh: s.speed, incline_pct: s.incline }) * dt
  return {
    t: s.t,
    distance_m: s.distance,
    hr: Math.round(s.hr),
    calories: s.calories,
    speed_kmh: s.speed,
    pace_s_per_km: s.speed > 0.5 ? 3600 / s.speed : 0,
    incline_pct: Math.round(s.incline * 10) / 10,
  }
}
