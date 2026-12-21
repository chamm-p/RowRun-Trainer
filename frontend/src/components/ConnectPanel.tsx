// Verbindungsprüfung vor dem Training: Server → Bridge → gemerktes Gerät.
// Erst wenn alles steht, lässt sich das Training starten.

import clsx from 'clsx'
import { motion } from 'framer-motion'
import { Bluetooth, Check, Loader2, RotateCw, Server, TriangleAlert, Wifi } from 'lucide-react'
import { useEffect, useState } from 'react'
import { bridgeAction, bridgeFor, deviceReady, retryConnection, useDevices, type BridgeView } from '../live/devices'
import type { DeviceKind } from '../live/types'

const DEVICE = { pm5: 'PM5', myrun: 'Laufband' } as const
const GRACE_S = 5 // so lange gilt „noch keine Bridge“ als Aufbau, nicht als Fehler
const SLOW_S = 30 // danach Tipps zur Fehlersuche zeigen

export type Stage = 'server' | 'bridge' | 'paused' | 'device' | 'ready'

export function useConnection(kind: DeviceKind): { stage: Stage; bridge: BridgeView | null } {
  const devices = useDevices()
  const [, setNow] = useState(0)
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000) // Frische der Werte neu prüfen
    return () => clearInterval(t)
  }, [])
  const bridge = bridgeFor(kind, devices.bridges)
  const stage: Stage =
    devices.socket !== 'open' || !devices.broker
      ? 'server'
      : !bridge
        ? 'bridge'
        : bridge.state === 'paused'
          ? 'paused'
          : deviceReady(kind, devices)
            ? 'ready'
            : 'device'
  return { stage, bridge }
}

function Node({ icon: Icon, label, state }: { icon: typeof Wifi; label: string; state: 'done' | 'busy' | 'error' | 'todo' }) {
  return (
    <div className="flex w-20 flex-col items-center gap-1.5">
      <div
        className={clsx(
          'relative flex h-12 w-12 items-center justify-center rounded-full border-2 transition-colors duration-500',
          state === 'done' && 'border-emerald-400 bg-emerald-400/15 text-emerald-300',
          state === 'busy' && 'border-amber-400/40 bg-amber-400/10 text-amber-200',
          state === 'error' && 'border-rose-400 bg-rose-500/15 text-rose-300',
          state === 'todo' && 'border-line bg-panel-2 text-slate-500',
        )}
      >
        {state === 'busy' && <span className="absolute -inset-0.5 animate-spin rounded-full border-2 border-transparent border-t-amber-400" />}
        <Icon className="h-5 w-5" />
        {state === 'done' && (
          <span className="absolute -bottom-1 -right-1 flex h-5 w-5 items-center justify-center rounded-full bg-emerald-400 text-ink">
            <Check className="h-3.5 w-3.5" strokeWidth={3} />
          </span>
        )}
      </div>
      <span className={clsx('text-xs font-medium', state === 'todo' ? 'text-slate-500' : 'text-slate-300')}>{label}</span>
    </div>
  )
}

function Line({ on }: { on: boolean }) {
  return <div className={clsx('mt-6 h-0.5 flex-1 rounded-full transition-colors duration-500', on ? 'bg-emerald-400' : 'bg-line')} />
}

