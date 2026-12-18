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

export interface SessionSummary {
  id: string
  kind: DeviceKind
  workoutId: string
  title: string
  startedAt: string // ISO
  duration_s: number
  distance_m: number
  avg_hr: number | null
  max_hr: number | null
  calories: number
  avg_pace_s_per_500m?: number
  avg_watts?: number
  avg_speed_kmh?: number
  ghost_gap_m?: number // > 0: vor dem Plan
}
