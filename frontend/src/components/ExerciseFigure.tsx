import { useEffect, useState } from 'react'
import { EXERCISES, type ExerciseId, type Pose, type Segment } from '../data/exercises'

type Pt = [number, number]

const FLOOR = 155
// Gliedmaßen in Bildpunkten; die Gelenke werden aus Hüfte, Händen und Füßen berechnet
const LEN = { torso: 46, neck: 18, arm: 24, leg: 36, foot: 13 }
const COLOR = { near: '#cbd5e1', far: '#64748b', shirt: '#22d3ee', shorts: '#334155', focus: '#fb923c' }

const lerp = (a: number, b: number, t: number) => a + (b - a) * t
const mix = (a: Pt, b: Pt, t: number): Pt => [lerp(a[0], b[0], t), lerp(a[1], b[1], t)]
const polar = (p: Pt, deg: number, len: number): Pt => [
  p[0] + Math.cos((deg * Math.PI) / 180) * len,
  p[1] + Math.sin((deg * Math.PI) / 180) * len,
]

/** Zwei gleich lange Glieder von a nach b: Lage des Gelenks (Knie, Ellbogen). side wählt die Beugerichtung. */
function joint(a: Pt, b: Pt, len: number, side: 1 | -1): { mid: Pt; end: Pt } {
  const dx = b[0] - a[0]
  const dy = b[1] - a[1]
  const full = Math.hypot(dx, dy) || 1
  const d = Math.min(full, 2 * len - 0.01)
  const ux = dx / full
  const uy = dy / full
  const h = Math.sqrt(len * len - (d / 2) ** 2) * side
  return {
    mid: [a[0] + (ux * d) / 2 - uy * h, a[1] + (uy * d) / 2 + ux * h],
    end: [a[0] + ux * d, a[1] + uy * d],
  }
}

const angles = (p: Pose): [number, number] => (typeof p.footAngle === 'number' ? [p.footAngle, p.footAngle] : p.footAngle)

function blend(a: Pose, b: Pose, t: number): Pose {
  return {
    hip: mix(a.hip, b.hip, t),
    torso: lerp(a.torso, b.torso, t),
    hands: [mix(a.hands[0], b.hands[0], t), mix(a.hands[1], b.hands[1], t)],
    feet: [mix(a.feet[0], b.feet[0], t), mix(a.feet[1], b.feet[1], t)],
    footAngle: [lerp(angles(a)[0], angles(b)[0], t), lerp(angles(a)[1], angles(b)[1], t)],
  }
}

function Line({ a, b, width, color }: { a: Pt; b: Pt; width: number; color: string }) {
  return <line x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} stroke={color} strokeWidth={width} strokeLinecap="round" />
}

function Body({ pose, knee, elbow, focus }: { pose: Pose; knee: 1 | -1; elbow: 1 | -1; focus: Segment[] }) {
  const shoulder = polar(pose.hip, pose.torso, LEN.torso)
  const head = polar(pose.hip, pose.torso, LEN.torso + LEN.neck)
  const tone = (seg: Segment, normal: string) => (focus.includes(seg) ? COLOR.focus : normal)

  const leg = (i: 0 | 1) => {
    const near = i === 0
    const { mid, end } = joint(pose.hip, pose.feet[i], LEN.leg, knee)
    const skin = near ? COLOR.near : COLOR.far
    return (
      <g>
        <Line a={end} b={polar(end, angles(pose)[i], LEN.foot)} width={8} color={skin} />
        <Line a={mid} b={end} width={10} color={near ? tone('calf', skin) : skin} />
        <Line a={pose.hip} b={mid} width={14} color={near ? tone('thigh', skin) : skin} />
      </g>
    )
  }
  const arm = (i: 0 | 1) => {
    const near = i === 0
    const { mid, end } = joint(shoulder, pose.hands[i], LEN.arm, elbow)
    const skin = near ? COLOR.near : COLOR.far
    return (
      <g>
        <Line a={shoulder} b={mid} width={9} color={near ? tone('arm', skin) : skin} />
        <Line a={mid} b={end} width={8} color={skin} />
      </g>
    )
  }

  return (
    <g>
      {arm(1)}
      {leg(1)}
      {leg(0)}
      <Line a={pose.hip} b={shoulder} width={19} color={tone('torso', COLOR.shirt)} />
      <Line a={pose.hip} b={polar(pose.hip, pose.torso, 5)} width={19} color={COLOR.shorts} />
      <circle cx={head[0]} cy={head[1]} r={10.5} fill={COLOR.near} />
      {arm(0)}
    </g>
  )
}

/** Lage im Bewegungsablauf (0 = Start, 1 = Ende) zur Zeit ms: kurzer Halt am Start, Halt am Ende (Dehnen: lang). */
export function cyclePos(ms: number, durationMs: number, hold: number): number {
  const p = (((ms % durationMs) + durationMs) % durationMs) / durationMs
  const move = (1 - 0.1 - hold) / 2
  const raw = p < 0.1 ? 0 : p < 0.1 + move ? (p - 0.1) / move : p < 0.1 + move + hold ? 1 : 1 - (p - 0.1 - move - hold) / move
  return 0.5 - Math.cos(Math.PI * raw) / 2
}

function useCycle(durationMs: number, hold: number, still: boolean) {
  const [t, setT] = useState(0)
  useEffect(() => {
    if (still) return
    let raf = 0
    const begin = performance.now()
    const tick = (now: number) => {
      setT(cyclePos(now - begin, durationMs, hold))
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [durationMs, hold, still])
  return t
}

/**
 * Gezeichnete Figur zu einer Übung. Orange markiert, wo man es spürt.
 * Mit ``at`` steht sie still (0 = Start, 1 = Ende), mit ``clockMs`` folgt sie einem Takt von außen
 * (eine Wiederholung = ein Ablauf), sonst bewegt sie sich von selbst.
 */
export function ExerciseFigure({ id, at, clockMs, className }: { id: ExerciseId; at?: number; clockMs?: number; className?: string }) {
  const ex = EXERCISES[id]
  const [calm] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches)
  const still = at != null || clockMs != null || calm
  const cycle = useCycle(ex.cycleMs, ex.hold, still)
  const t = at ?? (clockMs != null ? cyclePos(clockMs, ex.cycleMs, ex.hold) : calm ? 1 : cycle)
  return (
    <svg viewBox="0 0 220 170" className={className} role="img" aria-label={`${ex.name}: ${ex.cues.join(', ')}`}>
      <line x1="10" x2="210" y1={FLOOR + 3} y2={FLOOR + 3} stroke="#334155" strokeWidth="3" strokeLinecap="round" />
      {ex.wallX != null && <rect x={ex.wallX} y="8" width="8" height={FLOOR - 7} rx="3" fill="#334155" />}
      <Body pose={blend(ex.start, ex.end, t)} knee={ex.knee} elbow={ex.elbow} focus={ex.focus} />
    </svg>
  )
}
