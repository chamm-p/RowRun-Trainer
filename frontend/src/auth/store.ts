import { create } from 'zustand'
import { persist } from 'zustand/middleware'

export interface User {
  id: string
  username: string
  full_name: string | null
  email: string | null
  role: 'admin' | 'user'
  auth_method: 'local' | 'oidc'
}

export interface TokenResponse {
  access_token: string
  refresh_token: string
  expires_in: number
  user: User
}

interface AuthState {
  accessToken: string | null
  refreshToken: string | null
  user: User | null
  setAuth: (t: TokenResponse) => void
  logout: () => void
}

// Tokens bleiben im Browser gespeichert, damit man am Trainingsgerät angemeldet bleibt.
export const useAuth = create<AuthState>()(
  persist(
    (set) => ({
      accessToken: null,
      refreshToken: null,
      user: null,
      setAuth: (t) => set({ accessToken: t.access_token, refreshToken: t.refresh_token, user: t.user }),
      logout: () => set({ accessToken: null, refreshToken: null, user: null }),
    }),
    { name: 'rowrun-auth', version: 1 },
  ),
)

// Merkt sich für diesen Tab, dass bewusst abgemeldet wurde. Dann leitet die Login-Seite nicht
// automatisch zu Keycloak weiter – sonst wäre man über die Keycloak-Sitzung sofort wieder angemeldet.
const LOGGED_OUT_KEY = 'rowrun-logged-out'
export const markLoggedOut = () => sessionStorage.setItem(LOGGED_OUT_KEY, '1')
export const justLoggedOut = () => sessionStorage.getItem(LOGGED_OUT_KEY) === '1'
export const clearLoggedOut = () => sessionStorage.removeItem(LOGGED_OUT_KEY)

export interface NetworkInfo {
  lan: boolean
  client_ip: string
  reason: string
}

export interface SetupStatus {
  needs_setup: boolean
  oidc_enabled: boolean
  oidc_label: string
  /** false = von außen: lokale Konten (Passwort) sind gesperrt, nur Keycloak */
  local_login_allowed: boolean
  network: NetworkInfo
}

interface SetupState {
  status: SetupStatus | null
  error: string | null
  load: () => Promise<void>
}

export const useSetup = create<SetupState>((set) => ({
  status: null,
  error: null,
  load: async () => {
    try {
      const res = await fetch('/api/setup/status')
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      set({ status: await res.json(), error: null })
    } catch {
      set({ error: 'Der Server ist nicht erreichbar.' })
    }
  },
}))
