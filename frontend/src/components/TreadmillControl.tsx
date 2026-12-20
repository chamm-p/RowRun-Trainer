import clsx from 'clsx'
import { AnimatePresence, motion } from 'framer-motion'
import { ChevronDown, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, ChevronUp } from 'lucide-react'
import { useEffect, useRef, type ReactNode } from 'react'
import { useLive, type DeviceLive } from '../live/store'
import { bridgeFor, useDevices } from '../live/devices'
import { INCLINE_STEP, SPEED_STEP } from '../live/treadmill'
import { fmtSpeed } from '../lib/format'

/** Taste, die beim Gedrückthalten wiederholt (für 0,1-km/h-Schritte). */
export function RepeatButton({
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

/** Kann die App das Laufband gerade steuern? (Bridge mit Steuerung oder Simulation, Modus nicht „aus“) */
export function useCanSteer(dev: DeviceLive): boolean {
  const bridge = useDevices((s) => bridgeFor('myrun', s.bridges))
  return dev.control.mode !== 'off' && (dev.status.simulated || !!bridge?.control)
}

const KEY = 'flex items-center justify-center rounded-2xl bg-white/10 font-bold text-white transition-colors active:bg-white/25'

/** Tempo: « » springen auf den nächsten ganzen Wert, −/+ in 0,1er-Schritten (gedrückt halten = schneller). */
export function SpeedKeys({ dev, size = 'lg', whole = true }: { dev: DeviceLive; size?: 'lg' | 'md'; whole?: boolean }) {
  const nudge = useLive((s) => s.nudgeBelt)
  const disabled = dev.phase === 'finished' || dev.phase === 'idle'
  const speed = dev.control.target?.speed ?? dev.current?.speed_kmh ?? 0
  const h = size === 'lg' ? 'h-16 min-w-16 text-lg' : 'h-14 min-w-12 text-base'
  return (
    <div className="flex items-center gap-1.5">
      {whole && (
        <RepeatButton label="Auf den nächsten ganzen km/h-Wert runter" className={clsx(KEY, h)} disabled={disabled} onStep={() => nudge('myrun', -1, 0, true)}>
          <ChevronsLeft className="h-7 w-7" />
        </RepeatButton>
      )}
      <RepeatButton label="0,1 km/h langsamer" className={clsx(KEY, h)} disabled={disabled} onStep={() => nudge('myrun', -SPEED_STEP, 0)}>
        <ChevronLeft className="h-7 w-7" />
      </RepeatButton>
      <div className={clsx('text-center', size === 'lg' ? 'min-w-[5.5rem]' : 'min-w-[4rem]')}>
        <div className={clsx('font-semibold leading-none tabular-nums text-white', size === 'lg' ? 'text-4xl' : 'text-3xl')}>
          {fmtSpeed(speed)}
        </div>
        <div className="mt-0.5 text-[11px] text-slate-400">km/h</div>
      </div>
      <RepeatButton label="0,1 km/h schneller" className={clsx(KEY, h)} disabled={disabled} onStep={() => nudge('myrun', SPEED_STEP, 0)}>
        <ChevronRight className="h-7 w-7" />
      </RepeatButton>
      {whole && (
        <RepeatButton label="Auf den nächsten ganzen km/h-Wert hoch" className={clsx(KEY, h)} disabled={disabled} onStep={() => nudge('myrun', 1, 0, true)}>
          <ChevronsRight className="h-7 w-7" />
        </RepeatButton>
      )}
    </div>
  )
}

/** Steigung in 0,5-%-Schritten. */
export function InclineKeys({ dev, size = 'lg' }: { dev: DeviceLive; size?: 'lg' | 'md' }) {
  const nudge = useLive((s) => s.nudgeBelt)
  const disabled = dev.phase === 'finished' || dev.phase === 'idle'
  const incline = dev.control.target?.incline ?? dev.current?.incline_pct ?? 0
  const h = size === 'lg' ? 'h-16 min-w-16' : 'h-14 min-w-12'
  return (
    <div className="flex items-center gap-1.5">
      <RepeatButton label="Steigung 0,5 % weniger" className={clsx(KEY, h)} disabled={disabled} onStep={() => nudge('myrun', 0, -INCLINE_STEP)}>
        <ChevronDown className="h-7 w-7" />
      </RepeatButton>
      <div className={clsx('text-center', size === 'lg' ? 'min-w-[4.5rem]' : 'min-w-[3.5rem]')}>
        <div className={clsx('font-semibold leading-none tabular-nums text-white', size === 'lg' ? 'text-4xl' : 'text-3xl')}>
          {fmtSpeed(incline)}
        </div>
        <div className="mt-0.5 text-[11px] text-slate-400">% Steigung</div>
      </div>
      <RepeatButton label="Steigung 0,5 % mehr" className={clsx(KEY, h)} disabled={disabled} onStep={() => nudge('myrun', 0, INCLINE_STEP)}>
        <ChevronUp className="h-7 w-7" />
      </RepeatButton>
    </div>
  )
}

/** Angekündigte Änderung der Automatik („Gleich 10,5 km/h · 4 %“) mit Sekunden-Countdown. */
export function PendingBanner({ dev }: { dev: DeviceLive }) {
  const p = dev.control.pending
  const t = dev.current?.t ?? 0
  const left = p ? Math.max(0, Math.ceil(p.at - t)) : 0
  const cur = dev.control.target
  return (
    <AnimatePresence>
      {p && (
        <motion.div
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0 }}
          className="mx-auto flex w-fit items-center gap-2.5 rounded-full border border-amber-300/40 bg-black/75 py-1.5 pl-1.5 pr-4 text-sm font-semibold text-amber-200 backdrop-blur"
        >
          <span className="flex h-7 w-7 items-center justify-center rounded-full bg-amber-400 font-bold text-ink tabular-nums">{left}</span>
          Gleich
          {cur && Math.abs(p.speed - cur.speed) >= 0.05 && <span>{fmtSpeed(p.speed)} km/h</span>}
          {cur && Math.abs(p.incline - cur.incline) >= 0.25 && <span>· {fmtSpeed(p.incline)} %</span>}
        </motion.div>
      )}
    </AnimatePresence>
  )
}

/** Letzter Fehler beim Steuern (App oder Bridge), als Text für die Anzeige. */
export function useControlError(dev: DeviceLive): string | null {
  const bridgeError = useDevices((s) => (dev.status.simulated ? undefined : s.live.myrun?.control_error))
  const e = dev.control.error ?? bridgeError ?? null
  if (!e || dev.control.mode === 'off') return null
  return e.startsWith('Am Laufband') ? e : `Laufband reagiert nicht: ${e}`
}
