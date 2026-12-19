// Kalorienschätzung.
//
// Mit Puls, Gewicht, Alter und Geschlecht: Formel nach Keytel et al. (2005), gilt ab etwa 90 Schlägen.
// Sonst über die Arbeit: Laufen ca. 1 kcal je kg und km (mit Steigung mehr), Rudern nach der
// Concept2-Formel (4 × Watt + 300 kcal/h). Das ist eine Schätzung, keine Messung (±15–20 %).

import type { DeviceKind } from './types'

export interface Body {
  weight_kg: number | null
  age: number | null
  sex: 'm' | 'w' | null
}

/** kcal pro Sekunde. */
export function kcalPerSecond(
  kind: DeviceKind,
  body: Body | null,
  hr: number | null,
  work: { speed_kmh?: number; incline_pct?: number; watts?: number },
): number {
  const weight = body?.weight_kg ?? 75
  let mech: number
  if (kind === 'pm5') {
    mech = ((4 * (work.watts ?? 0) + 300) / 3600) * (weight / 80) ** 0.5
  } else {
    const kmPerS = (work.speed_kmh ?? 0) / 3600
    mech = weight * kmPerS * (1 + 0.1 * (work.incline_pct ?? 0)) // pro % Steigung ca. +10 %
    if ((work.speed_kmh ?? 0) < 7) mech *= 0.8 // Gehen braucht je km weniger als Laufen
  }

  if (body?.weight_kg && body.age && hr && hr >= 90) {
    const a = body.age
    const perMin =
      body.sex === 'w'
        ? (-20.4022 + 0.4472 * hr - 0.1263 * weight + 0.074 * a) / 4.184
        : (-55.0969 + 0.6309 * hr + 0.1988 * weight + 0.2017 * a) / 4.184
    const keytel = Math.max(0, perMin / 60)
    // Puls reagiert träge; Mittelwert aus beidem glättet die ersten Minuten
    return 0.6 * keytel + 0.4 * mech
  }
  return mech
}

export function formatKcal(k: number | null | undefined): string {
  return k == null ? '–' : `${Math.round(k)}`
}
