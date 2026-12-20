import { ArrowLeft, Loader2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { api } from '../auth/api'
import { SessionReport } from '../components/SessionReport'
import { KindBadge } from '../components/ui'
import type { SessionSummary } from '../live/types'
import { fmtDate } from '../lib/format'

/** Gespeicherte Einheit mit kompletter Auswertung. */
export default function SessionDetail() {
  const { id } = useParams()
  const [s, setS] = useState<SessionSummary | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let alive = true
    api<SessionSummary>(`/api/sessions/${id}`)
      .then((r) => alive && setS(r))
      .catch((e: Error) => alive && setError(e.message))
    return () => {
      alive = false
    }
  }, [id])

  return (
    <div className="space-y-5">
      <Link to="/history" className="inline-flex items-center gap-1.5 text-sm text-slate-400 hover:text-white">
        <ArrowLeft className="h-4 w-4" /> Verlauf
      </Link>
      {error && <div className="rounded-2xl border border-line p-6 text-center text-slate-300">{error}</div>}
      {!s && !error && (
        <div className="flex justify-center py-20">
          <Loader2 className="h-7 w-7 animate-spin text-slate-500" />
        </div>
      )}
      {s && (
        <>
          <header className="flex items-center gap-3">
            <KindBadge kind={s.kind} size="lg" />
            <div className="min-w-0">
              <h1 className="truncate text-2xl font-bold tracking-tight text-white md:text-3xl">{s.title}</h1>
              <div className="text-sm text-slate-400">{fmtDate(s.started_at)}</div>
            </div>
          </header>
          <SessionReport s={{ ...s, ghost_gap_m: s.is_assessment ? null : s.ghost_gap_m }} />
        </>
      )}
    </div>
  )
}
