import { create } from 'zustand'
import { api } from '../auth/api'
import type { Intensity, Step } from '../data/workouts'
import type { Category, DeviceKind } from '../live/types'

export type PlanType = 'row' | 'run' | 'combo' | 'daymix'

export type Goal =
  | { type: 'distance_time'; kind: DeviceKind; distance_m: number; time_s: number; label?: string }
  | { type: 'duration'; kind: DeviceKind; minutes: number; label?: string }
  | { type: 'level'; kind: DeviceKind; level: number; label?: string }

export interface PlanPart {
  kind: DeviceKind
  title: string
  subtitle: string
  intensity: Intensity
  steps: Step[]
  damper?: number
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
  goal: Goal
  start_date: string
  target_date: string
  days_per_week: number
  status: 'active' | 'done' | 'cancelled'
  intensity: number
  volume: number
  weeks: number
  current_week: number
  log: PlanLogEntry[]
  goal_status: { kind: DeviceKind; level: number | null; predicted_s?: number; goal_s?: number; needed_level?: number }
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
}

export function nextSession(plan: Plan | null): PlanSession | undefined {
  return plan?.sessions.find((s) => s.id === plan.next_session_id)
}
