import clsx from 'clsx'
import { motion } from 'framer-motion'
import { Ghost } from 'lucide-react'
import type { DeviceKind } from '../live/types'
import { THEME } from '../lib/theme'
import { KindIcon } from './ui'

const RANGE_M = 60 // sichtbarer Bereich: ± 60 m um dich herum

/**
 * 2D-Wettkampf gegen den Plan. Du bist in der Mitte, der „Geist“ fährt exakt nach Plan.
 * Vorstufe des späteren 3D-Modus – gleiche Daten, andere Darstellung.
 */
export function GhostRace({ kind, gap }: { kind: DeviceKind; gap: number }) {
  const theme = THEME[kind]
  const ahead = gap >= 0
  // Geist relativ zu dir: bist du vorne, liegt der Geist links (hinter dir).
  const ghostPos = 50 - (Math.max(-RANGE_M, Math.min(RANGE_M, gap)) / RANGE_M) * 42
  const close = Math.abs(gap) < 3

  return (
    <div className="rounded-2xl border border-line bg-panel/80 p-4">
      <div className="flex items-baseline justify-between">
        <div className="text-xs font-semibold uppercase tracking-wider text-slate-400">Rennen gegen den Plan</div>
        <motion.div
          key={close ? 'close' : ahead ? 'ahead' : 'behind'}
          initial={{ scale: 0.8, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          className={clsx(
            'text-2xl font-bold tabular-nums',
            close ? 'text-slate-200' : ahead ? 'text-good' : 'text-bad',
          )}
        >
          {close ? 'Kopf an Kopf' : `${ahead ? '+' : '−'}${Math.abs(gap).toFixed(0)} m`}
        </motion.div>
      </div>

      <div
        className={clsx(
          'relative mt-4 h-24 overflow-hidden rounded-xl border',
          kind === 'pm5' ? 'border-cyan-900/60 bg-cyan-950/40' : 'border-orange-900/50 bg-orange-950/30',
        )}
      >
        {/* Bahnmarkierungen bewegen sich, damit es nach Fahrt aussieht */}
        <div className="absolute inset-0 animate-[lane_1.2s_linear_infinite] bg-[repeating-linear-gradient(90deg,transparent_0_46px,rgba(255,255,255,0.06)_46px_48px)]" />
        <div className="absolute inset-x-0 top-1/2 border-t border-dashed border-white/10" />

        {/* Geist */}
        <motion.div
          className="absolute top-[18%] -translate-x-1/2"
          animate={{ left: `${ghostPos}%` }}
          transition={{ type: 'spring', stiffness: 60, damping: 18 }}
        >
          <div className="flex flex-col items-center gap-1 opacity-70">
            <Ghost className="h-6 w-6 text-slate-300" />
            <span className="text-[10px] font-medium text-slate-400">Plan</span>
          </div>
        </motion.div>

        {/* Du */}
        <div className="absolute bottom-[14%] left-1/2 -translate-x-1/2">
          <div className="flex flex-col items-center gap-1">
            <div className={clsx('rounded-full p-1.5 shadow-lg', theme.bg)} style={{ boxShadow: `0 0 18px ${theme.hex}` }}>
              <KindIcon kind={kind} className="h-4 w-4 text-ink!" />
            </div>
          </div>
        </div>
      </div>
      <div className="mt-2 text-center text-xs text-slate-500">
        {close ? 'Genau im Plan – halte das Tempo!' : ahead ? 'Du liegst vor dem Plan' : 'Der Plan liegt vorne – dranbleiben!'}
      </div>
    </div>
  )
}
