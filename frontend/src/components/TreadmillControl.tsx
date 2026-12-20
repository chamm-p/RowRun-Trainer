import clsx from 'clsx'
import { AnimatePresence, motion } from 'framer-motion'
import { Hand, Minus, Mountain, Plus, Square, Wand2 } from 'lucide-react'
import { useEffect, useRef, type ReactNode } from 'react'
import { useLive, type DeviceLive } from '../live/store'
import { bridgeFor, useDevices } from '../live/devices'
import { INCLINE_STEP, SPEED_STEP, type ControlMode } from '../live/treadmill'
import { fmtSpeed } from '../lib/format'
import { useProfile } from '../store/profile'

/** Taste, die beim Gedrückthalten wiederholt (für 0,1-km/h-Schritte). */
function RepeatButton({
  onStep,
  disabled,
  label,
  className,
  children,
}: {
  onStep: () => void
  disabled?: boolean
  label: string
  className?: string
  children: ReactNode
}) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const step = useRef(onStep)
  step.current = onStep
  const stop = () => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
  }
  useEffect(() => stop, [])
  const begin = () => {
    step.current()
    let delay = 380
    const again = () => {
      step.current()
      delay = Math.max(70, delay * 0.8)
      timer.current = setTimeout(again, delay)
    }
    timer.current = setTimeout(again, delay)
  }
  return (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      onPointerDown={(e) => {
        e.preventDefault()
        begin()
      }}
      onPointerUp={stop}
      onPointerLeave={stop}
      onPointerCancel={stop}
      onContextMenu={(e) => e.preventDefault()}
      className={clsx('select-none touch-none disabled:opacity-30', className)}
    >
      {children}
    </button>
  )
}

const MODES: { mode: ControlMode; label: string; icon: ReactNode }[] = [
  { mode: 'off', label: 'Aus', icon: null },
  { mode: 'manual', label: 'Manuell', icon: <Hand className="h-3.5 w-3.5" /> },
  { mode: 'auto', label: 'Automatik', icon: <Wand2 className="h-3.5 w-3.5" /> },
]

export function ModeSwitch({ value, onChange, dark }: { value: ControlMode; onChange: (m: ControlMode) => void; dark?: boolean }) {
  return (
    <div className={clsx('inline-flex rounded-xl border p-1', dark ? 'border-white/15 bg-black/40' : 'border-line bg-panel-2')}>
      {MODES.map((m) => (
        <button
          key={m.mode}
          type="button"
          onClick={() => onChange(m.mode)}
          className={clsx(
            'inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-semibold transition',
            value === m.mode ? 'bg-run text-ink' : 'text-slate-300 hover:text-white',
          )}
        >
          {m.icon}
          {m.label}
        </button>
      ))}
    </div>
  )
}

