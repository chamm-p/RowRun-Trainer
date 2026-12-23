// Verbindung zu den Bridges (Pi Zero 2W) über das Backend: WebSocket /api/ws.
// Liefert den Status jeder Bridge und die letzten Messwerte je Gerät.

import { create } from 'zustand'
import { api } from '../auth/api'
import { useAuth } from '../auth/store'
import type { DeviceKind } from './types'

/** Pulsuhr oder Pulsgurt in der Nähe. */
export interface WatchInfo {
  name: string
  address: string
  rssi: number | null
}

export interface BridgeView {
  bridge: string
  kind: DeviceKind
  online: boolean
  state: 'offline' | 'searching' | 'connected' | 'paused' | 'standby' // standby: im Leerlauf getrennt, damit das Gerät einschläft
  simulated: boolean
  device: { name: string; address: string; rssi: number | null } | null
  known?: { name: string; address: string } | null // gemerktes Gerät der Bridge; fehlt bei Bridges vor 0.4.0
  control: boolean
  max_speed_kmh: number | null
  hr: {
    state: 'off' | 'searching' | 'choose' | 'connected'
    name: string | null
    address?: string | null
    sensors?: WatchInfo[] // bei „choose“: Uhren zur Auswahl; fehlt bei Bridges vor 0.7.0
  } | null
  version: string | null
  last_seen: number | null
}

/** Messwerte einer Bridge (zulu/<bridge>/live), siehe bridge/zulu_bridge/bridge.py. */
export interface Reading {
  ts: number
  kind: DeviceKind
  elapsed_s?: number
  distance_m?: number
  calories?: number
  pace_s_per_500m?: number
  watts?: number
  spm?: number
  drag_factor?: number
  speed_kmh?: number
  pace_s_per_km?: number
  incline_pct?: number
  belt_stopped?: boolean // am Laufband gestoppt: Bridge nimmt bis zur Pause keine Tempo-Befehle an
  lever?: { n: number; speed: number; incline: number } // am Laufband per Hebel verstellt (n zählt hoch)
  belt_state?: 'running' | 'paused' | 'idle' // läuft das Band (auch am Gerät gestartet)? fehlt = noch unklar
  control_error?: string // Bridge konnte einen bestätigten Befehl nicht ans Band schreiben
  hr?: number
  hr_source?: 'sensor' | 'device'
  received: number // Empfang im Browser (ms)
}

const STALE_MS = 4000

interface DevicesStore {
  socket: 'closed' | 'connecting' | 'open'
  broker: boolean
  bridges: BridgeView[]
  live: Partial<Record<DeviceKind, Reading>>
}

export const useDevices = create<DevicesStore>(() => ({ socket: 'closed', broker: false, bridges: [], live: {} }))

/** Die Bridge für ein Gerät: online, bevorzugt mit verbundenem Gerät. */
export function bridgeFor(kind: DeviceKind, bridges = useDevices.getState().bridges): BridgeView | null {
  const list = bridges.filter((b) => b.kind === kind && b.online)
  list.sort((a, b) => Number(b.state === 'connected') - Number(a.state === 'connected'))
  return list[0] ?? null
}

/** Echte Daten verfügbar: Bridge online, Gerät verbunden, Werte frisch. */
export function deviceReady(kind: DeviceKind, s = useDevices.getState()): boolean {
  const b = bridgeFor(kind, s.bridges)
  const r = s.live[kind]
  return s.socket === 'open' && s.broker && !!b && b.state === 'connected' && !!r && Date.now() - r.received < STALE_MS
}

export function freshReading(kind: DeviceKind): Reading | null {
  const r = useDevices.getState().live[kind]
  return r && Date.now() - r.received < STALE_MS ? r : null
}

let ws: WebSocket | null = null
let retry: ReturnType<typeof setTimeout> | null = null
let wanted = false
let lastMessage = 0
const SILENT_MS = 25_000 // der Server meldet sich alle 10 s; bleibt er länger still, ist die Verbindung tot

