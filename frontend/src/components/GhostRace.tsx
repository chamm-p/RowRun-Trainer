import clsx from 'clsx'
import { AnimatePresence, motion } from 'framer-motion'
import { useEffect, useRef, useState, type CSSProperties } from 'react'
import type { DeviceKind } from '../live/types'
import { THEME } from '../lib/theme'

// Szene: 400 × 130 Einheiten. Du stehst bei meX, der Plan-Gegner liegt um den Abstand versetzt.
// Ist der Abstand groß, zoomt die Bahn stufenweise heraus (bis ca. 1 km), damit beide im Bild bleiben.
const W = 400
const ZOOMS = [3.2, 1.6, 0.8, 0.4, 0.2] // Pixel pro Meter; 3,2 ≈ 60 m hinter und 70 m vor dir
const EDGE = 26

interface View {
  meX: number
  scale: number
}

/** Wo stehst du, wie weit ist herausgezoomt? */
function viewFor(gap: number): View {
  const meX = Math.abs(gap) < 15 ? 190 : gap > 0 ? 250 : 150 // mehr Platz auf der Seite des Gegners
  const room = gap > 0 ? meX - EDGE : W - EDGE - meX
  const scale = ZOOMS.find((z) => Math.abs(gap) * z <= room) ?? ZOOMS[ZOOMS.length - 1]
  return { meX, scale }
}

/** Abstand der Bahnmarkierungen passend zum Zoom (mindestens min Pixel). */
function markStep(scale: number, min: number): number {
  return [10, 25, 50, 100, 250, 500, 1000].find((s) => s * scale >= min) ?? 1000
}

const meterLabel = (m: number) => (m >= 1000 && m % 1000 === 0 ? `${m / 1000} km` : `${m} m`)
const LANE_PLAN = 52
const LANE_ME = 104
const GHOST = '#94a3b8'

interface Props {
  kind: DeviceKind
  /** Meter vor (+) oder hinter (−) dem Plan */
  gap: number
  /** Deine bisherige Strecke in Metern */
  distance?: number
  /** Schlagzahl (Rudern) */
  spm?: number | null
  /** Tempo in km/h (Laufen) */
  speed?: number | null
  /** Geplante Gesamtstrecke – zeigt die Ziellinie, sobald sie ins Bild kommt */
  finish?: number
  /** Animation anhalten (Pause) */
  paused?: boolean
  /** knapp: ohne Fußzeile, weniger Rand (Trainingsansicht) */
  compact?: boolean
  className?: string
}

const xFor = (m: number, distance: number, v: View) => v.meX + (m - distance) * v.scale

// ───────────────────────────── Figuren ─────────────────────────────

function anim(name: string, period: number, paused: boolean, delay = 0): CSSProperties {
  return {
    animation: `${name} ${period}s ease-in-out ${delay}s infinite`,
    animationPlayState: paused ? 'paused' : 'running',
    transformBox: 'view-box',
  }
}

/** Ruderboot von der Seite, fährt nach rechts. Der Ruderer schaut zum Heck (links). */
function Boat({ color, period, paused, ghost }: { color: string; period: number; paused: boolean; ghost?: boolean }) {
  const stroke = ghost ? GHOST : color
  return (
    <g opacity={ghost ? 0.55 : 1}>
      {/* Kielwasser */}
      {!ghost && (
        <g stroke="rgba(255,255,255,0.25)" strokeWidth={1} strokeLinecap="round">
          <line x1={-58} y1={1} x2={-42} y2={1} />
          <line x1={-70} y1={4} x2={-48} y2={4} />
        </g>
      )}
      {/* Rumpf */}
      <path d="M-40 -3 Q-2 7 42 -3 L38 -6 L-36 -6 Z" fill={ghost ? 'rgba(148,163,184,0.35)' : color} stroke={stroke} strokeWidth={1} />
      {/* Ausleger */}
      <line x1={4} y1={-6} x2={6} y2={-12} stroke={stroke} strokeWidth={1.5} />
      {/* Ruder (dreht um die Dolle) */}
      <g style={{ ...anim('oar', period, paused), transformOrigin: '6px -12px' }}>
        <line x1={6} y1={-12} x2={-14} y2={5} stroke={stroke} strokeWidth={1.6} strokeLinecap="round" />
        <ellipse cx={-15} cy={6} rx={4} ry={1.6} fill={stroke} />
      </g>
      {/* Ruderer: Oberkörper legt sich vor und zurück */}
      <g style={{ ...anim('rower', period, paused), transformOrigin: '-2px -8px' }}>
        <line x1={-2} y1={-8} x2={-2} y2={-22} stroke={stroke} strokeWidth={3} strokeLinecap="round" />
        <circle cx={-2} cy={-26} r={3.6} fill={stroke} />
        <line x1={-2} y1={-19} x2={6} y2={-13} stroke={stroke} strokeWidth={1.8} strokeLinecap="round" />
      </g>
      {/* Beine */}
      <path d="M-2 -8 L8 -14 L14 -7" fill="none" stroke={stroke} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
    </g>
  )
}

