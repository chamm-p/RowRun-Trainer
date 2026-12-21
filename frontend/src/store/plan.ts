import { create } from 'zustand'
import { api } from '../auth/api'
import type { Intensity, Step } from '../data/workouts'
import type { Category, DeviceKind } from '../live/types'
import type { Extras } from './extras'

export type PlanType = 'row' | 'run' | 'combo' | 'daymix'

export type Goal =
  | { type: 'distance_time'; kind: DeviceKind; distance_m: number; time_s: number; label?: string }
  | { type: 'duration'; kind: DeviceKind; minutes: number; label?: string }
  | { type: 'level'; kind: DeviceKind; level: number; label?: string }
  | { type: 'weight_loss'; kind?: DeviceKind; label?: string }
  // Nur für Pläne mit beiden Geräten (Kombi, Tages-Mix)
  | { type: 'endurance'; kind?: undefined; label?: string }
  | { type: 'strength'; kind?: undefined; label?: string }

/** Vom Backend ergänzt: sanfter Einstieg für ein ungewohntes Gerät. */
export interface Ramp {
  kind: DeviceKind
  estimated: boolean
}

export interface PlanPart {
  kind: DeviceKind
  title: string
  subtitle: string
  intensity: Intensity
  steps: Step[]
  damper?: number
  hr_max?: number
  after?: Extras // Kraft und Dehnen nach diesem Teil
}

export interface PlanSession {
  id: string
  week: number
  order: number
  category: Category
  title: string
  parts: PlanPart[]
  status: 'planned' | 'done' | 'skipped'
  parts_done: number
  completed_at: string | null
}

export interface PlanLogEntry {
  at: string
  text: string
  kind: 'info' | 'up' | 'down' | 'week' | 'test'
}

export interface Plan {
  id: string
  plan_type: PlanType
  goal: Goal & { ramp?: Ramp }
  start_date: string
  target_date: string
  days_per_week: number
  status: 'active' | 'done' | 'cancelled'
  intensity: number
  volume: number
  weeks: number
  current_week: number
  log: PlanLogEntry[]
  goal_status: {
    kind: DeviceKind | null
    level: number | null
    levels?: { kind: DeviceKind; start: number; now: number }[]
    predicted_s?: number
    goal_s?: number
    needed_level?: number
    kcal_total?: number
    kcal_week?: number
    hr_ceiling?: number
    avg_hr_week?: number | null
  }
  next_session_id: string | null
  sessions: PlanSession[]
}

interface PlanStore {
  plan: Plan | null
  loaded: boolean
  load: () => Promise<void>
  set: (p: Plan | null) => void
}

export const usePlan = create<PlanStore>((set) => ({
  plan: null,
  loaded: false,
  load: async () => set({ plan: await api<Plan | null>('/api/plans/active'), loaded: true }),
  set: (plan) => set({ plan, loaded: true }),
}))

export const PLAN_TYPES: Record<PlanType, { label: string; text: string }> = {
  row: { label: 'Rudern', text: 'Alle Einheiten auf dem Rudergerät.' },
  run: { label: 'Laufen', text: 'Alle Einheiten auf dem Laufband.' },
  combo: {
    label: 'Kombi-Mix',
    text: 'Jede Einheit auf beiden Geräten: Die App sagt dir, wann du wechselst.',
  },
  daymix: { label: 'Tages-Mix', text: 'Abwechselnd: ein Tag Rudern, ein anderer Tag Laufen.' },
}

export const CATEGORY_LABEL: Record<Category, string> = {
  easy: 'Ruhiger Ausgleich',
  long: 'Lange Einheit',
  interval: 'Intervalle',
  goal: 'Zieltest',
  test: 'Einschätzungstest',
  hill: 'Hügelintervalle',
  tempo: 'Tempo',
  calm: 'Ruhige Ausdauer',
  calm_long: 'Längere ruhige Einheit',
  incline: 'Steigungslauf',
  power: 'Kraftintervalle',
}

export function nextSession(plan: Plan | null): PlanSession | undefined {
  return plan?.sessions.find((s) => s.id === plan.next_session_id)
}

/** Früherer Plan (beendet oder abgeschlossen) für die Übersicht. */
export interface PastPlan {
  id: string
  plan_type: PlanType
  goal: Goal
  start_date: string
  target_date: string
  days_per_week: number
  status: 'done' | 'cancelled'
  sessions_total: number
  sessions_done: number
  can_resume: boolean
}
