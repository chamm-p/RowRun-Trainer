import clsx from 'clsx'
import { History, House, Play, TrendingUp } from 'lucide-react'
import { NavLink, Outlet } from 'react-router-dom'

const NAV = [
  { to: '/', label: 'Start', icon: House },
  { to: '/train', label: 'Training', icon: Play },
  { to: '/history', label: 'Verlauf', icon: History },
  { to: '/progress', label: 'Fortschritt', icon: TrendingUp },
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

export default function Layout() {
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
        <div className="mt-auto rounded-xl border border-line bg-panel-2 p-3 text-xs leading-relaxed text-slate-400">
          <span className="font-semibold text-slate-300">Demo-Modus.</span> Live-Daten sind simuliert, bis die Bridges
          laufen.
        </div>
      </aside>

      <main className="min-w-0 flex-1 px-4 pb-28 pt-[max(1.25rem,env(safe-area-inset-top))] md:px-8 md:pb-10 md:pt-8">
        <div className="mx-auto max-w-6xl">
          <div className="mb-5 md:hidden">
            <Logo small />
          </div>
          <Outlet />
        </div>
      </main>

      {/* iPhone: Tab-Leiste unten */}
      <nav className="fixed inset-x-0 bottom-0 z-20 border-t border-line bg-ink/85 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl md:hidden">
        <div className="grid grid-cols-4">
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
              {n.label}
            </NavLink>
          ))}
        </div>
      </nav>
    </div>
  )
}
