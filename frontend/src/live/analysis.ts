// Auswertung einer Einheit: Kurven (alle 5 s), Pulszonen, Trainingsbelastung und Puls-Erholung
// im Auslaufen. Daraus entstehen die Texte „Was hat’s gebracht?“ und der Fitness-Score im Backend.
// Das ist eine Trainingshilfe nach gängigen Faustregeln, keine medizinische Bewertung.

import type { Step } from '../data/workouts'
import { ZONES } from '../lib/zones'
import type { DeviceKind, LiveSample } from './types'

export const SERIES_STEP_S = 5

/** Kurven einer Einheit, ein Punkt alle 5 s. v = km/h (Laufen) bzw. s/500 m (Rudern). */
export interface SessionSeries {
  step_s: number
  t: number[]
  v: (number | null)[]
  hr: (number | null)[]
  incline?: number[]
  spm?: number[]
  watts?: number[]
  /** Abschnittswechsel: Trainingszeit und Name */
  phases: { t: number; label: string; warmup?: boolean; cooldown?: boolean }[]
}

export interface SessionAnalysis {
  max_hr: number
  resting_hr: number
  /** Sekunden je Pulszone 1–5 */
  zones_s: number[]
  /** Trainingsbelastung nach Banister (TRIMP) */
  trimp: number
  /** Sekunden im Hauptteil mit Puls ≥ 90 % HFmax (bzw. über der Obergrenze des Plans) */
  high_hr_s: number
  /** Sekunden im Hauptteil mit Belastung (Zone 4+) */
  hard_s: number
  /** Laufen: Sekunden mit ≥ 4 % Steigung */
  climb_s: number
  main_s: number
  /** Puls am Ende des Hauptteils und 60/120 s später */
  hr_end: number | null
  hr_60: number | null
  hr_120: number | null
  /** Puls-Erholung: Abfall in der ersten Minute (Schläge) */
  hrr_60: number | null
}

type Point = { t: number; hr: number | null }

export class Analyzer {
  private lastT = 0
  private nextSeriesT = 0
  private phaseIndex = -1
  private recent: Point[] = []
  private cooldownT: number | null = null
  readonly series: SessionSeries
  readonly a: SessionAnalysis

  constructor(
    private kind: DeviceKind,
    maxHr: number,
    restingHr: number,
  ) {
    this.series = {
      step_s: SERIES_STEP_S,
      t: [],
      v: [],
      hr: [],
      ...(kind === 'pm5' ? { spm: [], watts: [] } : { incline: [] }),
      phases: [],
    }
    this.a = {
      max_hr: maxHr,
      resting_hr: restingHr,
      zones_s: [0, 0, 0, 0, 0],
      trimp: 0,
      high_hr_s: 0,
      hard_s: 0,
      climb_s: 0,
      main_s: 0,
      hr_end: null,
      hr_60: null,
      hr_120: null,
      hrr_60: null,
    }
  }

