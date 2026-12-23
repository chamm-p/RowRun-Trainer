// Pulsuhr beim Trainingsstart: Sobald PM5 oder Laufband verbunden ist, sucht der Pi nach der Uhr.
// Eine einzelne (oder die zuletzt benutzte) Uhr verbindet er selbst, bei mehreren wählt man hier.

import clsx from 'clsx'
import { Check, HeartPulse, Loader2, Watch } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { api } from '../auth/api'
import { bridgeFor, freshReading, heartRateUser, setDeviceSession, useDevices, type BridgeView, type WatchInfo } from '../live/devices'
import { useLive } from '../live/store'
import type { DeviceKind } from '../live/types'
import { useProfile, type Profile } from '../store/profile'

const SLOW_S = 30

/** Verbundene Uhr im Profil merken, damit sie beim nächsten Mal bevorzugt wird. */
export function useRememberWatch(kind: DeviceKind) {
  const bridge = useDevices((s) => bridgeFor(kind, s.bridges))
  const known = useProfile((s) => s.profile?.hr_sensor)
  const hr = bridge?.hr
  const address = hr?.state === 'connected' && !bridge?.simulated ? hr.address : null
  const name = hr?.name ?? null
  useEffect(() => {
    if (!address || !known || !heartRateUser(kind)) return
    if (known.address === address && known.name === name) return
    api<Profile>('/api/profile/hr-sensor', { method: 'PUT', body: { mode: 'paired', name, address } })
      .then((profile) => useProfile.setState({ profile }))
      .catch(() => {})
  }, [address, name, kind]) // eslint-disable-line react-hooks/exhaustive-deps
}

const pick = (kind: DeviceKind, w: WatchInfo) => setDeviceSession(kind, true, { hr: 'pick', address: w.address, name: w.name || null })

/** Auswahl, wenn mehrere Uhren senden. */
export function WatchList({ kind, sensors, compact }: { kind: DeviceKind; sensors: WatchInfo[]; compact?: boolean }) {
  const [picked, setPicked] = useState<string | null>(null)
  return (
    <div className={clsx('grid gap-2', !compact && 'sm:grid-cols-2')}>
      {sensors.map((w) => (
        <button
          key={w.address}
          onClick={() => {
            setPicked(w.address)
            pick(kind, w).finally(() => setTimeout(() => setPicked(null), 8000))
          }}
          className="flex min-h-12 items-center gap-3 rounded-xl border border-line bg-panel-2 px-3 py-2 text-left hover:bg-white/10"
        >
          <Watch className="h-5 w-5 shrink-0 text-rose-300" />
          <span className="min-w-0 flex-1">
            <span className="block truncate font-semibold text-white">{w.name || 'Uhr ohne Namen'}</span>
            <span className="block text-xs text-slate-400">
              {w.rssi != null && w.rssi > -65 ? 'ganz nah' : 'weiter weg'} · …{w.address.slice(-5)}
            </span>
          </span>
          {picked === w.address && <Loader2 className="h-4 w-4 animate-spin text-slate-300" />}
        </button>
      ))}
    </div>
  )
}

