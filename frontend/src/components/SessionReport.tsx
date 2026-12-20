import clsx from 'clsx'
import { Activity, AlertTriangle, Dumbbell, Flame, Gauge, HeartPulse, Mountain, Sparkles, Timer, Zap } from 'lucide-react'
import type { ReactNode } from 'react'
import { benefits, type SessionAnalysis, type SessionSeries } from '../live/analysis'
import type { DeviceKind, SessionSummary } from '../live/types'
import { fmtKm, fmtMeters, fmtPace500, fmtPaceKm, fmtSpeed, fmtTime } from '../lib/format'
import { THEME } from '../lib/theme'
import { ZONES } from '../lib/zones'
import { StatTile } from './ui'

type Report = Omit<SessionSummary, 'id'> & { id?: string }

const ICONS: Record<string, ReactNode> = {
  kcal: <Flame className="h-5 w-5 text-orange-400" />,
  base: <HeartPulse className="h-5 w-5 text-emerald-400" />,
  tempo: <Gauge className="h-5 w-5 text-yellow-400" />,
  threshold: <Activity className="h-5 w-5 text-orange-400" />,
  speed: <Zap className="h-5 w-5 text-rose-400" />,
  climb: <Mountain className="h-5 w-5 text-run" />,
  fullbody: <Dumbbell className="h-5 w-5 text-row" />,
  high: <AlertTriangle className="h-5 w-5 text-amber-400" />,
  recovery: <Timer className="h-5 w-5 text-emerald-400" />,
  load: <Sparkles className="h-5 w-5 text-violet-300" />,
  nohr: <HeartPulse className="h-5 w-5 text-slate-500" />,
}

/** Was hat’s gebracht? */
export function Benefits({ s }: { s: Report }) {
  const list = benefits(s)
  return (
    <section>
      <h2 className="mb-2 text-sm font-semibold uppercase tracking-wider text-slate-400">Was hat’s gebracht?</h2>
      <div className="grid gap-2 md:grid-cols-2">
        {list.map((b) => (
          <div
            key={b.key}
            className={clsx(
              'flex gap-3 rounded-2xl border p-3',
              b.tone === 'warn' ? 'border-amber-400/30 bg-amber-400/5' : 'border-line bg-panel/80',
            )}
          >
            <div className="mt-0.5 shrink-0">{ICONS[b.key]}</div>
            <div className="min-w-0">
              <div className="font-semibold text-white">{b.title}</div>
              <div className="mt-0.5 text-sm leading-snug text-slate-400">{b.text}</div>
            </div>
          </div>
        ))}
      </div>
    </section>
  )
}

// ───────────────────────────── Kurven ─────────────────────────────

const W = 600
const H = 100

interface ChartProps {
  title: string
  series: SessionSeries
  values: (number | null)[]
  color: string
  fmt: (v: number) => string
  unit?: string
  invert?: boolean // kleinere Werte oben (Pace)
  zero?: boolean // y-Achse bei 0 beginnen
  bands?: { from: number; to: number; color: string }[]
  summary?: ReactNode
}

