// Einstellungen: Geräte (Bridges auf den Pis).

import clsx from 'clsx'
import {
  CheckCircle2,
  Copy,
  Cpu,
  RefreshCw,
  Wifi,
  WifiOff,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../auth/api'
import { Card, SectionTitle } from '../components/ui'
import { bridgeAction, useDevices, type BridgeView } from '../live/devices'

interface Setup {
  server: string
  port: number
  user: string
  password: string
  broker: boolean
}

function CopyRow({ label, value, secret }: { label: string; value: string; secret?: boolean }) {
  const [copied, setCopied] = useState(false)
  const [show, setShow] = useState(!secret)
  return (
    <div className="flex items-center justify-between gap-3 rounded-lg bg-ink/60 px-3 py-2">
      <div className="min-w-0">
        <div className="text-[11px] text-slate-500">{label}</div>
        <button
          type="button"
          onClick={() => setShow(true)}
          className="block max-w-full truncate text-left font-mono text-sm text-slate-200"
        >
          {show ? value : '•••••••••• (anzeigen)'}
        </button>
      </div>
      <button
        type="button"
        onClick={() =>
          navigator.clipboard?.writeText(value).then(() => {
            setCopied(true)
            setTimeout(() => setCopied(false), 1500)
          })
        }
        className="shrink-0 rounded-md p-1.5 text-slate-400 hover:bg-white/5 hover:text-white"
        title="Kopieren"
      >
        {copied ? <CheckCircle2 className="h-4 w-4 text-good" /> : <Copy className="h-4 w-4" />}
      </button>
    </div>
  )
}

const KIND_LABEL = { pm5: 'Rudergerät (PM5)', myrun: 'Laufband (MyRun)' } as const

function stateText(b: BridgeView): string {
  if (!b.online) return 'offline'
  if (b.state === 'paused') return 'pausiert'
  if (b.state === 'standby')
    return b.kind === 'pm5'
      ? 'PM5 ruht – verbindet sich, sobald du ihn einschaltest oder ein Training öffnest'
      : 'Laufband ruht – verbindet sich, sobald du ein Training öffnest'
  if (b.state === 'connected') return b.device?.name ? `verbunden mit ${b.device.name}` : 'Gerät verbunden'
  return b.known ? `sucht ${b.known.name || b.known.address} …` : 'sucht das Gerät …'
}

function BridgeRow({ b, isAdmin }: { b: BridgeView; isAdmin: boolean }) {
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const run = (action: 'rediscover' | 'pause' | 'resume') => {
    setBusy(action)
    setError(null)
    bridgeAction(b.bridge, action)
      .catch((e) => setError((e as Error).message))
      .finally(() => setBusy(null))
  }
  const ok = b.online && b.state === 'connected'
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-xl border border-line bg-panel-2/50 p-3">
      <div
        className={clsx(
          'flex h-10 w-10 shrink-0 items-center justify-center rounded-xl',
          ok ? 'bg-emerald-400/15 text-emerald-300' : b.online ? 'bg-amber-400/15 text-amber-300' : 'bg-white/5 text-slate-500',
        )}
      >
        {b.online ? <Wifi className="h-5 w-5" /> : <WifiOff className="h-5 w-5" />}
      </div>
      <div className="min-w-0 flex-1">
        <div className="font-semibold text-white">
          {b.bridge}
          <span className="ml-2 text-xs font-normal text-slate-400">{KIND_LABEL[b.kind] ?? b.kind}</span>
          {b.simulated && <span className="ml-2 rounded bg-amber-400/15 px-1.5 py-0.5 text-[10px] text-amber-200">Simulation</span>}
        </div>
        <div className="text-sm text-slate-400">
          {stateText(b)}
          {ok && b.device?.rssi != null && ` · Signal ${b.device.rssi} dBm`}
          {ok && b.kind === 'myrun' && (b.control ? ' · steuerbar' : ' · nur lesen')}
          {b.version && ` · v${b.version}`}
        </div>
        {error && <div className="mt-1 text-xs text-rose-300">{error}</div>}
      </div>
      {!b.online && isAdmin && (
        <button
          onClick={() => {
            if (!confirm(`Bridge ${b.bridge} aus der Liste entfernen? Meldet sie sich wieder, erscheint sie erneut.`)) return
            setBusy('forget')
            api(`/api/bridges/${encodeURIComponent(b.bridge)}`, { method: 'DELETE' })
              .catch((e) => setError((e as Error).message))
              .finally(() => setBusy(null))
          }}
          disabled={!!busy}
          className="rounded-lg border border-line px-3 py-1.5 text-xs font-semibold text-slate-300 disabled:opacity-50"
        >
          Entfernen
        </button>
      )}
      {b.online && (
        <div className="flex gap-2">
          {b.state === 'paused' ? (
            <button onClick={() => run('resume')} disabled={!!busy} className="rounded-lg border border-line px-3 py-1.5 text-xs font-semibold text-slate-200 disabled:opacity-50">
              Fortsetzen
            </button>
          ) : (
            <>
              <button onClick={() => run('rediscover')} disabled={!!busy} className="inline-flex items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-xs font-semibold text-slate-200 disabled:opacity-50" title="Gemerktes Gerät vergessen und neu suchen">
                <RefreshCw className={clsx('h-3.5 w-3.5', busy === 'rediscover' && 'animate-spin')} /> Neu suchen
              </button>
              {b.kind === 'pm5' && (
                <button onClick={() => run('pause')} disabled={!!busy} className="rounded-lg border border-line px-3 py-1.5 text-xs font-semibold text-slate-200 disabled:opacity-50" title="PM5 für ErgData oder Zwift freigeben">
                  Pausieren
                </button>
              )}
            </>
          )}
        </div>
      )}
    </div>
  )
}