/** Läufer von der Seite, läuft nach rechts. */
function Runner({ color, period, paused, ghost }: { color: string; period: number; paused: boolean; ghost?: boolean }) {
  const stroke = ghost ? GHOST : color
  const limb = { fill: 'none', stroke, strokeWidth: 2.6, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const }
  const leg = (delay: number) => (
    <g style={{ ...anim('leg', period, paused, delay), transformOrigin: '0px -18px' }}>
      <path d="M0 -18 L2 -9 L-1 0" {...limb} />
    </g>
  )
  const arm = (delay: number) => (
    <g style={{ ...anim('arm', period, paused, delay), transformOrigin: '2px -31px' }}>
      <path d="M2 -31 L0 -24 L5 -21" {...limb} strokeWidth={2.2} />
    </g>
  )
  return (
    <g opacity={ghost ? 0.55 : 1} style={{ ...anim('bob', period / 2, paused) }}>
      {arm(-period / 2)}
      {leg(0)}
      <line x1={0} y1={-18} x2={3} y2={-32} stroke={stroke} strokeWidth={3.4} strokeLinecap="round" />
      <circle cx={4.5} cy={-37} r={4} fill={stroke} />
      {leg(-period / 2)}
      {arm(0)}
      <ellipse cx={0} cy={2} rx={9} ry={1.6} fill="rgba(0,0,0,0.35)" />
    </g>
  )
}

// ───────────────────────────── Umgebung ─────────────────────────────

function Water({ distance, view }: { distance: number; view: View }) {
  // Bojenleinen (ohne Zoom alle 10 m), größere Marken mit Beschriftung
  const step = markStep(view.scale, 24)
  const label = Math.max(100, step * 4)
  const first = Math.floor((distance - view.meX / view.scale) / step) * step
  const count = Math.ceil(W / (step * view.scale)) + 2
  const buoys = Array.from({ length: count }, (_, i) => first + i * step).filter((m) => m >= 0)
  return (
    <>
      <rect width={W} height={130} fill="url(#water)" />
      {[26, 78, 128].map((y) => (
        <g key={y}>
          {buoys.map((m) => (
            <circle
              key={m}
              cx={xFor(m, distance, view)}
              cy={y}
              r={m % label === 0 ? 2.6 : 1.5}
              fill={m % label === 0 ? '#fbbf24' : 'rgba(255,255,255,0.35)'}
              style={{ transition: 'cx 1s linear' }}
            />
          ))}
        </g>
      ))}
      {buoys
        .filter((m) => m % label === 0)
        .map((m) => (
          <text
            key={`t${m}`}
            x={xFor(m, distance, view)}
            y={20}
            textAnchor="middle"
            className="fill-amber-200/70 text-[8px] font-semibold"
            style={{ transition: 'x 1s linear' }}
          >
            {meterLabel(m)}
          </text>
        ))}
    </>
  )
}

