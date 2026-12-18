import clsx from 'clsx'
import { Footprints, Waves } from 'lucide-react'
import type { ReactNode } from 'react'
import type { DeviceKind } from '../live/types'
import { THEME } from '../lib/theme'

export function KindIcon({ kind, className }: { kind: DeviceKind; className?: string }) {
  const Icon = kind === 'pm5' ? Waves : Footprints
  return <Icon className={clsx(THEME[kind].text, className)} />
}

export function KindBadge({ kind, size = 'md' }: { kind: DeviceKind; size?: 'md' | 'lg' }) {
  return (
    <div
      className={clsx(
        'flex shrink-0 items-center justify-center rounded-xl border',
        THEME[kind].soft,
        THEME[kind].border,
        size === 'lg' ? 'h-12 w-12' : 'h-10 w-10',
      )}
    >
      <KindIcon kind={kind} className={size === 'lg' ? 'h-6 w-6' : 'h-5 w-5'} />
    </div>
  )
}

export function Card({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={clsx('rounded-2xl border border-line bg-panel/80 p-4 md:p-5', className)}>{children}</div>
}

export function SectionTitle({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="mb-3 flex items-end justify-between gap-3">
      <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-400">{children}</h2>
      {action}
    </div>
  )
}

export function StatTile({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <div className="rounded-2xl border border-line bg-panel/80 p-4">
      <div className="text-xs font-medium text-slate-400">{label}</div>
      <div className="mt-1 text-2xl font-semibold tabular-nums text-white">{value}</div>
      {sub && <div className="mt-0.5 text-xs text-slate-500">{sub}</div>}
    </div>
  )
}

export function Chip({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <span className={clsx('inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium', className)}>
      {children}
    </span>
  )
}
