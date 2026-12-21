// Spiegel der Prognose aus backend/app/fitness.py – nur für die Anzeige beim Anlegen eines Plans.
import type { DeviceKind } from '../live/types'
import type { Goal } from '../store/plan'
import { fmtKm, fmtMeters, fmtTime } from './format'

function raceFactor(durationS: number): number {
  const m = durationS / 60
  if (m <= 10) return 1.4
  if (m <= 25) return 1.27
  if (m <= 45) return 1.17
  if (m <= 75) return 1.1
  return 1.03
}

const paceFromWatts = (w: number) => 500 * Math.cbrt(2.8 / Math.max(1, w))

/** Geschätzte Bestzeit über eine Strecke bei aktueller Kapazität (Watt bzw. km/h). */
export function predictTime(kind: DeviceKind, cap: number, distanceM: number): number {
  let t = kind === 'pm5' ? (distanceM / 500) * paceFromWatts(cap) : distanceM / (cap / 3.6)
  for (let i = 0; i < 4; i++) {
    t = kind === 'pm5' ? (distanceM / 500) * paceFromWatts(cap * raceFactor(t)) : distanceM / ((cap * raceFactor(t)) / 3.6)
  }
  return t
}

export function goalLabel(g: Goal): string {
  if (g.type === 'distance_time') {
    const d = g.kind === 'pm5' ? fmtMeters(g.distance_m) : fmtKm(g.distance_m, g.distance_m % 1000 ? 1 : 0)
    const base = g.label ?? `${d} ${g.kind === 'pm5' ? 'rudern' : 'laufen'}`
    return `${base} in ${fmtTime(g.time_s)}`
  }
  if (g.label) return g.label
  if (g.type === 'duration') return `${g.minutes} min am Stück ${g.kind === 'pm5' ? 'rudern' : 'laufen'}`
  if (g.type === 'weight_loss') return 'Abnehmen'
  if (g.type === 'endurance') return 'Ausdauer steigern'
  if (g.type === 'strength') return 'Kraft & Ausdauer'
  return `Fitnesslevel ${g.level.toString().replace('.', ',')} ${g.kind === 'pm5' ? 'Rudern' : 'Laufen'}`
}
