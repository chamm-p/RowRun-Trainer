export interface Series {
  values: (number | null | undefined)[]
  color: string
  invert?: boolean // kleinere Werte oben (z. B. Pace)
  target?: number // gestrichelte Ziellinie
  fill?: boolean
}

/** Leichtgewichtiges Live-Diagramm: jede Reihe wird für sich auf die Höhe skaliert. */
export function LineChart({ series, height = 140 }: { series: Series[]; height?: number | string }) {
  const W = 600
  const H = 100
  return (
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" style={{ height }} className="w-full">
      {[25, 50, 75].map((y) => (
        <line key={y} x1="0" x2={W} y1={y} y2={y} stroke="#222a3c" strokeWidth="1" vectorEffect="non-scaling-stroke" />
      ))}
      {series.map((s, si) => {
        const vals = s.values.map((v) => (v == null || !isFinite(v) ? null : v))
        const nums = vals.filter((v): v is number => v != null)
        if (nums.length < 2) return null
        const all = s.target != null ? [...nums, s.target] : nums
        let lo = Math.min(...all)
        let hi = Math.max(...all)
        const pad = (hi - lo) * 0.15 || 1
        lo -= pad
        hi += pad
        const y = (v: number) => {
          const rel = (v - lo) / (hi - lo)
          return H - (s.invert ? 1 - rel : rel) * H
        }
        const x = (i: number) => (i / Math.max(1, vals.length - 1)) * W
        let d = ''
        vals.forEach((v, i) => {
          if (v == null) return
          d += `${d ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`
        })
        const firstIdx = vals.findIndex((v) => v != null)
        const area = `${d} L${x(vals.length - 1)},${H} L${x(firstIdx)},${H} Z`
        return (
          <g key={si}>
            {s.fill && <path d={area} fill={s.color} opacity="0.12" />}
            {s.target != null && (
              <line
                x1="0"
                x2={W}
                y1={y(s.target)}
                y2={y(s.target)}
                stroke={s.color}
                strokeOpacity="0.6"
                strokeDasharray="6 6"
                strokeWidth="1.5"
                vectorEffect="non-scaling-stroke"
              />
            )}
            <path
              d={d}
              fill="none"
              stroke={s.color}
              strokeWidth="2.5"
              strokeLinejoin="round"
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
            />
          </g>
        )
      })}
    </svg>
  )
}
