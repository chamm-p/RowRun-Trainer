import { Loader2, ShieldCheck } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { api } from '../auth/api'
import { useAuth, useSetup, type TokenResponse } from '../auth/store'
import { AuthCard, inputClass } from './Login'

export default function Setup() {
  const setAuth = useAuth((s) => s.setAuth)
  const loadStatus = useSetup((s) => s.load)
  const fromLan = useSetup((s) => s.status?.network.lan ?? true)
  const navigate = useNavigate()
  const [username, setUsername] = useState('admin')
  const [password, setPassword] = useState('')
  const [repeat, setRepeat] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const mismatch = repeat.length > 0 && password !== repeat
  const valid = username.trim().length >= 3 && password.length >= 8 && password === repeat

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      setAuth(await api<TokenResponse>('/api/setup/admin', { body: { username: username.trim(), password } }))
      await loadStatus()
      navigate('/settings', { replace: true })
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <AuthCard
      title="Willkommen bei RowRun"
      subtitle="Lege das Admin-Konto an. Danach kannst du in den Einstellungen Keycloak einrichten."
    >
      {error && (
        <div className="mb-5 rounded-xl border border-rose-400/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">
          {error}
        </div>
      )}
      {!fromLan && (
        <div className="mb-5 rounded-xl border border-amber-400/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">
          Die Ersteinrichtung ist nur aus dem Heimnetz möglich. Öffne RowRun dafür direkt über die Adresse des Macs.
        </div>
      )}
      <form onSubmit={submit} className="space-y-4">
        <div>
          <label className="mb-1.5 block text-xs font-medium text-slate-400">Benutzername</label>
          <input
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            autoComplete="username"
            autoCapitalize="none"
            className={inputClass}
          />
        </div>
        <div>
          <label className="mb-1.5 block text-xs font-medium text-slate-400">Passwort (mind. 8 Zeichen)</label>
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="new-password"
            className={inputClass}
          />
        </div>
        <div>
          <label className="mb-1.5 block text-xs font-medium text-slate-400">Passwort wiederholen</label>
          <input
            type="password"
            value={repeat}
            onChange={(e) => setRepeat(e.target.value)}
            autoComplete="new-password"
            className={inputClass}
          />
          {mismatch && <p className="mt-1.5 text-xs text-rose-300">Die Passwörter stimmen nicht überein.</p>}
        </div>
        <button
          type="submit"
          disabled={busy || !valid || !fromLan}
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-row px-4 py-3 font-semibold text-ink transition hover:bg-cyan-300 disabled:opacity-40"
        >
          {busy ? <Loader2 className="h-5 w-5 animate-spin" /> : <ShieldCheck className="h-5 w-5" />}
          Admin-Konto anlegen
        </button>
        <p className="text-xs leading-relaxed text-slate-500">
          Dieses lokale Konto bleibt auch später als Notzugang erhalten, falls Keycloak nicht erreichbar ist.
        </p>
      </form>
    </AuthCard>
  )
}