function Track({ distance, view }: { distance: number; view: View }) {
  const step = markStep(view.scale, 60)
  const label = Math.max(100, step * 2)
  const first = Math.floor((distance - view.meX / view.scale) / step) * step
  const count = Math.ceil(W / (step * view.scale)) + 2
  const marks = Array.from({ length: count }, (_, i) => first + i * step).filter((m) => m >= 0)
  return (
    <>
      <rect width={W} height={130} fill="#3b1d14" />
      <rect y={18} width={W} height={100} fill="url(#track)" />
      {[18, 70, 118].map((y) => (
        <line key={y} x1={0} x2={W} y1={y} y2={y} stroke="rgba(255,255,255,0.55)" strokeWidth={1.2} />
      ))}
      {marks.map((m) => (
        <g key={m} style={{ transform: `translateX(${xFor(m, distance, view)}px)`, transition: 'transform 1s linear' }}>
          <line x1={0} x2={0} y1={18} y2={118} stroke="rgba(255,255,255,0.12)" strokeWidth={m % label === 0 ? 2 : 1} />
          {m % label === 0 && (
            <text x={0} y={13} textAnchor="middle" className="fill-orange-100/70 text-[8px] font-semibold">
              {meterLabel(m)}
            </text>
          )}
        </g>
      ))}
    </>
  )
}

function FinishLine({ x }: { x: number }) {
  return (
    <g style={{ transform: `translateX(${x}px)`, transition: 'transform 1s linear' }}>
      {Array.from({ length: 12 }, (_, i) => (
        <g key={i}>
          <rect x={-4} y={18 + i * 9} width={4} height={4.5} fill={i % 2 ? '#fff' : '#111'} />
          <rect x={0} y={18 + i * 9} width={4} height={4.5} fill={i % 2 ? '#111' : '#fff'} />
          <rect x={-4} y={22.5 + i * 9} width={4} height={4.5} fill={i % 2 ? '#111' : '#fff'} />
          <rect x={0} y={22.5 + i * 9} width={4} height={4.5} fill={i % 2 ? '#fff' : '#111'} />
        </g>
      ))}
      <text x={0} y={13} textAnchor="middle" className="fill-white text-[8px] font-bold">
        ZIEL
      </text>
    </g>
  )
}

// ───────────────────────────── Szene ─────────────────────────────

function useOvertake(gap: number) {
  const prev = useRef<number | null>(null)
  const [event, setEvent] = useState<{ id: number; ahead: boolean } | null>(null)
  useEffect(() => {
    const side = gap > 2 ? 1 : gap < -2 ? -1 : 0
    if (side !== 0 && prev.current !== null && side !== prev.current) setEvent({ id: Date.now(), ahead: side > 0 })
    if (side !== 0) prev.current = side
  }, [gap])
  useEffect(() => {
    if (!event) return
    const t = setTimeout(() => setEvent(null), 2500)
    return () => clearTimeout(t)
  }, [event])
  return event
}