  add(s: LiveSample, step: Step, index: number, hrCap?: number) {
    const dt = Math.max(0, Math.min(5, s.t - this.lastT))
    this.lastT = s.t
    const a = this.a
    if (index !== this.phaseIndex) {
      this.phaseIndex = index
      this.series.phases.push({ t: Math.round(s.t), label: step.label, warmup: step.warmup, cooldown: step.cooldown })
      if (step.cooldown && this.cooldownT == null) {
        this.cooldownT = s.t
        // Puls am Ende des Hauptteils: höchster Wert der letzten 15 s (Messung hinkt etwas nach)
        const last = this.recent.filter((p) => p.t >= s.t - 15 && p.hr != null).map((p) => p.hr!)
        a.hr_end = last.length ? Math.max(...last) : s.hr
      }
    }
    const main = !step.warmup && !step.cooldown
    if (main) a.main_s += dt
    if (s.hr != null && s.hr > 30) {
      const p = s.hr / a.max_hr
      let z = 0
      ZONES.forEach((zone, i) => {
        if (p >= zone.min) z = i
      })
      a.zones_s[z] += dt
      const hrr = Math.min(1, Math.max(0, (s.hr - a.resting_hr) / Math.max(30, a.max_hr - a.resting_hr)))
      a.trimp += (dt / 60) * hrr * 0.64 * Math.exp(1.92 * hrr)
      if (main) {
        if (z >= 3) a.hard_s += dt
        if (p >= 0.9 || (hrCap && s.hr > hrCap + 5)) a.high_hr_s += dt
      }
    }
    if (this.kind === 'myrun' && main && (s.incline_pct ?? 0) >= 4) a.climb_s += dt
    this.recent.push({ t: s.t, hr: s.hr })
    if (this.recent.length > 80) this.recent.shift()
    if (this.cooldownT != null) {
      if (a.hr_60 == null && s.t >= this.cooldownT + 60) a.hr_60 = s.hr
      if (a.hr_120 == null && s.t >= this.cooldownT + 120) a.hr_120 = s.hr
      if (a.hr_end != null && a.hr_60 != null) a.hrr_60 = a.hr_end - a.hr_60
    }
    if (s.t >= this.nextSeriesT) {
      this.nextSeriesT = s.t + SERIES_STEP_S
      const se = this.series
      se.t.push(Math.round(s.t))
      se.hr.push(s.hr ?? null)
      if (this.kind === 'pm5') {
        se.v.push(s.pace_s_per_500m ? Math.round(s.pace_s_per_500m * 10) / 10 : null)
        se.spm!.push(s.spm ?? 0)
        se.watts!.push(Math.round(s.watts ?? 0))
      } else {
        se.v.push(Math.round((s.speed_kmh ?? 0) * 10) / 10)
        se.incline!.push(s.incline_pct ?? 0)
      }
    }
  }

  result() {
    const a = this.a
    const round = (x: number) => Math.round(x)
    return {
      series: this.series,
      analysis: {
        ...a,
        zones_s: a.zones_s.map(round),
        trimp: Math.round(a.trimp * 10) / 10,
        high_hr_s: round(a.high_hr_s),
        hard_s: round(a.hard_s),
        climb_s: round(a.climb_s),
        main_s: round(a.main_s),
      } satisfies SessionAnalysis,
    }
  }
}

// ───────────────────────────── Was hat’s gebracht? ─────────────────────────────

export interface Benefit {
  key: string
  title: string
  text: string
  tone?: 'good' | 'warn'
}

interface BenefitInput {
  kind: DeviceKind
  duration_s: number
  distance_m: number
  calories: number
  category?: string | null
  analysis?: SessionAnalysis | null
}

const min = (s: number) => Math.round(s / 60)

/** Einstufung der Trainingsbelastung (TRIMP) */
export function loadLabel(trimp: number): { label: string; recovery: string } {
  if (trimp < 25) return { label: 'leicht', recovery: 'Morgen ist wieder alles drin.' }
  if (trimp < 60) return { label: 'mittel', recovery: 'Gönn dir etwa einen Tag Erholung.' }
  if (trimp < 110) return { label: 'hoch', recovery: 'Plane 1–2 Tage Erholung oder locker ein.' }
  return { label: 'sehr hoch', recovery: 'Plane 2–3 Tage Erholung ein.' }
}

/** Puls-Erholung in der ersten Minute (Schläge). */
export function recoveryLabel(hrr: number): { label: string; tone: 'good' | 'warn' | undefined } {
  if (hrr >= 25) return { label: 'sehr gut', tone: 'good' }
  if (hrr >= 18) return { label: 'gut', tone: 'good' }
  if (hrr >= 12) return { label: 'in Ordnung', tone: undefined }
  return { label: 'ausbaufähig', tone: 'warn' }
}

