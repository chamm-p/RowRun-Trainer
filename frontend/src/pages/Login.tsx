import { motion } from 'framer-motion'
import { KeyRound, Loader2, LogIn } from 'lucide-react'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom'
import { api } from '../auth/api'
import { clearLoggedOut, justLoggedOut, useAuth, useSetup, type TokenResponse } from '../auth/store'
import { Logo } from '../components/Layout'

export const inputClass =
  'w-full rounded-xl border border-line bg-ink/60 px-4 py-3 text-white placeholder-slate-600 outline-none transition focus:border-row/60 focus:ring-2 focus:ring-row/20'

export function AuthCard({ children, title, subtitle }: { children: React.ReactNode; title: string; subtitle: string }) {
  return (
    <div className="flex min-h-dvh items-center justify-center px-5 py-10">
      <motion.div
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.4 }}
        className="w-full max-w-md"
      >
        <div className="mb-8 flex justify-center">
          <Logo />
        </div>
        <div className="rounded-3xl border border-line bg-panel/80 p-7 shadow-2xl backdrop-blur md:p-8">
          <h1 className="text-2xl font-bold text-white">{title}</h1>
          <p className="mt-1 text-sm text-slate-400">{subtitle}</p>
          <div className="mt-6">{children}</div>
        </div>
      </motion.div>
    </div>
  )
}

export default function Login() {
  const status = useSetup((s) => s.status)
  const token = useAuth((s) => s.accessToken)
  const setAuth = useAuth((s) => s.setAuth)
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [oidcBusy, setOidcBusy] = useState(false)
  const [error, setError] = useState('')
  const handled = useRef<string | null>(null)

  const code = params.get('code')

  // Rückkehr von Keycloak: Code an das Backend geben, das ihn mit dem Client-Secret eintauscht.
  useEffect(() => {
    const state = params.get('state')
    if (params.get('error')) {
      setError(params.get('error_description') || 'Anmeldung bei Keycloak abgebrochen.')
      return
    }
    if (!code || !state || handled.current === code) return
    handled.current = code
    setOidcBusy(true)
    window.history.replaceState({}, '', '/login')
    api<TokenResponse>('/api/auth/oidc/token', { body: { code, state } })
      .then((t) => {
        setAuth(t)
        navigate('/', { replace: true })
      })
      .catch((e: Error) => setError(e.message))
      .finally(() => setOidcBusy(false))
  }, [code, params, setAuth, navigate])

  // Von außen gibt es nur Keycloak: direkt weiterleiten, ohne eigene Login-Seite.
  // Nicht nach einem Fehler oder direkt nach dem Abmelden (sonst sofortige Neuanmeldung über die Keycloak-Sitzung).
  const localAllowed = status?.local_login_allowed ?? true
  const autoRedirect =
    !!status?.oidc_enabled && !localAllowed && !code && !params.get('error') && !error && !justLoggedOut()
  const redirectStarted = useRef(false)
  useEffect(() => {
    if (!autoRedirect || redirectStarted.current || token) return
    redirectStarted.current = true
    startOidc()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoRedirect, token])

  if (token && !code) return <Navigate to="/" replace />

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      setAuth(await api<TokenResponse>('/api/auth/login', { body: { username, password } }))
      navigate('/', { replace: true })
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  async function startOidc() {
    setError('')
    setOidcBusy(true)
    clearLoggedOut()
    try {
      const { url } = await api<{ url: string }>('/api/auth/oidc/login')
      window.location.href = url
    } catch (err) {
      setError((err as Error).message)
      setOidcBusy(false)
    }
  }

  if (autoRedirect || (code && oidcBusy && !error)) {
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center gap-4">
        <Logo />
        <Loader2 className="h-6 w-6 animate-spin text-slate-500" />
      </div>
    )
  }

  return (
    <AuthCard title="Anmelden" subtitle="Rudern, laufen, besser werden.">
      {error && (
        <div className="mb-5 rounded-xl border border-rose-400/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">
          {error}
        </div>
      )}

      {status?.oidc_enabled && (
        <>
          <button
            onClick={startOidc}
            disabled={busy || oidcBusy}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-row px-4 py-3 font-semibold text-ink transition hover:bg-cyan-300 disabled:opacity-50"
          >
            {oidcBusy ? <Loader2 className="h-5 w-5 animate-spin" /> : <KeyRound className="h-5 w-5" />}
            Anmelden mit {status.oidc_label}
          </button>
          {localAllowed && (
            <div className="my-6 flex items-center gap-3 text-xs text-slate-500">
              <div className="h-px flex-1 bg-line" /> oder lokal <div className="h-px flex-1 bg-line" />
            </div>
          )}
        </>
      )}

      {!localAllowed && !status?.oidc_enabled && (
        <p className="text-sm text-slate-400">Anmeldung ist hier nicht verfügbar.</p>
      )}

      {localAllowed && (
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
          <label className="mb-1.5 block text-xs font-medium text-slate-400">Passwort</label>
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
            className={inputClass}
          />
        </div>
        <button
          type="submit"
          disabled={busy || oidcBusy || !username || !password}
          className="flex w-full items-center justify-center gap-2 rounded-xl border border-line bg-white/10 px-4 py-3 font-semibold text-white transition hover:bg-white/15 disabled:opacity-40"
        >
          {busy ? <Loader2 className="h-5 w-5 animate-spin" /> : <LogIn className="h-5 w-5" />}
          Anmelden
        </button>
      </form>
      )}
    </AuthCard>
  )
}
