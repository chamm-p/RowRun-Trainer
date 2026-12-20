import clsx from 'clsx'
import { ChevronRight, Info, TrendingDown, TrendingUp } from 'lucide-react'
import { useEffect } from 'react'
import { Link } from 'react-router-dom'
import { useFitness, type FitnessScore } from '../store/fitness'

function useScore(): FitnessScore | null {
  const { data, load } = useFitness()
  useEffect(() => {
    load().catch(() => {})
  }, [load])
  return data
}

function Ring({ score, size = 88 }: { score: number; size?: number }) {
  const r = 40
  const c = 2 * Math.PI * r
  const color = score >= 70 ? '#4ade80' : score >= 45 ? '#22d3ee' : score >= 25 ? '#facc15' : '#fb923c'
  return (
    <svg viewBox="0 0 100 100" style={{ width: size, height: size }} className="shrink-0 -rotate-90">
      <circle cx="50" cy="50" r={r} fill="none" stroke="#1e293b" strokeWidth="10" />
      <circle cx="50" cy="50" r={r} fill="none" stroke={color} strokeWidth="10" strokeLinecap="round" strokeDasharray={`${(score / 100) * c} ${c}`} />
      <text x="50" y="50" transform="rotate(90 50 50)" textAnchor="middle" dominantBaseline="central" className="fill-white text-[28px] font-bold">
        {score}
      </text>
    </svg>
  )
}

function Change({ d }: { d: number }) {
  if (!d) return <span className="text-slate-400">gleich wie vor einer Woche</span>
  const up = d > 0
  return (
    <span className={clsx('inline-flex items-center gap-1 font-semibold', up ? 'text-good' : 'text-bad')}>
      {up ? <TrendingUp className="h-4 w-4" /> : <TrendingDown className="h-4 w-4" />}
      {up ? '+' : '−'}
      {Math.abs(d)} seit letzter Woche
    </span>
  )
}

/** Startseite: Score kompakt, Tipp öffnet die Erklärung. */
export function FitnessTile() {
  const s = useScore()
  if (!s) return null
  return (
    <Link to="/progress" className="flex items-center gap-4 rounded-2xl border border-line bg-panel/80 p-4 transition hover:border-white/20">
      <Ring score={s.score} />
      <div className="min-w-0 flex-1">
        <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Fitness-Score</div>
        <div className="mt-1 text-sm">
          <Change d={s.change_7d} />
        </div>
        {s.hints[0] && <div className="mt-1 line-clamp-2 text-sm text-slate-400">{s.hints[0]}</div>}
      </div>
      <ChevronRight className="h-5 w-5 shrink-0 text-slate-600" />
    </Link>
  )
}

function History({ h }: { h: FitnessScore['history'] }) {
  if (h.length < 2) return null
  const W = 600
  const H = 100
  const x = (i: number) => (i / (h.length - 1)) * W
  const y = (v: number) => H - (v / 100) * H
  const d = h.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.score).toFixed(1)}`).join('')
  const months = h
    .map((p, i) => ({ i, d: new Date(p.date) }))
    .filter((p) => p.d.getDate() === 1)
  return (
    <div className="relative mt-3 h-32 pl-7">
      {[0, 50, 100].map((v) => (
        <span key={v} className="absolute left-0 -translate-y-1/2 text-[10px] tabular-nums text-slate-500" style={{ top: `${100 - v}%` }}>
          {v}
        </span>
      ))}
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="h-full w-full overflow-visible">
        {[25, 50, 75].map((v) => (
          <line key={v} x1={0} x2={W} y1={y(v)} y2={y(v)} stroke="#1e293b" vectorEffect="non-scaling-stroke" />
        ))}
        <path d={`${d}L${W},${H}L0,${H}Z`} fill="#22d3ee" opacity="0.1" />
        <path d={d} fill="none" stroke="#22d3ee" strokeWidth="2" vectorEffect="non-scaling-stroke" />
      </svg>
      <div className="pointer-events-none absolute inset-x-0 -bottom-4 ml-7 h-3">
        {months.map((m) => (
          <span key={m.i} className="absolute -translate-x-1/2 text-[10px] text-slate-500" style={{ left: `${(m.i / (h.length - 1)) * 100}%` }}>
            {m.d.toLocaleDateString('de-DE', { month: 'short' })}
          </span>
        ))}
      </div>
    </div>
  )
}

/** Fortschritt: Score mit Verlauf und was ihn ausmacht. */
export function FitnessPanel() {
  const s = useScore()
  if (!s) return null
  return (
    <div className="rounded-3xl border border-line bg-panel/80 p-4 md:p-5">
      <div className="flex items-center gap-4">
        <Ring score={s.score} size={104} />
        <div className="min-w-0">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Fitness-Score</div>
          <div className="mt-1">
            <Change d={s.change_7d} />
          </div>
          <div className="mt-1 text-sm text-slate-400">Steigt mit regelmäßigem Training und guter Erholung, sinkt bei Pausen und Dauer-Überlastung.</div>
        </div>
      </div>
      <History h={s.history} />
      <div className="mt-7 grid gap-3 md:grid-cols-2">
        {s.parts.map((p) => (
          <div key={p.key} className="rounded-2xl bg-panel-2/60 p-3">
            <div className="flex items-baseline justify-between">
              <div className="font-semibold text-white">{p.label}</div>
              <div className={clsx('text-sm font-semibold tabular-nums', p.points < 0 ? 'text-bad' : 'text-white')}>
                {p.points}
                {p.max > 0 && <span className="text-slate-500"> / {p.max}</span>}
              </div>
            </div>
            {p.max > 0 && (
              <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-white/10">
                <div className="h-full rounded-full bg-row" style={{ width: `${(p.points / p.max) * 100}%` }} />
              </div>
            )}
            <div className="mt-1.5 text-xs leading-snug text-slate-400">{p.text}</div>
          </div>
        ))}
      </div>
      {s.hints.map((h) => (
        <div key={h} className="mt-3 flex items-start gap-2 rounded-xl border border-amber-400/30 bg-amber-400/5 p-3 text-sm text-amber-100">
          <Info className="mt-0.5 h-4 w-4 shrink-0" /> {h}
        </div>
      ))}
    </div>
  )
}