export function ConnectPanel({ kind, stage, bridge }: { kind: DeviceKind; stage: Stage; bridge: BridgeView | null }) {
  const [waited, setWaited] = useState(0)
  const [attempt, setAttempt] = useState(0)
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const device = DEVICE[kind]
  const known = bridge?.known ?? bridge?.device ?? null
  const name = known ? known.name || device : null

  useEffect(() => {
    setWaited(0)
    const t = setInterval(() => setWaited((s) => s + 1), 1000)
    return () => clearInterval(t)
  }, [stage, known?.address, attempt])

  const act = (action: 'rediscover' | 'resume') => {
    if (!bridge) return
    setBusy(true)
    setError(null)
    bridgeAction(bridge.bridge, action)
      .then(() => setAsking(false))
      .catch((e: Error) => setError(e.message))
      .finally(() => setBusy(false))
  }

  const retry = () => {
    setError(null)
    setBusy(true)
    retryConnection(kind)
      .catch((e: Error) => setError(e.message))
      .finally(() => {
        setBusy(false)
        setAttempt((n) => n + 1) // Anzeige zurück auf „verbindet“
      })
  }

  const slow = stage === 'device' && waited >= SLOW_S
  const failed = stage === 'paused' || slow || ((stage === 'server' || stage === 'bridge') && waited >= GRACE_S)
  const on = kind === 'pm5' ? 'PM5 mit einer Taste einschalten' : 'Laufband einschalten'

  let title = ''
  let hint: string | null = null
  if (stage === 'ready') {
    title = `${name ?? device} verbunden`
    const hr = bridge?.hr
    hint =
      [
        bridge?.simulated && 'Bridge im Simulationsmodus',
        hr && hr.state !== 'off' && (hr.state === 'connected' ? `Puls: ${hr.name}` : 'Pulssensor wird gesucht'),
        kind === 'myrun' && 'Start am Laufband startet sofort',
      ]
        .filter(Boolean)
        .join(' · ') || null
  } else if (stage === 'server') {
    title = failed ? 'Server nicht erreichbar' : 'Verbinde mit dem Server …'
    hint = failed ? 'WLAN prüfen. Es wird weiter versucht.' : null
  } else if (stage === 'bridge') {
    title = failed ? 'Bridge ist offline' : 'Suche Bridge …'
    hint = failed ? `Der Raspberry Pi am ${kind === 'pm5' ? 'Rudergerät' : 'Laufband'} meldet sich nicht. Hat er Strom und WLAN?` : null
  } else if (stage === 'paused') {
    title = 'Bridge ist pausiert'
    hint = `${device} ist für andere Apps freigegeben.`
  } else {
    title = slow
      ? `${name ?? device} nicht gefunden`
      : bridge?.state === 'connected' ? 'Warte auf Messwerte …' : name ? `Verbinde mit ${name} …` : `Suche ${device} …`
    hint = slow
      ? `${on}. Ist es noch mit einer anderen App oder einem anderen Tablet verbunden?${name ? ' Falls es ein neues Gerät ist: „Anderes Gerät“.' : ''}`
      : on
  }

  return (
    <div
      role="status"
      className={clsx(
        'rounded-2xl border p-4 transition-colors duration-500',
        stage === 'ready'
          ? 'border-emerald-400/40 bg-emerald-400/10'
          : failed
            ? 'border-rose-400/40 bg-rose-500/10'
            : 'border-amber-400/40 bg-amber-400/5',
      )}
    >
      <div className="mx-auto flex max-w-sm items-start">
        <Node icon={Server} label="Server" state={stage !== 'server' ? 'done' : failed ? 'error' : 'busy'} />
        <Line on={stage !== 'server'} />
        <Node
          icon={Wifi}
          label="Bridge"
          state={
            stage === 'server' ? 'todo' : stage === 'device' || stage === 'ready' ? 'done' : failed ? 'error' : 'busy'
          }
        />
        <Line on={stage === 'device' || stage === 'ready'} />
        <Node icon={Bluetooth} label={device} state={stage === 'ready' ? 'done' : slow ? 'error' : stage === 'device' ? 'busy' : 'todo'} />
      </div>

      <motion.div key={title} initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} className="mt-3 text-center">
        <div className="flex items-center justify-center gap-2 text-lg font-semibold text-white">
          {failed && <TriangleAlert className="h-5 w-5 shrink-0 text-rose-300" />}
          {title}
        </div>
        {hint && <div className={clsx('mt-0.5 text-sm', failed ? 'text-rose-100/80' : 'text-slate-400')}>{hint}</div>}
      </motion.div>

      {error && <div className="mt-2 text-center text-sm text-rose-300">{error}</div>}

      {failed && stage !== 'paused' && (
        <div className="mt-3 text-center">
          <button
            disabled={busy}
            onClick={retry}
            className="inline-flex items-center gap-2 rounded-xl bg-white px-5 py-2.5 font-semibold text-ink active:scale-[0.98] disabled:opacity-60"
          >
            <RotateCw className={clsx('h-4 w-4', busy && 'animate-spin')} /> Erneut verbinden
          </button>
        </div>
      )}

      {stage === 'paused' && (
        <div className="mt-3 text-center">
          <button
            disabled={busy}
            onClick={() => act('resume')}
            className="rounded-xl bg-white/10 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
          >
            Fortsetzen
          </button>
        </div>
      )}

      {name && !bridge?.simulated && (stage === 'device' || stage === 'ready') && (
        <div className="mt-2 text-center">
          {asking ? (
            <div className="rounded-xl bg-ink/40 p-3 text-sm text-slate-300">
              <b className="text-white">{name}</b> vergessen und neu suchen? Das alte Gerät dabei ausgeschaltet lassen.
              <div className="mt-2 flex justify-center gap-2">
                <button onClick={() => setAsking(false)} className="rounded-lg border border-line px-3 py-2 font-semibold text-slate-300">
                  Abbrechen
                </button>
                <button
                  disabled={busy}
                  onClick={() => act('rediscover')}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-white/15 px-3 py-2 font-semibold text-white disabled:opacity-50"
                >
                  {busy && <Loader2 className="h-4 w-4 animate-spin" />} Neu suchen
                </button>
              </div>
            </div>
          ) : (
            <button onClick={() => setAsking(true)} className="px-3 py-1.5 text-xs text-slate-500 underline-offset-2 hover:text-slate-300 hover:underline">
              Anderes Gerät
            </button>
          )}
        </div>
      )}
    </div>
  )
}
