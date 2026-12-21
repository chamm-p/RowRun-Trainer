import clsx from 'clsx'
import { CheckCircle2, Dumbbell, StretchHorizontal } from 'lucide-react'
import { Link } from 'react-router-dom'
import { EXTRA_LABEL, extraDone, extrasLink, type ExtraKind, type Extras } from '../store/extras'

const ICON = { strength: Dumbbell, stretch: StretchHorizontal }

/** Kraft und Dehnen nach der Einheit: als kleine Hinweise oder als Knöpfe zum Starten. */
export function ExtrasLinks({ psId, part, after, big = false }: { psId: string; part: number; after?: Extras; big?: boolean }) {
  if (!after) return null
  const kinds = (['strength', 'stretch'] as ExtraKind[]).filter((k) => after[k])
  if (!kinds.length) return null
  return (
    <div className={clsx('flex flex-wrap gap-2', big && 'gap-3')}>
      {kinds.map((k) => {
        const Icon = ICON[k]
        const done = extraDone(psId, k)
        return (
          <Link
            key={k}
            to={extrasLink(psId, part, k)}
            onClick={(e) => e.stopPropagation()}
            className={clsx(
              'inline-flex items-center gap-1.5 rounded-full border font-medium transition',
              big ? 'px-4 py-2.5 text-sm' : 'px-2.5 py-1 text-xs',
              done ? 'border-good/40 text-good' : 'border-line bg-white/5 text-slate-200 hover:bg-white/10',
            )}
          >
            {done ? <CheckCircle2 className="h-3.5 w-3.5" /> : <Icon className="h-3.5 w-3.5" />}
            {big ? 'Jetzt: ' : '+ '}
            {EXTRA_LABEL[k]} · {after[k]!.minutes} min
          </Link>
        )
      })}
    </div>
  )
}
