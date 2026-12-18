import type { DeviceKind } from '../live/types'

// Klassen stehen ausgeschrieben hier, damit Tailwind sie findet.
export const THEME = {
  pm5: {
    label: 'Rudern',
    device: 'Concept2 PM5',
    path: 'row',
    hex: '#22d3ee',
    text: 'text-row',
    bg: 'bg-row',
    soft: 'bg-row/10',
    border: 'border-row/30',
    gradient: 'from-row/25 via-row/5 to-transparent',
    button: 'bg-row text-ink hover:bg-cyan-300',
  },
  myrun: {
    label: 'Laufen',
    device: 'Technogym MyRun',
    path: 'run',
    hex: '#fb923c',
    text: 'text-run',
    bg: 'bg-run',
    soft: 'bg-run/10',
    border: 'border-run/30',
    gradient: 'from-run/25 via-run/5 to-transparent',
    button: 'bg-run text-ink hover:bg-orange-300',
  },
} as const

export function kindFromPath(p: string | undefined): DeviceKind | null {
  if (p === 'row') return 'pm5'
  if (p === 'run') return 'myrun'
  return null
}

export const INTENSITY_STYLE = {
  locker: 'bg-emerald-400/15 text-emerald-300',
  mittel: 'bg-amber-400/15 text-amber-300',
  hart: 'bg-rose-400/15 text-rose-300',
} as const
