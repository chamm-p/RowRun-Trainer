import clsx from 'clsx'
import { ClipboardList, History, House, LogOut, Play, Settings, TrendingUp } from 'lucide-react'
import { NavLink, Outlet, useNavigate } from 'react-router-dom'
import { markLoggedOut, useAuth } from '../auth/store'

const NAV = [
  { to: '/', label: 'Start', short: 'Start', icon: House },
  { to: '/plan', label: 'Trainingsplan', short: 'Plan', icon: ClipboardList },
  { to: '/train', label: 'Freies Training', short: 'Frei', icon: Play },
  { to: '/history', label: 'Verlauf', short: 'Verlauf', icon: History },
  { to: '/progress', label: 'Fortschritt', short: 'Fortschritt', icon: TrendingUp },
  { to: '/settings', label: 'Einstellungen', short: 'Mehr', icon: Settings },
]

export function Logo({ small = false }: { small?: boolean }) {
  return (
    <div className="flex items-center gap-2.5">
      <img src="/favicon.svg" alt="" className={small ? 'h-7 w-7' : 'h-9 w-9'} />
      <div className="leading-tight">
        <div className="font-bold tracking-tight text-white">RowRun</div>
        {!small && <div className="text-xs text-slate-500">Trainer</div>}
      </div>
    </div>
  )
}

function initials(name: string) {
  const parts = name.trim().split(/[\s._-]+/).filter(Boolean)
  return ((parts[0]?.[0] ?? '') + (parts[1]?.[0] ?? '')).toUpperCase() || '?'
}

export function useLogout() {
  const logout = useAuth((s) => s.logout)
  const navigate = useNavigate()
  return () => {
    markLoggedOut()
    logout()
    navigate('/login', { replace: true })
  }
}

function Avatar({ name, small = false }: { name: string; small?: boolean }) {
  return (
    <div
      className={clsx(
        'flex shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-row/80 to-run/80 font-bold text-ink',
        small ? 'h-8 w-8 text-xs' : 'h-9 w-9 text-sm',
      )}
    >
      {initials(name)}
    </div>
  )
}

export default function Layout() {
  const user = useAuth((s) => s.user)
  const logout = useLogout()
  const name = user?.full_name || user?.username || ''
  return (
    <div className="min-h-dvh md:flex">
      {/* iPad / Desktop: Seitenleiste */}
      <aside className="sticky top-0 hidden h-dvh shrink-0 flex-col border-r border-line bg-panel/60 px-3 py-6 backdrop-blur md:flex md:w-56 lg:w-64">
        <div className="px-2">
          <Logo />
        </div>
        <nav className="mt-8 flex flex-col gap-1">
          {NAV.map((n) => (
            <NavLink
              key={n.to}
              to={n.to}
              end={n.to === '/'}
              className={({ isActive }) =>
                clsx(
                  'flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition',
                  isActive ? 'bg-white/10 text-white' : 'text-slate-400 hover:bg-white/5 hover:text-slate-200',
                )
              }
            >
              <n.icon className="h-5 w-5" />
              {n.label}
            </NavLink>
          ))}
        </nav>
        <div className="mt-auto space-y-3">
          <div className="rounded-xl border border-line bg-panel-2 p-3 text-xs leading-relaxed text-slate-400">
            <span className="font-semibold text-slate-300">Demo-Modus.</span> Live-Daten sind simuliert, bis die
            Bridges laufen.
          </div>
          {user && (
            <div className="flex items-center gap-3 rounded-xl border border-line bg-panel-2 p-2.5">
              <Avatar name={name} />
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-semibold text-white">{name}</div>
                <div className="truncate text-xs text-slate-500">
                  {user.role === 'admin' ? 'Administrator' : 'Nutzer'}
                </div>
              </div>
              <button
                onClick={logout}
                title="Abmelden"
                aria-label="Abmelden"
                className="shrink-0 rounded-lg p-2 text-slate-400 transition hover:bg-rose-500/10 hover:text-rose-300"
              >
                <LogOut className="h-5 w-5" />
              </button>
            </div>
          )}
        </div>
      </aside>

      <main className="min-w-0 flex-1 px-4 pb-28 pt-[max(1.25rem,env(safe-area-inset-top))] md:px-8 md:pb-10 md:pt-8">
        <div className="mx-auto max-w-6xl">
          <div className="mb-5 flex items-center justify-between md:hidden">
            <Logo small />
            {user && (
              <div className="flex items-center gap-1">
                <Avatar name={name} small />
                <button
                  onClick={logout}
                  title="Abmelden"
                  aria-label="Abmelden"
                  className="rounded-lg p-2 text-slate-400 transition hover:bg-rose-500/10 hover:text-rose-300"
                >
                  <LogOut className="h-5 w-5" />
                </button>
              </div>
            )}
          </div>
          <Outlet />
        </div>
      </main>

      {/* iPhone: Tab-Leiste unten */}
      <nav className="fixed inset-x-0 bottom-0 z-20 border-t border-line bg-ink/85 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl md:hidden">
        <div className="grid grid-cols-6">
          {NAV.map((n) => (
            <NavLink
              key={n.to}
              to={n.to}
              end={n.to === '/'}
              className={({ isActive }) =>
                clsx(
                  'flex flex-col items-center gap-1 py-2.5 text-[11px] font-medium transition',
                  isActive ? 'text-white' : 'text-slate-500',
                )
              }
            >
              <n.icon className="h-5 w-5" />
              {n.short}
            </NavLink>
          ))}
        </div>
      </nav>
    </div>
  )
}
