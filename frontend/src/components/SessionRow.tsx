import clsx from 'clsx'
import { ChevronRight, Flame, Heart } from 'lucide-react'
import { Link } from 'react-router-dom'
import type { SessionSummary } from '../live/types'
import { fmtDate, fmtKm, fmtMeters, fmtPace500, fmtSpeed, fmtTime } from '../lib/format'
import { KindBadge } from './ui'

export function SessionRow({ s }: { s: SessionSummary }) {
  const gap = s.ghost_gap_m
  return (
    <Link to={`/history/${s.id}`} className="flex items-center gap-3 rounded-2xl border border-line bg-panel/80 p-3 transition hover:border-white/20 md:p-4">
      <KindBadge kind={s.kind} />
      <div className="min-w-0 flex-1">
        <div className="truncate font-medium text-white">{s.title}</div>
        <div className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-slate-400">
          <span>{fmtDate(s.started_at)}</span>
          <span>{fmtTime(s.duration_s)}</span>
          {s.avg_hr != null && (
            <span className="inline-flex items-center gap-1">
              <Heart className="h-3 w-3 text-rose-400" />
              {s.avg_hr}
            </span>
          )}
          {s.calories > 0 && (
            <span className="inline-flex items-center gap-1">
              <Flame className="h-3 w-3 text-orange-400" />
              {Math.round(s.calories)} kcal
            </span>
          )}
        </div>
      </div>
      <div className="text-right">
        <div className="font-semibold tabular-nums text-white">
          {s.kind === 'pm5' ? fmtMeters(s.distance_m) : fmtKm(s.distance_m)}
        </div>
        <div className="text-xs tabular-nums text-slate-400">
          {s.kind === 'pm5' ? `${fmtPace500(s.avg_pace_s_per_500m)} /500` : `${fmtSpeed(s.avg_speed_kmh)} km/h${s.avg_incline_pct ? ` · ${fmtSpeed(s.avg_incline_pct)} %` : ""}`}
        </div>
      </div>
      {gap != null && (
        <div
          className={clsx(
            'hidden w-16 text-right text-xs font-semibold tabular-nums sm:block',
            gap >= 0 ? 'text-good' : 'text-bad',
          )}
          title="Abstand zum Plan am Ende"
        >
          {gap >= 0 ? '+' : '−'}
          {Math.abs(gap)} m
        </div>
      )}
      <ChevronRight className="h-4 w-4 shrink-0 text-slate-600" />
    </Link>
  )
}