function open() {
  const token = useAuth.getState().accessToken
  if (!wanted || !token || ws) return
  const proto = location.protocol === 'https:' ? 'wss' : 'ws'
  const sock = new WebSocket(`${proto}://${location.host}/api/ws`)
  ws = sock
  lastMessage = Date.now()
  useDevices.setState({ socket: 'connecting' })
  sock.onopen = () => {
    // Anmeldung als erste Nachricht (nicht in der URL, damit das Token in keinem Protokoll steht)
    sock.send(JSON.stringify({ token: useAuth.getState().accessToken }))
    useDevices.setState({ socket: 'open' })
  }
  sock.onmessage = (ev) => {
    lastMessage = Date.now()
    let msg: { type: string; [k: string]: unknown }
    try {
      msg = JSON.parse(ev.data)
    } catch {
      return
    }
    if (msg.type === 'bridges') {
      useDevices.setState({ bridges: msg.bridges as BridgeView[], broker: Boolean(msg.broker) })
    } else if (msg.type === 'live') {
      const data = msg.data as Omit<Reading, 'received'>
      const kind = (msg.kind ?? data.kind) as DeviceKind
      if (kind !== 'pm5' && kind !== 'myrun') return
      useDevices.setState((s) => ({ live: { ...s.live, [kind]: { ...data, received: Date.now() } } }))
    }
  }
  sock.onclose = (ev) => {
    ws = null
    useDevices.setState({ socket: 'closed' })
    if (!wanted) return
    // 4401: Token abgelaufen – über einen normalen API-Aufruf erneuern lassen, dann neu verbinden.
    const renew = ev.code === 4401 ? api('/api/auth/me').catch(() => {}) : Promise.resolve()
    renew.finally(() => {
      retry = setTimeout(open, 3000)
    })
  }
}

/** Verbindung zum Server sofort neu aufbauen, auch wenn die alte noch offen scheint. */
export function reconnectSocket() {
  if (!wanted) return
  if (retry) clearTimeout(retry)
  retry = null
  if (ws) {
    ws.onopen = ws.onmessage = ws.onclose = null // eine tote Verbindung meldet ihr Ende oft erst nach Minuten
    ws.close()
    ws = null
  }
  useDevices.setState({ socket: 'closed' })
  open()
}

const silent = () => Date.now() - lastMessage > SILENT_MS
setInterval(() => {
  if (ws && silent()) reconnectSocket()
}, 5000)

// iPad/iPhone aus dem Ruhezustand geholt: nicht erst die Wartezeit abwarten, sofort neu verbinden.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && (!ws || silent())) reconnectSocket()
})

/** Beim Anmelden starten, beim Abmelden beenden. */
export function connectDevices(on: boolean) {
  wanted = on
  if (retry) clearTimeout(retry)
  retry = null
  if (on) open()
  else {
    ws?.close()
    ws = null
    useDevices.setState({ bridges: [], live: {}, broker: false })
  }
}

// ───────────── Befehle ─────────────

const hrUser: Partial<Record<DeviceKind, boolean>> = {}
/** Hat diese App die Pulsuhr an diesem Gerät angefordert (und nicht ein anderes iPad)? */
export const heartRateUser = (kind: DeviceKind) => !!hrUser[kind]

/** Pulsuhr anfordern (auto: gemerkte oder einzige, pick: diese, choose: Liste) oder freigeben. */
export function setDeviceSession(
  kind: DeviceKind,
  active: boolean,
  watch: { hr?: 'auto' | 'pick' | 'choose'; address?: string; name?: string | null } = {},
) {
  hrUser[kind] = active
  return api(`/api/devices/${kind}/session`, { body: { active, ...watch } }).catch(() => {})
}

export function bridgeAction(bridge: string, action: 'rediscover' | 'reconnect' | 'pause' | 'resume' | 'wake') {
  return api(`/api/bridges/${encodeURIComponent(bridge)}/${action}`, { method: 'POST' })
}

/** „Erneut verbinden“: Server-Verbindung frisch aufbauen und die Bridge neu ansetzen. */
export async function retryConnection(kind: DeviceKind) {
  const b = bridgeFor(kind)
  if (useDevices.getState().socket !== 'open' || !b) {
    await api('/api/auth/me').catch(() => {}) // erneuert bei Bedarf das Token für die Anmeldung am Socket
    reconnectSocket()
    return
  }
  // Bridges vor 0.5.0 kennen „reconnect“ nicht
  await bridgeAction(b.bridge, 'reconnect').catch(() => bridgeAction(b.bridge, 'wake'))
}

/** App ist auf der Trainingsseite: Bridge soll verbunden bleiben bzw. die Ruhephase beenden. */
export function wakeBridge(kind: DeviceKind) {
  const b = bridgeFor(kind)
  if (b && !b.simulated) bridgeAction(b.bridge, 'wake').catch(() => {})
}
