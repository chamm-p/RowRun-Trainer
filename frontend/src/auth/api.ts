import { useAuth, type TokenResponse } from './store'

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message)
  }
}

function send(path: string, init: RequestInit, token?: string | null): Promise<Response> {
  const headers = new Headers(init.headers)
  if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json')
  if (token) headers.set('Authorization', `Bearer ${token}`)
  return fetch(path, { ...init, headers })
}

let refreshing: Promise<boolean> | null = null

async function refresh(): Promise<boolean> {
  const rt = useAuth.getState().refreshToken
  if (!rt) return false
  refreshing ??= (async () => {
    const res = await send('/api/auth/refresh', { method: 'POST', body: JSON.stringify({ refresh_token: rt }) })
    if (!res.ok) return false
    useAuth.getState().setAuth((await res.json()) as TokenResponse)
    return true
  })()
  try {
    return await refreshing
  } finally {
    refreshing = null
  }
}

/** JSON-API-Aufruf mit Anmelde-Token; erneuert das Token einmal automatisch bei 401. */
export async function api<T>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  const init: RequestInit = {
    method: opts.method ?? (opts.body !== undefined ? 'POST' : 'GET'),
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  }
  let res = await send(path, init, useAuth.getState().accessToken)
  if (res.status === 401 && !path.startsWith('/api/auth/') && useAuth.getState().refreshToken) {
    if (await refresh()) res = await send(path, init, useAuth.getState().accessToken)
    else useAuth.getState().logout()
  }
  if (!res.ok) {
    let msg = res.statusText || `Fehler ${res.status}`
    try {
      const data = await res.json()
      if (typeof data?.detail === 'string') msg = data.detail
      else if (Array.isArray(data?.detail) && data.detail[0]?.msg) msg = data.detail[0].msg
    } catch {
      /* keine JSON-Antwort */
    }
    throw new ApiError(res.status, msg)
  }
  return (res.status === 204 ? undefined : await res.json()) as T
}