/** Angekündigte Änderung der Automatik („In 3 s: 10,5 km/h · 4 %“). */
export function PendingBanner({ dev, dark }: { dev: DeviceLive; dark?: boolean }) {
  const p = dev.control.pending
  const t = dev.current?.t ?? 0
  const left = p ? Math.max(0, Math.ceil(p.at - t)) : 0
  const cur = dev.control.target
  return (
    <AnimatePresence>
      {p && (
        <motion.div
          initial={{ opacity: 0, y: -6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0 }}
          className={clsx(
            'flex items-center gap-3 rounded-xl border px-3 py-2 text-sm font-semibold',
            dark ? 'border-amber-300/40 bg-black/60 text-amber-200' : 'border-amber-400/40 bg-amber-400/10 text-amber-200',
          )}
        >
          <span className="flex h-8 w-8 items-center justify-center rounded-full bg-amber-400 text-lg font-bold text-ink tabular-nums">
            {left}
          </span>
          <span>
            Gleich:{' '}
            {cur && Math.abs(p.speed - cur.speed) >= 0.05 && <>{fmtSpeed(p.speed)} km/h </>}
            {cur && Math.abs(p.incline - cur.incline) >= 0.25 && <>· {fmtSpeed(p.incline)} % Steigung</>}
          </span>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

/**
 * Bedienfeld fürs Laufband: Tempo und Steigung, Modus, Stopp.
 * `compact` ist die Variante für die Vollbild-Einblendung über dem Video.
 */
export function TreadmillControl({ dev, compact = false }: { dev: DeviceLive; compact?: boolean }) {
  const setMode = useLive((s) => s.setControlMode)
  const nudge = useLive((s) => s.nudgeBelt)
  const stopBelt = useLive((s) => s.stopBelt)
  const maxSpeed = useProfile((s) => s.profile?.max_speed_kmh ?? 16)
  const c = dev.control
  const speed = c.target?.speed ?? dev.current?.speed_kmh ?? 0
  const incline = c.target?.incline ?? dev.current?.incline_pct ?? 0
  const disabled = dev.phase === 'finished' || dev.phase === 'idle'
  const bridge = useDevices((s) => bridgeFor('myrun', s.bridges))
  const canControl = dev.status.simulated || !!bridge?.control
  const bridgeError = useDevices((s) => (dev.status.simulated ? undefined : s.live.myrun?.control_error))

  const btn = compact
    ? 'flex h-14 w-14 items-center justify-center rounded-2xl bg-white/15 text-white backdrop-blur active:bg-white/30'
    : 'flex h-12 w-12 items-center justify-center rounded-xl border border-line bg-panel-2 text-white active:bg-white/10'
  const bigBtn = compact
    ? 'flex h-14 items-center justify-center rounded-2xl bg-white/10 px-3 text-sm font-bold text-white backdrop-blur active:bg-white/30'
    : 'flex h-12 items-center justify-center rounded-xl border border-line bg-panel-2 px-3 text-sm font-semibold text-slate-200 active:bg-white/10'

  const speedRow = (
    <div className="flex items-center gap-2">
      <RepeatButton label="Auf den nächsten ganzen km/h-Wert runter" className={bigBtn} disabled={disabled} onStep={() => nudge('myrun', -1, 0, true)}>
        −1
      </RepeatButton>
      <RepeatButton label="0,1 km/h langsamer" className={btn} disabled={disabled} onStep={() => nudge('myrun', -SPEED_STEP, 0)}>
        <Minus className="h-5 w-5" />
      </RepeatButton>
      <div className={clsx('min-w-[5.5rem] text-center', compact && 'min-w-[6.5rem]')}>
        <div className={clsx('font-semibold tabular-nums text-white', compact ? 'text-4xl' : 'text-3xl')}>{fmtSpeed(speed)}</div>
        <div className="text-xs text-slate-400">km/h</div>
      </div>
      <RepeatButton label="0,1 km/h schneller" className={btn} disabled={disabled} onStep={() => nudge('myrun', SPEED_STEP, 0)}>
        <Plus className="h-5 w-5" />
      </RepeatButton>
      <RepeatButton label="Auf den nächsten ganzen km/h-Wert hoch" className={bigBtn} disabled={disabled} onStep={() => nudge('myrun', 1, 0, true)}>
        +1
      </RepeatButton>
    </div>
  )
  const inclineRow = (
    <div className="flex items-center gap-2">
      <RepeatButton label="Steigung 0,5 % weniger" className={btn} disabled={disabled} onStep={() => nudge('myrun', 0, -INCLINE_STEP)}>
        <Minus className="h-5 w-5" />
      </RepeatButton>
      <div className={clsx('min-w-[4.5rem] text-center', compact && 'min-w-[5rem]')}>
        <div className={clsx('font-semibold tabular-nums text-white', compact ? 'text-4xl' : 'text-3xl')}>{fmtSpeed(incline)}</div>
        <div className="flex items-center justify-center gap-1 text-xs text-slate-400">
          <Mountain className="h-3 w-3" /> %
        </div>
      </div>
      <RepeatButton label="Steigung 0,5 % mehr" className={btn} disabled={disabled} onStep={() => nudge('myrun', 0, INCLINE_STEP)}>
        <Plus className="h-5 w-5" />
      </RepeatButton>
    </div>
  )

  const errorText = c.error ?? bridgeError
  const error = errorText ? (
    <div className="rounded-xl border border-rose-400/30 bg-rose-500/10 px-3 py-2 text-sm text-rose-200">
      {errorText.startsWith('Am Laufband') ? errorText : `Laufband reagiert nicht: ${errorText}`}
    </div>
  ) : null

  if (!canControl) {
    if (compact) return null
    return (
      <div className="rounded-3xl border border-line bg-panel/80 p-4 text-sm text-slate-400">
        <div className="text-xs font-semibold uppercase tracking-wider text-slate-400">Laufband steuern</div>
        Dieses Laufband lässt sich über die Bridge nicht steuern. Tempo und Steigung stellst du am Gerät ein.
      </div>
    )
  }

  if (compact) {
    return (
      <div className="flex flex-col items-center gap-3">
        {error}
        <div className="flex flex-wrap items-center justify-center gap-x-6 gap-y-3">
          {speedRow}
          {inclineRow}
        </div>
      </div>
    )
  }

  return (
    <div className="rounded-3xl border border-line bg-panel/80 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="text-xs font-semibold uppercase tracking-wider text-slate-400">Laufband steuern</div>
          <div className="text-xs text-slate-500">
            {c.mode === 'off'
              ? 'Du stellst Tempo und Steigung am Laufband selbst ein.'
              : c.mode === 'auto'
                ? 'Folgt dem Plan – jede Änderung wird 3 s vorher angekündigt.'
                : 'Tempo und Steigung über die Tasten (gedrückt halten = schneller).'}
          </div>
        </div>
        <ModeSwitch value={c.mode} onChange={(m) => setMode('myrun', m)} />
      </div>
      {c.mode !== 'off' && (
        <>
          <div className="mt-3 space-y-2">
            {error}
            <PendingBanner dev={dev} />
          </div>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-4">
            {speedRow}
            {inclineRow}
            <button
              type="button"
              onClick={() => stopBelt('myrun')}
              className="flex h-12 items-center gap-2 rounded-xl bg-rose-500 px-4 font-bold text-white active:bg-rose-600"
            >
              <Square className="h-4 w-4 fill-current" /> Band stoppen
            </button>
          </div>
          <p className="mt-3 text-[11px] leading-snug text-slate-500">
            Höchstens {fmtSpeed(maxSpeed)} km/h (Profil), Steigung 0–12 %. Der Not-Aus am Laufband hat immer Vorrang.
            Ohne Bridge wird die Steuerung nur simuliert.
          </p>
        </>
      )}
    </div>
  )
}