export function GhostRace({ kind, gap, distance = 0, spm, speed, finish, paused = false, compact = false, className }: Props) {
  const theme = THEME[kind]
  const ahead = gap >= 0
  const close = Math.abs(gap) < 3
  const overtake = useOvertake(gap)
  const row = kind === 'pm5'

  // Bewegung: Rudern im Schlagtakt, Laufen mit tempoabhängiger Schrittfrequenz (Doppelschritt).
  const moving = !paused && (row ? (spm ?? 0) > 0 : (speed ?? 0) > 0.5)
  const period = row ? 60 / Math.max(14, spm ?? 20) : 120 / Math.min(185, 140 + (speed ?? 8) * 3.2)
  const planPeriod = row ? 60 / Math.max(14, spm ?? 20) : period

  const view = viewFor(gap)
  const rawGhostX = view.meX - gap * view.scale
  const ghostOut = rawGhostX < EDGE - 8 ? 'left' : rawGhostX > W - EDGE + 8 ? 'right' : null
  const ghostX = Math.max(EDGE, Math.min(W - EDGE, rawGhostX))
  const finishX = finish ? xFor(finish, distance, view) : null
  const zoomed = view.scale < ZOOMS[0]

  const Figure = row ? Boat : Runner

  return (
    <div className={clsx('rounded-2xl border border-line bg-panel/80', compact ? 'p-2.5' : 'p-4', className)}>
      <div className="flex items-baseline justify-between">
        <div className="text-xs font-semibold uppercase tracking-wider text-slate-400">{compact ? 'Gegen den Plan' : 'Rennen gegen den Plan'}</div>
        <motion.div
          key={close ? 'close' : ahead ? 'ahead' : 'behind'}
          initial={{ scale: 0.8, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          className={clsx(compact ? 'text-xl' : 'text-2xl', 'font-bold tabular-nums', close ? 'text-slate-200' : ahead ? 'text-good' : 'text-bad')}
        >
          {close ? 'Kopf an Kopf' : `${ahead ? '+' : '−'}${Math.abs(gap).toFixed(0)} m`}
        </motion.div>
      </div>

      <div className={clsx('relative overflow-hidden rounded-xl border', compact ? 'mt-1.5' : 'mt-3', row ? 'border-cyan-900/60' : 'border-orange-900/50')}>
        <svg viewBox={`0 0 ${W} 130`} className="block w-full" role="img" aria-label={row ? 'Ruderrennen gegen den Plan' : 'Laufrennen gegen den Plan'}>
          <defs>
            <linearGradient id="water" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#083344" />
              <stop offset="1" stopColor="#0c4a6e" />
            </linearGradient>
            <linearGradient id="track" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#9a3412" />
              <stop offset="1" stopColor="#7c2d12" />
            </linearGradient>
          </defs>

          {row ? <Water distance={distance} view={view} /> : <Track distance={distance} view={view} />}
          {row && (
            <g className="water-waves" style={{ animationPlayState: moving ? 'running' : 'paused' }}>
              {Array.from({ length: 14 }, (_, i) => (
                <path key={i} d={`M${i * 36} 66 q4 -2 8 0 M${i * 36 + 18} 116 q4 -2 8 0`} stroke="rgba(255,255,255,0.12)" fill="none" />
              ))}
            </g>
          )}
          {finishX != null && finishX > -10 && finishX < W + 10 && <FinishLine x={finishX} />}

          {/* Plan-Gegner */}
          <g style={{ transform: `translate(${ghostX}px, ${LANE_PLAN + (row ? 10 : 12)}px)`, transition: 'transform 1s linear' }}>
            <Figure color={theme.hex} period={planPeriod} paused={!moving} ghost />
            <text x={row ? 0 : 12} y={row ? -34 : -30} textAnchor={row ? "middle" : "start"} className="fill-slate-300 text-[8px] font-semibold">
              Plan
            </text>
          </g>
          {ghostOut && (
            <g transform={`translate(${ghostOut === 'left' ? 8 : W - 8}, ${LANE_PLAN - 4})`}>
              <path d={ghostOut === 'left' ? 'M6 -6 L-2 0 L6 6' : 'M-6 -6 L2 0 L-6 6'} stroke={GHOST} strokeWidth={2} fill="none" />
              <text
                x={ghostOut === 'left' ? 10 : -10}
                y={3}
                textAnchor={ghostOut === 'left' ? 'start' : 'end'}
                className="fill-slate-200 text-[9px] font-bold"
              >
                {Math.round(Math.abs(gap))} m
              </text>
            </g>
          )}

          {/* Du */}
          <g style={{ transform: `translate(${view.meX}px, ${LANE_ME + (row ? 10 : 12)}px)`, transition: "transform 1.2s ease-in-out" }}>
            <Figure color={theme.hex} period={period} paused={!moving} />
            <text x={row ? 0 : 12} y={row ? -34 : -30} textAnchor={row ? "middle" : "start"} className="text-[8px] font-bold" fill={theme.hex}>
              Du
            </text>
          </g>
          {zoomed && (
            <text x={W - 6} y={126} textAnchor="end" className="fill-white/50 text-[7px] font-semibold">
              herausgezoomt · ca. {Math.round(W / view.scale / 10) * 10} m im Bild
            </text>
          )}
        </svg>

        <AnimatePresence>
          {overtake && (
            <motion.div
              key={overtake.id}
              initial={{ opacity: 0, y: 10, scale: 0.9 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -10 }}
              className={clsx(
                'absolute inset-x-0 top-2 mx-auto w-fit rounded-full px-4 py-1.5 text-sm font-bold shadow-lg',
                overtake.ahead ? 'bg-good text-ink' : 'bg-rose-500 text-white',
              )}
            >
              {overtake.ahead ? 'Überholt! 🚀' : 'Der Plan zieht vorbei – dranbleiben!'}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
      {!compact && <div className="mt-2 text-center text-xs text-slate-500">
        {close ? 'Genau im Plan – halte das Tempo!' : ahead ? 'Du liegst vor dem Plan' : 'Der Plan liegt vorne – dranbleiben!'}
        {finish && finish > distance ? ` · noch ${Math.round(finish - distance)} m bis ins Ziel` : ''}
      </div>}
    </div>
  )
}