export function WatchPanel({ kind, ready, bridge, off, setOff }: {
  kind: DeviceKind
  ready: boolean
  bridge: BridgeView | null
  off: boolean // bewusst ohne Puls
  setOff: (off: boolean) => void
}) {
  const hr = bridge?.hr
  const state = hr?.state ?? 'off'
  const asked = useRef(false)
  const [waited, setWaited] = useState(0)
  useDevices((s) => s.live[kind]) // bei jedem Messwert neu zeichnen
  const bpm = freshReading(kind)

  // Uhr suchen lassen, sobald das Gerät steht (und erneut, falls die Bridge neu gestartet ist)
  useEffect(() => {
    if (!ready || off || (asked.current && state !== 'off')) return
    const t = setTimeout(() => {
      asked.current = true
      setDeviceSession(kind, true)
    }, 300)
    return () => clearTimeout(t)
  }, [ready, off, state === 'off', kind]) // eslint-disable-line react-hooks/exhaustive-deps

  // Seite ohne Training verlassen: Uhr wieder freigeben
  useEffect(
    () => () => {
      if (asked.current && useLive.getState().devices[kind].phase === 'idle') setDeviceSession(kind, false)
    },
    [kind],
  )

  useEffect(() => {
    setWaited(0)
    const t = setInterval(() => setWaited((s) => s + 1), 1000)
    return () => clearInterval(t)
  }, [ready, state, off])

  const skip = () => {
    setOff(true)
    setDeviceSession(kind, false)
  }

  if (off) {
    return (
      <div className="flex items-center gap-3 rounded-2xl border border-line bg-panel/60 px-4 py-3 text-sm text-slate-400">
        <HeartPulse className="h-5 w-5 shrink-0" />
        <span className="flex-1">Training ohne Puls</span>
        <button onClick={() => setOff(false)} className="rounded-lg bg-white/10 px-3 py-2 font-semibold text-white">
          Uhr verbinden
        </button>
      </div>
    )
  }

  if (!ready) {
    return (
      <div className="flex items-center gap-3 rounded-2xl border border-line bg-panel/60 px-4 py-3 text-sm text-slate-500">
        <Watch className="h-5 w-5 shrink-0" /> Danach verbindet sich deine Pulsuhr. Leg sie schon an.
      </div>
    )
  }

  if (state === 'connected') {
    return (
      <div role="status" className="flex items-center gap-3 rounded-2xl border border-emerald-400/40 bg-emerald-400/10 px-4 py-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-emerald-400 text-ink">
          <Check className="h-5 w-5" strokeWidth={3} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-semibold text-white">{hr?.name || 'Pulsuhr'} verbunden</span>
          <span className="block text-sm text-slate-300">
            {bpm?.hr_source === 'sensor' && bpm.hr ? `Puls ${bpm.hr}` : 'Warte auf den ersten Pulswert …'}
          </span>
        </span>
        {hr?.sensors && (
          <button onClick={() => setDeviceSession(kind, true, { hr: 'choose' })} className="px-2 py-2 text-xs text-slate-400 hover:text-white">
            Andere Uhr
          </button>
        )}
      </div>
    )
  }

  const choose = state === 'choose'
  return (
    <div role="status" className="space-y-3 rounded-2xl border border-amber-400/40 bg-amber-400/5 p-4">
      <div className="flex items-start gap-3">
        <span className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-amber-400/10 text-amber-200">
          {!choose && <span className="absolute inset-0 animate-spin rounded-full border-2 border-transparent border-t-amber-400" />}
          <Watch className="h-5 w-5" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="text-lg font-semibold text-white">{choose ? 'Welche Uhr ist deine?' : 'Jetzt die Pulsuhr bereit machen'}</div>
          {!choose && (
            <ul className="mt-1 space-y-0.5 text-sm text-slate-300">
              <li>Uhr anlegen</li>
              <li>
                <b className="text-white">Apple Watch:</b> Sende-App starten, z. B. HeartCast
              </li>
              <li>
                <b className="text-white">Garmin:</b> „Herzfrequenz übertragen“ einschalten
              </li>
            </ul>
          )}
          {!choose && hr?.name && <div className="mt-1 text-xs text-slate-400">Suche zuerst {hr.name}</div>}
          {!choose && waited >= SLOW_S && (
            <div className="mt-2 text-sm text-amber-200">
              Noch keine Uhr gefunden. Zeigt die Sende-App einen Puls an, und ist sie nicht mit einem anderen Gerät verbunden?
              {hr && !hr.sensors && ' Außerdem braucht der Pi die Bridge ab Version 0.7.0.'}
            </div>
          )}
        </div>
      </div>
      {choose && <WatchList kind={kind} sensors={hr?.sensors ?? []} />}
      <div className="flex items-center justify-between gap-3 text-xs text-slate-500">
        <span>Du kannst schon starten, der Puls kommt dann dazu.</span>
        <button onClick={skip} className="shrink-0 px-2 py-2 text-slate-400 underline-offset-2 hover:text-white hover:underline">
          Ohne Puls
        </button>
      </div>
    </div>
  )
}
