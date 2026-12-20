// Kurze Sprüche beim Phasenwechsel – passend zur Lage, zufällig aus mehreren Varianten.

import type { Step } from '../data/workouts'
import type { DeviceKind } from './types'

export interface PhaseContext {
  kind: DeviceKind
  prev: Step | undefined
  step: Step
  /** Anteil der Einheit, der noch fehlt (0–1) */
  left: number
  /** Meter vor (+) oder hinter (−) dem Plan */
  gap: number
  /** Leistung im letzten Abschnitt verglichen mit dem letzten gleichartigen davor: +1 besser, −1 schlechter */
  vsLastRound: number
  last: boolean
}

const pick = <T,>(xs: T[]): T => xs[Math.floor(Math.random() * xs.length)]

const RECOVERY = /pause|locker|trab|erhol|aus(laufen|rudern|gehen)|ruhig/i

const effort = (kind: DeviceKind, s: Step | undefined) =>
  !s ? 0 : kind === 'pm5' ? 500 / (s.pace_s_per_500m ?? 150) : (s.speed_kmh ?? 0) * (1 + 0.08 * (s.incline_pct ?? 0))

export function motivation(c: PhaseContext): string {
  const { kind, prev, step } = c
  const row = kind === 'pm5'
  const lines: string[][] = []

  if (step.cooldown) {
    return pick(
      row
        ? ['Geschafft! Jetzt locker ausrudern – wir messen, wie schnell dein Puls runtergeht.', 'Stark! 2 min ruhig rudern, tief durchatmen.']
        : ['Geschafft! Jetzt locker auslaufen – wir messen, wie schnell dein Puls runtergeht.', 'Stark! 2 min gehen, tief durchatmen.'],
    )
  }
  if (prev?.warmup) {
    lines.push(
      row
        ? ['Warm-up geschafft – jetzt geht’s los!', 'Muskeln sind warm. Leinen los!', 'Jetzt zählt’s – Beine, Rücken, Arme!']
        : ['Warm-up geschafft – jetzt geht’s los!', 'Du bist warm. Auf geht’s!', 'Jetzt zählt’s – viel Spaß!'],
    )
  }
  if (c.last && !RECOVERY.test(step.label)) {
    lines.push(['Letzter Abschnitt – alles geben!', 'Endspurt! Du hast es fast geschafft.'])
  } else if (c.left < 0.2) {
    lines.push(['Du hast es fast geschafft!', 'Nicht mehr lang – durchziehen!', 'Das Ziel ist in Sicht.'])
  }

  const dIncline = (step.incline_pct ?? 0) - (prev?.incline_pct ?? 0)
  if (!row && dIncline >= 2) {
    lines.push(['Jetzt Zähne zusammenbeißen, jetzt kommt der Berg!', 'Bergauf! Kleine Schritte, Arme mitnehmen.', 'Der Berg ruft – du schaffst das.'])
  } else if (!row && dIncline <= -2) {
    lines.push(['Downhill. Genieße es!', 'Bergab – kurz durchschnaufen.', 'Geschafft, der Berg liegt hinter dir.'])
  }

  // Rudern: Schlagzahl-Wechsel
  const dSpm = (step.spm ?? 0) - (prev?.spm ?? 0)
  if (row && prev?.spm && step.spm && !prev.warmup) {
    if (dSpm >= 3) lines.push([`Schlagzahl rauf auf ${step.spm} – schnell zurück, kraftvoll raus!`, 'Höhere Frequenz – Rhythmus halten, nicht hetzen.'])
    else if (dSpm <= -3) lines.push([`Schlagzahl runter auf ${step.spm} – lang und kräftig durchziehen.`, 'Weniger Schläge, mehr Druck pro Zug.'])
  }

  if (RECOVERY.test(step.label) || effort(kind, step) < effort(kind, prev) * 0.9) {
    lines.push(
      row
        ? ['Durchatmen, locker weiterrudern.', 'Erholen – lange, ruhige Züge.', 'Gut gemacht. Jetzt kurz locker.']
        : ['Durchatmen, locker weiterlaufen.', 'Erholung – Schultern locker lassen.', 'Gut gemacht. Jetzt kurz locker.'],
    )
  } else if (prev && !prev.warmup && effort(kind, step) > effort(kind, prev) * 1.05) {
    lines.push(
      row
        ? ['Jetzt Druck aufs Blatt!', 'Tempo rauf – kraftvoll durchziehen!', 'Los, zeig was du kannst!']
        : ['Tempo rauf – du packst das!', 'Jetzt wird’s schnell. Dranbleiben!', 'Los, zeig was du kannst!'],
    )
  }

  if (c.vsLastRound > 0) lines.push(['Weiter so! Du warst besser als in der Vorrunde.', 'Stärker als in der Runde davor – stark!'])
  if (c.vsLastRound < 0) lines.push(['Die Runde war etwas langsamer – die nächste holst du dir.'])

  if (c.gap > 20) lines.push([`Weiter so – ${Math.round(c.gap)} m vor dem Plan.`, 'Du liegst vorn. Halte das Tempo!'])
  else if (c.gap < -20) lines.push([`Dranbleiben – der Plan ist ${Math.round(-c.gap)} m vorne.`, 'Noch ist alles drin. Dranbleiben!'])

  if (!lines.length)
    lines.push(
      row
        ? ['Weiter so!', 'Schöner Rhythmus – Beine zuerst!', 'Stark – Zug um Zug.', 'Ruhig zurückrollen, explosiv raus.']
        : ['Weiter so!', 'Stark – bleib dran.', 'Schön gleichmäßig!'],
    )
  // Bevorzugt den spezifischsten Hinweis (zuerst eingetragen), mit etwas Zufall
  const group = Math.random() < 0.7 ? lines[0] : pick(lines)
  return pick(group)
}

/** Plan ist im Ziel, man selbst noch nicht. */
export function overtimeLine(): string {
  return pick(['Der Plan ist durch – hol ihn dir zurück!', 'Endspurt! Gleich bist du im Ziel.', 'Nicht nachlassen – die Ziellinie wartet.'])
}