function Chart({ title, series, values, color, fmt, unit, invert, zero, bands, summary }: ChartProps) {
  const ts = series.t
  const nums = values.filter((v): v is number => v != null && isFinite(v))
  if (nums.length < 3) return null
  const end = ts[ts.length - 1] || 1
  // Ausreißer (Anfahren, Aussetzer) nicht die Skala bestimmen lassen
  const sorted = [...nums].sort((a, b) => a - b)
  const q = (p: number) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(p * (sorted.length - 1))))]
  let lo = zero ? 0 : q(0.02)
  const hi0 = q(0.98)
  let hi = Math.max(hi0, lo + 1)
  const pad = (hi - lo) * 0.1 || 1
  if (!zero) lo -= pad
  hi += pad
  const clampV = (v: number) => Math.min(hi, Math.max(lo, v))
  const y = (v: number) => {
    const rel = (clampV(v) - lo) / (hi - lo)
    return H - (invert ? 1 - rel : rel) * H
  }
  const x = (t: number) => (t / end) * W
  let d = ''
  let started = false
  values.forEach((v, i) => {
    if (v == null || !isFinite(v)) {
      started = false
      return
    }
    d += `${started ? 'L' : 'M'}${x(ts[i]).toFixed(1)},${y(v).toFixed(1)}`
    started = true
  })
  const avg = nums.reduce((a, b) => a + b, 0) / nums.length
  const ticks: number[] = []
  const stepMin = end > 3600 ? 15 : end > 1500 ? 10 : 5
  for (let m = stepMin; m * 60 < end; m += stepMin) ticks.push(m * 60)
  const top = invert ? lo : hi
  const bottom = invert ? hi : lo

  return (
    <div className="rounded-2xl border border-line bg-panel/80 p-3">
      <div className="flex items-baseline justify-between gap-3">
        <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">{title}</div>
        <div className="text-xs tabular-nums text-slate-400">
          {summary ?? (
            <>
              Ø <b className="text-white">{fmt(avg)}</b> {unit}
            </>
          )}
        </div>
      </div>
      <div className="relative mt-2 h-28 pl-9">
        <div className="absolute left-0 top-0 text-[10px] tabular-nums text-slate-500">{fmt(top)}</div>
        <div className="absolute bottom-0 left-0 text-[10px] tabular-nums text-slate-500">{fmt(bottom)}</div>
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="h-full w-full overflow-visible">
          {bands?.map((b) => {
            const y1 = y(Math.min(hi, b.to))
            const y2 = y(Math.max(lo, b.from))
            return <rect key={b.from} x={0} width={W} y={Math.min(y1, y2)} height={Math.abs(y2 - y1)} fill={b.color} opacity={0.08} />
          })}
          {series.phases.map((p, i) => {
            const next = series.phases[i + 1]?.t ?? end
            return (
              <g key={`${p.t}-${i}`}>
                {(p.warmup || p.cooldown) && <rect x={x(p.t)} width={Math.max(0, x(next) - x(p.t))} y={0} height={H} fill="#fff" opacity={0.035} />}
                {i > 0 && <line x1={x(p.t)} x2={x(p.t)} y1={0} y2={H} stroke="#334155" strokeDasharray="3 4" vectorEffect="non-scaling-stroke" />}
              </g>
            )
          })}
          <path d={d} fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
        </svg>
        <div className="pointer-events-none absolute inset-x-0 -bottom-4 ml-9 h-3">
          {ticks.map((t) => (
            <span key={t} className="absolute -translate-x-1/2 text-[10px] tabular-nums text-slate-500" style={{ left: `${(t / end) * 100}%` }}>
              {Math.round(t / 60)}′
            </span>
          ))}
        </div>
      </div>
      <div className="h-4" />
    </div>
  )
}

function Charts({ kind, series, analysis }: { kind: DeviceKind; series: SessionSeries; analysis?: SessionAnalysis | null }) {
  const color = THEME[kind].hex
  const maxHr = analysis?.max_hr ?? 185
  const bands = ZONES.map((z, i) => ({
    from: z.min * maxHr,
    to: (ZONES[i + 1]?.min ?? 1.05) * maxHr,
    color: z.color,
  })).filter((b) => b.to > 80)
  const hrNums = series.hr.filter((h): h is number => h != null)
  return (
    <section className="grid gap-3 lg:grid-cols-2">
      {kind === 'pm5' ? (
        <>
          <Chart
            title="Pace /500 m"
            series={series}
            values={series.v.map((v) => (v != null && v < 300 ? v : null))}
            color={color}
            fmt={(v) => fmtPace500(v).replace(/\.\d$/, '')}
            invert
          />
          <Chart title="Schlagzahl" series={series} values={series.spm ?? []} color="#a78bfa" fmt={(v) => String(Math.round(v))} unit="SPM" />
          <Chart title="Leistung" series={series} values={series.watts ?? []} color="#facc15" fmt={(v) => String(Math.round(v))} unit="W" zero />
        </>
      ) : (
        <>
          <Chart title="Tempo" series={series} values={series.v} color={color} fmt={(v) => fmtSpeed(v)} unit="km/h" />
          <Chart title="Steigung" series={series} values={series.incline ?? []} color="#a78bfa" fmt={(v) => fmtSpeed(v)} unit="%" zero />
        </>
      )}
      {hrNums.length > 3 && (
        <Chart
          title="Puls"
          series={series}
          values={series.hr}
          color="#fb7185"
          fmt={(v) => String(Math.round(v))}
          bands={bands}
          summary={
            <>
              Ø <b className="text-white">{Math.round(hrNums.reduce((a, b) => a + b, 0) / hrNums.length)}</b> · max{' '}
              <b className="text-white">{Math.max(...hrNums)}</b>
            </>
          }
        />
      )}
    </section>
  )
}

// ───────────────────────────── Pulszonen und Erholung ─────────────────────────────