export function DevicesSection({ isAdmin }: { isAdmin: boolean }) {
  const bridges = useDevices((s) => s.bridges)
  const broker = useDevices((s) => s.broker)
  const socket = useDevices((s) => s.socket)
  const [setup, setSetup] = useState<Setup | null>(null)
  const [rotating, setRotating] = useState(false)

  useEffect(() => {
    if (isAdmin) api<Setup>('/api/devices/setup').then(setSetup).catch(() => {})
  }, [isAdmin])

  const rotate = async () => {
    if (!confirm('Neues Bridge-Passwort erzeugen? Danach muss es auf jedem Pi in ~/.zulu-bridge/config.yaml eingetragen werden.')) return
    setRotating(true)
    try {
      setSetup(await api<Setup>('/api/devices/setup/rotate', { method: 'POST' }))
    } finally {
      setRotating(false)
    }
  }

  return (
    <section>
      <SectionTitle>
        <span className="inline-flex items-center gap-2">
          <Cpu className="h-4 w-4" /> Geräte
        </span>
      </SectionTitle>
      <Card className="space-y-4">
        <p className="text-sm text-slate-400">
          Je ein Raspberry Pi verbindet Rudergerät und Laufband per Bluetooth mit der App.{' '}
          {socket !== 'open'
            ? 'Verbindung zum Server wird aufgebaut …'
            : !broker
              ? 'Der MQTT-Broker ist nicht erreichbar.'
              : bridges.length === 0
                ? 'Noch hat sich keine Bridge gemeldet.'
                : ''}
        </p>
        {bridges.length > 0 && (
          <div className="space-y-2">
            {bridges.map((b) => (
              <BridgeRow key={b.bridge} b={b} isAdmin={isAdmin} />
            ))}
          </div>
        )}
        {isAdmin && setup && (
          <div className="space-y-2 border-t border-line pt-4">
            <div className="text-sm font-semibold text-white">Zugang für die Pis</div>
            <p className="text-xs leading-relaxed text-slate-500">
              Auf dem Pi: <code className="text-slate-300">~/rowrun/bridge/install.sh pm5 {setup.server}</code> (bzw.{' '}
              <code className="text-slate-300">myrun</code>) und dieses Passwort eingeben.{' '}
              {setup.server.startsWith('https://')
                ? 'Die Pis verbinden sich über den Reverse-Proxy (WebSocket-Unterstützung muss dort an sein).'
                : `Port ${setup.port} muss im Heimnetz erreichbar sein.`}
            </p>
            <div className="grid gap-2 sm:grid-cols-2">
              <CopyRow label="Server" value={setup.server} />
              <CopyRow label="Bridge-Passwort" value={setup.password} secret />
            </div>
            <button onClick={rotate} disabled={rotating} className="text-xs text-slate-400 underline disabled:opacity-50">
              Neues Passwort erzeugen
            </button>
          </div>
        )}
        <div className="text-xs text-slate-500">
          Demo ohne Gerät:{' '}
          <Link to="/live/run?demo=1" className="underline hover:text-slate-300">
            Laufen
          </Link>{' '}
          ·{' '}
          <Link to="/live/row?demo=1" className="underline hover:text-slate-300">
            Rudern
          </Link>
        </div>
      </Card>
    </section>
  )
}
