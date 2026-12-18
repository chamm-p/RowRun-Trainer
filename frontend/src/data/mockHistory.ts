// Demo-Verlauf der letzten 8 Wochen, damit Verlauf und Fortschritt schon etwas zeigen.
// Wird ersetzt, sobald das Backend echte Sessions liefert.

import type { SessionSummary } from '../live/types'

function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const DAY = 86_400_000

export function mockHistory(): SessionSummary[] {
  const r = rng(42)
  const out: SessionSummary[] = []
  const today = new Date()
  today.setHours(18, 30, 0, 0)

  for (let day = 56; day >= 1; day--) {
    const date = new Date(today.getTime() - day * DAY)
    const dow = date.getDay()
    const kind = dow === 1 || dow === 3 || dow === 5 ? 'pm5' : dow === 2 || dow === 6 ? 'myrun' : null
    if (!kind || r() < 0.18) continue
    const progress = (56 - day) / 56 // 0 … 1: langsam besser werden

    if (kind === 'pm5') {
      const variant = Math.floor(r() * 3)
      const [title, workoutId, dur, basePace] = [
        ['Grundlage 30 min', 'row-ut2', 1800, 133],
        ['Intervalle 4 × 4 min', 'row-4x4', 2040, 128],
        ['Tempo 3 × 8 min', 'row-tempo', 2160, 129],
      ][variant] as [string, string, number, number]
      const pace = basePace - progress * 5 + (r() - 0.5) * 3
      const watts = 2.8 / Math.pow(pace / 500, 3)
      out.push({
        id: `demo-${day}`,
        kind,
        workoutId,
        title,
        startedAt: date.toISOString(),
        duration_s: dur,
        distance_m: Math.round((dur * 500) / pace),
        avg_hr: Math.round(138 + variant * 6 + (r() - 0.5) * 8),
        max_hr: Math.round(158 + variant * 8 + r() * 8),
        calories: Math.round(((4 * watts + 300) * dur) / 3600),
        avg_pace_s_per_500m: pace,
        avg_watts: Math.round(watts),
        ghost_gap_m: Math.round((r() - 0.35) * 70),
      })
    } else {
      const variant = Math.floor(r() * 3)
      const [title, workoutId, dur, baseSpeed] = [
        ['Lockerer Dauerlauf 35 min', 'run-easy', 2100, 9.4],
        ['Intervalle 5 × 3 min', 'run-int', 2280, 9.9],
        ['Tempo-Pyramide', 'run-pyramid', 1800, 10.1],
      ][variant] as [string, string, number, number]
      const speed = baseSpeed + progress * 0.7 + (r() - 0.5) * 0.3
      const dist = (speed / 3.6) * dur
      out.push({
        id: `demo-${day}`,
        kind,
        workoutId,
        title,
        startedAt: date.toISOString(),
        duration_s: dur,
        distance_m: Math.round(dist),
        avg_hr: Math.round(142 + variant * 5 + (r() - 0.5) * 8),
        max_hr: Math.round(160 + variant * 7 + r() * 8),
        calories: Math.round(0.075 * dist),
        avg_speed_kmh: speed,
        ghost_gap_m: Math.round((r() - 0.4) * 90),
      })
    }
  }
  return out.reverse() // neueste zuerst
}
