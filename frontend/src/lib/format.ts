const pad = (n: number) => n.toString().padStart(2, '0')

/** 1:23:45 bzw. 12:34 */
export function fmtTime(seconds: number): string {
  const t = Math.max(0, Math.round(seconds))
  const h = Math.floor(t / 3600)
  const m = Math.floor((t % 3600) / 60)
  const s = t % 60
  return h ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`
}

/** Ruder-Pace mit Zehntel: 1:58.4 */
export function fmtPace500(seconds: number | null | undefined): string {
  if (!seconds || !isFinite(seconds) || seconds <= 0 || seconds > 600) return '–:––.–'
  const tenths = Math.round(seconds * 10)
  const m = Math.floor(tenths / 600)
  const s = Math.floor((tenths % 600) / 10)
  return `${m}:${pad(s)}.${tenths % 10}`
}

/** Lauf-Pace pro km: 5:24 */
export function fmtPaceKm(seconds: number | null | undefined): string {
  if (!seconds || !isFinite(seconds) || seconds <= 0 || seconds > 1800) return '–:––'
  const t = Math.round(seconds)
  return `${Math.floor(t / 60)}:${pad(t % 60)}`
}

export function fmtMeters(m: number): string {
  return `${Math.round(m).toLocaleString('de-DE')} m`
}

export function fmtKm(m: number, digits = 2): string {
  return `${(m / 1000).toLocaleString('de-DE', { minimumFractionDigits: digits, maximumFractionDigits: digits })} km`
}

export function fmtSpeed(kmh: number | null | undefined): string {
  if (kmh == null || !isFinite(kmh)) return '–'
  return kmh.toLocaleString('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
}

export function fmtDate(iso: string): string {
  return new Date(iso).toLocaleDateString('de-DE', { weekday: 'short', day: 'numeric', month: 'short' })
}

export function fmtMinutes(seconds: number): string {
  return `${Math.round(seconds / 60)} min`
}

/** Montag 00:00 der Woche, in der `d` liegt. */
export function weekStart(d: Date): Date {
  const x = new Date(d)
  x.setHours(0, 0, 0, 0)
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7))
  return x
}

export function isoWeek(d: Date): number {
  const x = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()))
  const day = x.getUTCDay() || 7
  x.setUTCDate(x.getUTCDate() + 4 - day)
  const yearStart = new Date(Date.UTC(x.getUTCFullYear(), 0, 1))
  return Math.ceil(((x.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7)
}
