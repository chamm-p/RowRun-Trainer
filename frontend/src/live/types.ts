import type { SessionAnalysis, SessionSeries } from './analysis'
// Gemeinsames Datenformat. Entspricht den MQTT-Nachrichten `zulu/<bridge>/live` aus KONZEPT.md,
// damit der Simulator später ohne Änderungen an der Oberfläche durch die echte Bridge ersetzt werden kann.

export type DeviceKind = 'pm5' | 'myrun'

export interface LiveSample {
  t: number // Sekunden seit Start
  distance_m: number
  hr: number | null
  calories: number
  // Rudern (PM5)
  pace_s_per_500m?: number
  watts?: number
  spm?: number
  // Laufen (MyRun)
  speed_kmh?: number
  pace_s_per_km?: number
  incline_pct?: number
  stale?: boolean // Bridge liefert gerade keine Werte
}

export interface Split {
  index: number
  distance_m: number
  time_s: number
  avg_hr: number | null
  pace_s_per_500m?: number
  watts?: number
  pace_s_per_km?: number
}

export type BridgeState = 'offline' | 'searching' | 'connected' | 'active'

export interface DeviceStatus {
  kind: DeviceKind
  bridge: string
  state: BridgeState
  simulated: boolean
}

export type Category =
  | 'easy' | 'long' | 'interval' | 'goal' | 'test'
  | 'hill' | 'tempo' | 'calm' | 'calm_long' | 'incline' | 'power'

/** Eine gespeicherte Einheit (so wie sie das Backend liefert). */
export interface SessionSummary {
  id: string
  kind: DeviceKind
  workout_id: string
  title: string
  started_at: string // ISO
  duration_s: number
  distance_m: number
  avg_hr: number | null
  max_hr: number | null
  calories: number
  avg_pace_s_per_500m?: number | null
  avg_watts?: number | null
  avg_speed_kmh?: number | null
  avg_incline_pct?: number | null
  ghost_gap_m?: number | null // > 0: vor dem Plan
  level_adjust_pct?: number
  feedback?: -1 | 0 | 1 | null
  category?: Category | null
  plan_session_id?: string | null
  part?: number | null
  is_assessment?: boolean
  analysis?: SessionAnalysis | null
  /** Kurven – nur in der Einzelansicht bzw. direkt nach dem Training */
  series?: SessionSeries | null
}

/** Was nach dem Speichern zurückkommt. */
export interface SaveResult {
  session: SessionSummary
  assessment: {
    kind: DeviceKind
    level: number
    previous_level: number | null
    capacity: number
    hrr_pct: number
    avg_hr: number
    work: number
  } | null
  plan_notes: string[]
  next_part: { plan_session_id: string; part: number; kind: DeviceKind } | null
}
