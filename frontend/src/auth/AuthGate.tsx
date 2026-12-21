import { Loader2 } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { Navigate, useLocation } from 'react-router-dom'
import { connectDevices } from '../live/devices'
import { useHistory } from '../store/history'
import { usePlan } from '../store/plan'
import { useProfile } from '../store/profile'
import { api, ApiError } from './api'
import { useAuth, useSetup, type User } from './store'

/** Lädt den Einrichtungsstatus und leitet zur Ersteinrichtung, solange es noch kein Konto gibt. */
export function AuthGate({ children }: { children: ReactNode }) {
  const { status, error, load } = useSetup()
  const location = useLocation()

  useEffect(() => {
    load()
  }, [load])

  if (error) {
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center gap-4 p-6 text-center">
        <p className="text-slate-300">{error}</p>
        <button onClick={load} className="rounded-xl border border-line bg-panel-2 px-4 py-2 text-sm text-white">
          Erneut versuchen
        </button>
      </div>
    )
  }
  if (!status) {
    return (
      <div className="flex min-h-dvh items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-slate-500" />
      </div>
    )
  }
  if (status.needs_setup && location.pathname !== '/setup') return <Navigate to="/setup" replace />
  if (!status.needs_setup && location.pathname === '/setup') return <Navigate to="/login" replace />
  return <>{children}</>
}

let verified = false
let loadedFor: string | null = null

/** Lässt nur Angemeldete durch und prüft beim ersten Aufruf, ob das gespeicherte Token noch gilt. */
export function RequireAuth({ children }: { children: ReactNode }) {
  const token = useAuth((s) => s.accessToken)
  const [checking, setChecking] = useState(!verified)

  useEffect(() => {
    if (verified || !token) return
    // Bei 401 erneuert api() das Token oder meldet ab, wenn die Anmeldung wirklich abgelaufen ist.
    // Andere Fehler (Server startet neu, WLAN kurz weg) beenden die Anmeldung nicht.
    api<User>('/api/auth/me')
      .then((user) => useAuth.setState({ user }))
      .catch((e) => {
        if (e instanceof ApiError && e.status === 401) useAuth.getState().logout()
      })
      .finally(() => {
        verified = true
        setChecking(false)
      })
  }, [token])

  // Nutzerdaten laden, sobald feststeht, wer angemeldet ist (bei Nutzerwechsel neu).
  const userId = useAuth((s) => s.user?.id)
  useEffect(() => {
    if (checking || !userId || loadedFor === userId) return
    loadedFor = userId
    useHistory.setState({ sessions: [], loaded: false })
    usePlan.setState({ plan: null, loaded: false })
    useProfile.setState({ profile: null })
    Promise.allSettled([useHistory.getState().load(), usePlan.getState().load(), useProfile.getState().load()])
  }, [checking, userId])

  // Live-Verbindung zu den Bridges, solange jemand angemeldet ist.
  useEffect(() => {
    connectDevices(!checking && !!token)
  }, [checking, token])

  if (!token) {
    verified = false
    loadedFor = null
    return <Navigate to="/login" replace />
  }
  if (checking) {
    return (
      <div className="flex min-h-dvh items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-slate-500" />
      </div>
    )
  }
  return <>{children}</>
}
