// Kraft- und Dehnblöcke nach einer Plan-Einheit (vom Planer an den letzten Teil gehängt).
import type { ExerciseId } from '../data/exercises'

export interface ExtraItem {
  id: ExerciseId
  reps?: number
  hold_s?: number
  sides?: boolean // je Seite (links und rechts)
}

export interface StrengthBlock {
  rounds: number
  rest_s: number
  items: ExtraItem[]
  minutes: number
}

export interface StretchBlock {
  items: ExtraItem[]
  minutes: number
}

export interface Extras {
  strength?: StrengthBlock
  stretch?: StretchBlock
}

export type ExtraKind = keyof Extras

export const EXTRA_LABEL: Record<ExtraKind, string> = { strength: 'Kraft', stretch: 'Dehnen' }

// Erledigt merkt sich das Gerät (nur zur Anzeige, zählt nicht in die Auswertung)
const key = (psId: string, kind: ExtraKind) => `rowrun-extra-done:${psId}:${kind}`
export const extraDone = (psId: string, kind: ExtraKind) => localStorage.getItem(key(psId, kind)) === '1'
export const markExtraDone = (psId: string, kind: ExtraKind) => localStorage.setItem(key(psId, kind), '1')

export const extrasLink = (psId: string, part: number, kind: ExtraKind) => `/extras/${psId}/${part}/${kind}`
