// Laufband-Steuerung (Technogym MyRun).
//
// Grenzen des MyRun: 0,8–20 km/h in 0,1-km/h-Schritten, Steigung 0–12 % in 0,5-%-Schritten.
// Sicherheitsregeln aus KONZEPT.md:
//   - Höchsttempo je Person (Profil), wird hier UND später in der Bridge begrenzt
//   - Änderungen höchstens ±1 km/h pro Sekunde (Rampe übernimmt das Band bzw. die Bridge)
//   - automatische Änderungen werden 3 s vorher angekündigt (Countdown + Ton)
//   - Stopp-Taste in der App; der Not-Aus am Gerät hat immer Vorrang
//   - Steuerung ist aus, bis sie für ein Training eingeschaltet wird
//
// Solange keine Bridge verbunden ist, folgt der Simulator den Befehlen. Mit Bridge gehen die
// Befehle über POST /api/devices/myrun/cmd an `zulu/<bridge>/cmd` (MQTT). Die Bridge begrenzt
// Tempo und Rampe ein zweites Mal (bridge/zulu_bridge/devices/control.py).

export const SPEED_MIN = 0.8
export const SPEED_MAX = 20
export const SPEED_STEP = 0.1
export const INCLINE_MIN = 0
export const INCLINE_MAX = 12
export const INCLINE_STEP = 0.5
export const RAMP_KMH_PER_S = 1
export const ANNOUNCE_S = 3

export type ControlMode = 'off' | 'manual' | 'auto'

export interface BeltTarget {
  speed: number
  incline: number
}

export interface Control {
  mode: ControlMode
  target: BeltTarget | null // was am Band eingestellt ist bzw. gerade angefahren wird
  pending: (BeltTarget & { at: number }) | null // angekündigte Änderung (Automatik), at = Trainingszeit
  error?: string | null // letzter Befehl an die Bridge fehlgeschlagen
}

export const CONTROL_OFF: Control = { mode: 'off', target: null, pending: null }

export function clampSpeed(v: number, max = SPEED_MAX): number {
  const hi = Math.min(SPEED_MAX, Math.max(SPEED_MIN, max))
  return Math.round(Math.max(SPEED_MIN, Math.min(hi, v)) * 10) / 10
}

export function clampIncline(v: number): number {
  return Math.round(Math.max(INCLINE_MIN, Math.min(INCLINE_MAX, v)) * 2) / 2
}

export function clampTarget(t: BeltTarget, maxSpeed: number): BeltTarget {
  return { speed: clampSpeed(t.speed, maxSpeed), incline: clampIncline(t.incline) }
}

/** Nächster ganzer km/h-Wert: aufwärts 0,8 → 1, 1,2 → 2, 2 → 3; abwärts 2,5 → 2, 2 → 1. */
export function wholeSpeedStep(speed: number, dir: 1 | -1): number {
  const eps = 1e-6
  return dir > 0 ? Math.floor(speed + eps) + 1 : Math.ceil(speed - eps) - 1
}

export function sameTarget(a: BeltTarget | null, b: BeltTarget | null): boolean {
  if (!a || !b) return a === b
  return Math.abs(a.speed - b.speed) < 0.05 && Math.abs(a.incline - b.incline) < 0.25
}

export type TreadmillCommand =
  | { type: 'set'; speed: number; incline: number }
  | { type: 'stop' }

/** Protokolliert Befehle ans Laufband (Entwicklung). Gesendet wird im Live-Store. */
export function sendTreadmill(cmd: TreadmillCommand): void {
  if (import.meta.env.DEV) console.debug('[myrun]', cmd)
}