function Zones({ a }: { a: SessionAnalysis }) {
  const total = a.zones_s.reduce((x, y) => x + y, 0)
  if (total < 60) return null
  return (
    <div className="rounded-2xl border border-line bg-panel/80 p-3">
      <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Pulszonen</div>
      <div className="mt-2 flex h-4 overflow-hidden rounded-full bg-white/5">
        {a.zones_s.map((s, i) =>
          s > 0 ? <div key={i} style={{ width: `${(s / total) * 100}%`, background: ZONES[i].color }} title={ZONES[i].label} /> : null,
        )}
      </div>
      <div className="mt-2 grid grid-cols-5 gap-1 text-center">
        {ZONES.map((z, i) => (
          <div key={z.zone}>
            <div className="text-[10px] font-semibold uppercase tracking-wide" style={{ color: z.color }}>
              {z.label}
            </div>
            <div className="text-sm font-semibold tabular-nums text-white">{fmtTime(a.zones_s[i])}</div>
          </div>
        ))}
      </div>
    </div>
  )
}

function Recovery({ a }: { a: SessionAnalysis }) {
  if (a.hr_end == null || a.hr_60 == null) return null
  const pts = [
    { label: 'Zieleinlauf', hr: a.hr_end },
    { label: '+1 min', hr: a.hr_60 },
    ...(a.hr_120 != null ? [{ label: '+2 min', hr: a.hr_120 }] : []),
  ]
  return (
    <div className="rounded-2xl border border-line bg-panel/80 p-3">
      <div className="flex items-baseline justify-between">
        <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Puls-Erholung</div>
        <div className="text-xs text-slate-400">
          −<b className="text-good">{a.hrr_60}</b> in der 1. Minute
        </div>
      </div>
      <div className="mt-2 flex items-end justify-around gap-2">
        {pts.map((p) => (
          <div key={p.label} className="text-center">
            <div className="text-2xl font-semibold tabular-nums text-white">{p.hr}</div>
            <div className="text-[11px] text-slate-500">{p.label}</div>
          </div>
        ))}
      </div>
    </div>
  )
}

// ───────────────────────────── Gesamt ─────────────────────────────

export function SessionStats({ s, extra }: { s: Report; extra?: ReactNode }) {
  const gap = s.ghost_gap_m
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
      <StatTile label="Zeit" value={fmtTime(s.duration_s)} />
      <StatTile label="Distanz" value={s.kind === 'pm5' ? fmtMeters(s.distance_m) : fmtKm(s.distance_m)} />
      {s.kind === 'pm5' ? (
        <>
          <StatTile label="Ø Pace" value={fmtPace500(s.avg_pace_s_per_500m)} sub="pro 500 m" />
          <StatTile label="Ø Leistung" value={`${s.avg_watts ?? '–'} W`} />
        </>
      ) : (
        <>
          <StatTile label="Ø Tempo" value={`${fmtSpeed(s.avg_speed_kmh)} km/h`} sub={s.avg_incline_pct ? `Ø ${fmtSpeed(s.avg_incline_pct)} % Steigung` : undefined} />
          <StatTile label="Ø Pace" value={fmtPaceKm(s.avg_speed_kmh ? 3600 / s.avg_speed_kmh : undefined)} sub="pro km" />
        </>
      )}
      <StatTile label="Ø Puls" value={s.avg_hr ?? '–'} sub={s.max_hr ? `max. ${s.max_hr}` : undefined} />
      <StatTile label="Kalorien" value={`${Math.round(s.calories)} kcal`} />
      {s.analysis && s.analysis.trimp > 0 ? (
        <StatTile label="Belastung" value={Math.round(s.analysis.trimp)} sub="TRIMP" />
      ) : (
        <StatTile label="Belastung" value="–" sub="ohne Puls" />
      )}
      {gap != null ? <StatTile label="Abstand zum Plan" value={`${gap >= 0 ? '+' : '−'}${Math.abs(gap)} m`} /> : extra}
    </div>
  )
}

/** Komplette Auswertung: Werte, Nutzen, Kurven, Zonen, Erholung. */
export function SessionReport({ s }: { s: Report }) {
  return (
    <div className="space-y-5">
      <SessionStats s={s} />
      <Benefits s={s} />
      {s.series && s.series.t.length > 3 ? (
        <Charts kind={s.kind} series={s.series} analysis={s.analysis} />
      ) : (
        <div className="rounded-2xl border border-dashed border-line p-4 text-center text-sm text-slate-500">
          Für diese Einheit sind keine Kurven gespeichert.
        </div>
      )}
      {s.analysis && (
        <div className="grid gap-3 md:grid-cols-2">
          <Zones a={s.analysis} />
          <Recovery a={s.analysis} />
        </div>
      )}
    </div>
  )
}
