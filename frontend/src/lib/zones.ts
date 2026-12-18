export interface Zone {
  zone: number
  label: string
  min: number // Anteil an der maximalen Herzfrequenz
  color: string
}

export const ZONES: Zone[] = [
  { zone: 1, label: 'Erholung', min: 0, color: '#64748b' },
  { zone: 2, label: 'Grundlage', min: 0.6, color: '#22c55e' },
  { zone: 3, label: 'Tempo', min: 0.7, color: '#eab308' },
  { zone: 4, label: 'Schwelle', min: 0.8, color: '#f97316' },
  { zone: 5, label: 'Maximal', min: 0.9, color: '#ef4444' },
]

// Bis es Nutzerprofile gibt: fester Wert.
export const DEFAULT_MAX_HR = 185

export function hrZone(hr: number | null | undefined, maxHr = DEFAULT_MAX_HR): Zone | null {
  if (hr == null) return null
  const p = hr / maxHr
  let z = ZONES[0]
  for (const zone of ZONES) if (p >= zone.min) z = zone
  return z
}