export function benefits(s: BenefitInput): Benefit[] {
  const out: Benefit[] = []
  const a = s.analysis
  const row = s.kind === 'pm5'
  const fatKcal = Math.round(s.calories * 0.4)
  out.push({
    key: 'kcal',
    title: `${Math.round(s.calories)} kcal verbraucht`,
    text: `Etwa so viel wie ${Math.max(1, Math.round(s.calories / 90))} ${Math.round(s.calories / 90) === 1 ? 'Banane' : 'Bananen'}. Bei ruhigem Tempo stammt ein guter Teil (grob ${fatKcal} kcal) aus Fett.`,
  })
  if (!a || a.zones_s.every((z) => z === 0)) {
    out.push({
      key: 'nohr',
      title: 'Ohne Puls nur grob auswertbar',
      text: 'Mit Pulsgurt sehen wir, ob du an Grundlage, Tempo oder Schnelligkeit gearbeitet hast – und wie schnell du dich erholst.',
    })
    return out
  }
  const [z1, z2, z3, z4, z5] = a.zones_s
  if (z2 + z1 >= 15 * 60) {
    out.push({
      key: 'base',
      title: 'Grundlagenausdauer',
      text: `${min(z1 + z2)} min ruhig: Das stärkt Herz und Kreislauf, verbessert den Fettstoffwechsel und macht dich für längere Einheiten belastbar.`,
    })
  }
  if (z3 >= 8 * 60) {
    out.push({
      key: 'tempo',
      title: 'Tempoausdauer',
      text: `${min(z3)} min im zügigen Bereich: Du kannst ein höheres Tempo länger halten.`,
    })
  }
  if (z4 >= 4 * 60) {
    out.push({
      key: 'threshold',
      title: 'Schwelle verschoben',
      text: `${min(z4)} min an der Schwelle: Dein Körper lernt, Laktat besser abzubauen – schneller werden, ohne sauer zu werden.`,
    })
  }
  if (z5 >= 2 * 60) {
    out.push({
      key: 'speed',
      title: 'Schnelligkeit und VO₂max',
      text: `${min(z5)} min am Limit: Das ist das Training für mehr Sauerstoffaufnahme und Endgeschwindigkeit.`,
    })
  }
  if (!row && a.climb_s >= 4 * 60) {
    out.push({
      key: 'climb',
      title: 'Kraft am Berg',
      text: `${min(a.climb_s)} min mit Steigung: Waden, Po und Oberschenkel arbeiten mehr – das macht dich auch im Flachen stabiler.`,
    })
  }
  if (row && s.duration_s >= 15 * 60) {
    out.push({
      key: 'fullbody',
      title: 'Ganzkörper',
      text: 'Rudern bewegt rund 85 % deiner Muskulatur: Beine, Rumpf, Rücken und Arme – gelenkschonend.',
    })
  }
  if (a.main_s > 0 && a.high_hr_s > Math.max(120, a.main_s * 0.25)) {
    out.push({
      key: 'high',
      tone: 'warn',
      title: 'Puls lange sehr hoch',
      text: `${min(a.high_hr_s)} min über 90 % deines Maximalpulses. Ab und zu ist das gut – dauerhaft bremst es die Erholung. Nimm beim nächsten Mal etwas Tempo oder Steigung raus.`,
    })
  }
  if (a.hrr_60 != null && a.hr_end != null) {
    const r = recoveryLabel(a.hrr_60)
    out.push({
      key: 'recovery',
      tone: r.tone,
      title: `Erholung ${r.label}`,
      text: `Dein Puls fiel in der ersten Minute Auslaufen von ${a.hr_end} auf ${a.hr_60} (−${a.hrr_60}). Je schneller er fällt, desto fitter ist dein Herz-Kreislauf-System.`,
    })
  }
  const load = loadLabel(a.trimp)
  out.push({
    key: 'load',
    title: `Trainingsreiz ${load.label}`,
    text: `Belastung ${Math.round(a.trimp)} Punkte. ${load.recovery}`,
  })
  return out
}
