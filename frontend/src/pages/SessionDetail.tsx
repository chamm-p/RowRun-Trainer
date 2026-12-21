import { ArrowLeft, Loader2, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { api } from '../auth/api'
import { SessionReport } from '../components/SessionReport'
import { KindBadge } from '../components/ui'
import type { SessionSummary } from '../live/types'
import { fmtDate } from '../lib/format'
import { useHistory } from '../store/history'
import { usePlan } from '../store/plan'
import { useProfile } from '../store/profile'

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

  // Löschen in zwei Schritten: erst fragen, dann löschen (nach 4 s zurück)
  const navigate = useNavigate()
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!confirm) return
    const t = setTimeout(() => setConfirm(false), 4000)
    return () => clearTimeout(t)
  }, [confirm])
  const remove = async () => {
    if (!confirm) return setConfirm(true)
    setBusy(true)
    try {
      await api(`/api/sessions/${id}`, { method: 'DELETE' })
      useHistory.getState().remove(id!)
      await Promise.all([usePlan.getState().load(), useProfile.getState().load()]).catch(() => {})
      navigate('/history', { replace: true })
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }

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
            <div className="min-w-0 flex-1">
              <h1 className="truncate text-2xl font-bold tracking-tight text-white md:text-3xl">{s.title}</h1>
              <div className="text-sm text-slate-400">{fmtDate(s.started_at)}</div>
            </div>
            <button
              onClick={remove}
              disabled={busy}
              className={
                confirm
                  ? 'inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-bad px-3 py-2 text-sm font-semibold text-ink'
                  : 'inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-line px-3 py-2 text-sm text-slate-400 hover:text-white'
              }
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
              {confirm ? 'Wirklich löschen?' : 'Löschen'}
            </button>
          </header>
          {confirm && (
            <p className="text-right text-xs text-slate-400">
              {s.is_assessment
                ? 'Das Fitnesslevel geht auf den Test davor zurück.'
                : s.plan_session_id
                  ? 'Die Einheit wird im Plan wieder offen.'
                  : 'Die Einheit verschwindet aus Verlauf und Fortschritt.'}{' '}
              Das lässt sich nicht rückgängig machen.
            </p>
          )}
          <SessionReport s={{ ...s, ghost_gap_m: s.is_assessment ? null : s.ghost_gap_m }} />
        </>
      )}
    </div>
  )
}
