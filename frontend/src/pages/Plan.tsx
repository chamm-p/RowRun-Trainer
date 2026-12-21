import clsx from 'clsx'
import { motion } from 'framer-motion'
import {
  ArrowRight,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  CircleDashed,
  ClipboardList,
  Flag,
  Flame,
  History,
  RotateCcw,
  Loader2,
  Play,
  SkipForward,
  Sparkles,
  Target,
  TrendingDown,
  TrendingUp,
  X,
} from 'lucide-react'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../auth/api'
import { ExtrasLinks } from '../components/ExtrasLinks'
import { ExerciseCatalog } from './Exercises'
import { Card, Chip, KindBadge, SectionTitle } from '../components/ui'
import type { DeviceKind } from '../live/types'
import { predictTime, goalLabel } from '../lib/fitness'
import { fmtMinutes, fmtPace500, fmtSpeed, fmtTime } from '../lib/format'
import { INTENSITY_STYLE, THEME } from '../lib/theme'
import {
  CATEGORY_LABEL,
  PLAN_TYPES,
  nextSession,
  usePlan,
  type Goal,
  type PastPlan,
  type Plan,
  type PlanSession,
  type PlanType,
} from '../store/plan'
import { fmtLevel, useProfile, type Profile } from '../store/profile'

const KINDS_FOR: Record<PlanType, DeviceKind[]> = {
  row: ['pm5'],
  run: ['myrun'],
  combo: ['pm5', 'myrun'],
  daymix: ['pm5', 'myrun'],
}

const sessionMinutes = (ps: PlanSession) =>
  ps.parts.reduce((a, p) => a + p.steps.reduce((b, s) => b + s.duration_s, 0), 0)

export function startLink(ps: PlanSession): string {
  const part = Math.min(ps.parts_done, ps.parts.length - 1)
  return `/live/${THEME[ps.parts[part].kind].path}?ps=${ps.id}&part=${part}`
}

export default function PlanPage() {
  const { plan, loaded } = usePlan()
  const profile = useProfile((s) => s.profile)

  return (
    <div className="space-y-8">
      <header>
        <h1 className="text-3xl font-bold tracking-tight text-white md:text-4xl">Trainingsplan</h1>
        <p className="mt-1 text-slate-400">Passt sich jede Woche an deine Fitness an – fordernd, aber nicht überfordernd.</p>
      </header>

      <FitnessSection profile={profile} />

      {!loaded ? (
        <div className="flex justify-center py-10">
          <Loader2 className="h-6 w-6 animate-spin text-slate-500" />
        </div>
      ) : plan ? (
        <PlanOverview plan={plan} />
      ) : (
        <PlanWizard profile={profile} />
      )}
      {loaded && <PastPlans hasActive={!!plan} />}
    </div>
  )
}

// ───────────────────────────── Fitness & Test ─────────────────────────────

function FitnessSection({ profile }: { profile: Profile | null }) {
  return (
    <section>
      <SectionTitle>Dein Fitnesslevel</SectionTitle>
      {profile && !profile.complete && (
        <div className="mb-3 rounded-xl border border-amber-400/30 bg-amber-400/5 p-3 text-sm text-amber-200">
          Trag unter{' '}
          <Link to="/settings" className="font-semibold underline">
            Einstellungen → Profil
          </Link>{' '}
          Geburtsjahr und Ruhepuls ein. Damit werden Test und Pulszonen deutlich genauer.
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        {(['pm5', 'myrun'] as const).map((kind) => {
          const lvl = kind === 'pm5' ? profile?.level_row : profile?.level_run
          const guess = lvl == null ? (kind === 'pm5' ? profile?.estimated_level_row : profile?.estimated_level_run) : null
          return (
            <Card key={kind} className="flex flex-wrap items-center gap-x-4 gap-y-3">
              <KindBadge kind={kind} size="lg" />
              <div className="min-w-[6rem] flex-1">
                <div className="text-sm text-slate-400">{THEME[kind].label}</div>
                {lvl != null ? (
                  <div className="flex items-baseline gap-1.5">
                    <span className={clsx('text-3xl font-bold tabular-nums', THEME[kind].text)}>{fmtLevel(lvl)}</span>
                    <span className="text-sm text-slate-500">/ 10</span>
                  </div>
                ) : guess != null ? (
                  <>
                    <div className="flex items-baseline gap-1.5">
                      <span className="text-3xl font-bold tabular-nums text-slate-400">≈ {fmtLevel(guess)}</span>
                      <span className="text-sm text-slate-500">/ 10</span>
                    </div>
                    <div className="text-xs text-slate-500">geschätzt, noch kein Test</div>
                  </>
                ) : (
                  <div className="font-semibold text-white">Noch kein Test</div>
                )}
                {lvl != null && (
                  <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                    <div className={clsx('h-full rounded-full', THEME[kind].bg)} style={{ width: `${(lvl / 10) * 100}%` }} />
                  </div>
                )}
              </div>
              <Link
                to={`/live/${THEME[kind].path}?assess=1`}
                className="shrink-0 rounded-xl border border-line bg-white/5 px-3 py-2 text-sm font-medium text-slate-200 hover:bg-white/10"
              >
                {lvl != null ? 'Neu testen' : 'Test (6 min)'}
              </Link>
            </Card>
          )
        })}
      </div>
    </section>
  )
}

// ───────────────────────────── Plan anlegen ─────────────────────────────

interface Preset {
  goal: Goal
  hint?: string
}

/** Zeitziel knapp über der heutigen Prognose, auf runde Werte gebracht (≤ 2 km: 5 s, ≤ 10 km: 30 s, sonst 1 min). */
function timeGoal(kind: DeviceKind, cap: number | null | undefined, distance: number, factor: number, fallback: number): number {
  if (!cap) return fallback
  const step = distance <= 2000 ? 5 : distance <= 10000 ? 30 : 60
  return Math.floor((predictTime(kind, cap, distance) * factor) / step) * step
}

const WEIGHT_LOSS_HINT = 'ruhiger Puls, keine langen Einheiten, viel Steigung'

function presets(kind: DeviceKind, level: number | null, cap: number | null | undefined): Preset[] {
  const lvlGoal = Math.min(10, Math.round(((level ?? 3) + 1) * 2) / 2)
  const dt = (distance_m: number, factor: number, fallback: number, label?: string, hint?: string): Preset => ({
    goal: { type: 'distance_time', kind, distance_m, time_s: timeGoal(kind, cap, distance_m, factor, fallback), ...(label ? { label } : {}) },
    hint,
  })
  const common: Preset[] = [
    { goal: { type: 'duration', kind, minutes: 30 } },
    { goal: { type: 'duration', kind, minutes: 60 } },
    { goal: { type: 'level', kind, level: lvlGoal }, hint: 'ein Level besser als heute' },
    { goal: { type: 'weight_loss', kind }, hint: WEIGHT_LOSS_HINT },
  ]
  if (kind === 'myrun')
    return [
      dt(5000, 0.95, 1800, '5 km Wettkampf'),
      dt(10000, 0.95, 3600, '10 km Wettkampf'),
      dt(21098, 0.97, 7800, 'Halbmarathon', 'mindestens 10 Wochen einplanen'),
      dt(42195, 0.98, 16200, 'Marathon', 'mindestens 16 Wochen einplanen'),
      ...common,
    ]
  return [dt(2000, 0.95, 540), dt(2000, 0.91, 480), dt(5000, 0.95, 1500), ...common]
}

/** Ziele für beide Geräte zusammen. Strecken und Zeiten gibt es nur mit einem Gerät. */
const NEUTRAL_PRESETS: Preset[] = [
  { goal: { type: 'endurance' }, hint: 'Länger durchhalten, mit Intervallen und wachsenden langen Einheiten' },
  { goal: { type: 'strength' }, hint: 'Kräftige Züge mit wenig Schlägen und Läufe bergauf' },
  { goal: { type: 'weight_loss' }, hint: 'Ruhiger Puls, keine langen Einheiten, viel Steigung' },
]

const RAMP_LEVEL = 3 // wie im Backend (planner.RAMP_LEVEL)

/** Welches Gerät bekommt in Plänen mit beiden Geräten einen sanften Einstieg? */
function rampKind(profile: Profile | null): DeviceKind | null {
  if (!profile) return null
  if (profile.level_run == null || profile.level_run < RAMP_LEVEL) return 'myrun'
  if (profile.level_row == null || profile.level_row < RAMP_LEVEL) return 'pm5'
  return null
}

/** Empfohlene Mindestdauer in Wochen je Ziel. */
function minWeeks(goal: Goal | null): number {
  if (goal?.type !== 'distance_time' || goal.kind !== 'myrun') return 2
  return goal.distance_m > 30000 ? 16 : goal.distance_m > 15000 ? 10 : 2
}

const sameGoal = (a: Goal | null, b: Goal) => JSON.stringify(a) === JSON.stringify(b)

function addWeeks(n: number) {
  const d = new Date()
  d.setDate(d.getDate() + n * 7)
  return d.toISOString().slice(0, 10)
}

function parseTime(v: string): number | null {
  const m = v.trim().match(/^(\d{1,3}):([0-5]\d)$/)
  return m ? Number(m[1]) * 60 + Number(m[2]) : null
}

function WizardStep({ n, title, children, done }: { n: number; title: string; children: ReactNode; done?: boolean }) {
  return (
    <section>
      <div className="mb-3 flex items-center gap-3">
        <span
          className={clsx(
            'flex h-7 w-7 items-center justify-center rounded-full text-sm font-bold',
            done ? 'bg-good text-ink' : 'bg-white/10 text-white',
          )}
        >
          {n}
        </span>
        <h2 className="text-lg font-semibold text-white">{title}</h2>
      </div>
      {children}
    </section>
  )
}

function PlanWizard({ profile }: { profile: Profile | null }) {
  const setPlan = usePlan((s) => s.set)
  const [type, setType] = useState<PlanType | null>(null)
  const [goal, setGoal] = useState<Goal | null>(null)
  const [custom, setCustom] = useState({ kind: 'myrun' as DeviceKind, mode: 'distance_time' as Goal['type'], distance: '', time: '', minutes: '' })
  const [useCustom, setUseCustom] = useState(false)
  const [targetDate, setTargetDate] = useState(addWeeks(10))
  const [days, setDays] = useState(3)
  const [strength, setStrength] = useState(false)
  const [stretch, setStretch] = useState(true)
  const [catalog, setCatalog] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const kinds = type ? KINDS_FOR[type] : []
  const both = kinds.length > 1
  const missingTests = kinds.filter((k) => (k === 'pm5' ? !profile?.capacity_row : !profile?.capacity_run))
  const noTest = !profile?.capacity_row && !profile?.capacity_run
  const ramp = both ? rampKind(profile) : null

  const customGoal: Goal | null = useMemo(() => {
    const kind = kinds.includes(custom.kind) ? custom.kind : kinds[0]
    if (!kind) return null
    if (custom.mode === 'distance_time') {
      const dist = Number(custom.distance.replace(',', '.'))
      const time = parseTime(custom.time)
      if (!dist || !time) return null
      return { type: 'distance_time', kind, distance_m: Math.round(kind === 'myrun' ? dist * 1000 : dist), time_s: time }
    }
    if (custom.mode === 'duration') {
      const minutes = Number(custom.minutes)
      return minutes >= 10 ? { type: 'duration', kind, minutes } : null
    }
    return null
  }, [custom, kinds])

  const finalGoal = useCustom ? customGoal : goal
  const weeks = Math.ceil((new Date(targetDate).getTime() - Date.now()) / (7 * 86_400_000))

  const create = async () => {
    if (!type || !finalGoal) return
    setBusy(true)
    setError('')
    try {
      setPlan(await api<Plan>('/api/plans', { body: { plan_type: type, goal: finalGoal, target_date: targetDate, days_per_week: days, strength, stretch } }))
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card className="space-y-8 p-5 md:p-7">
      <div className="flex items-center gap-3">
        <ClipboardList className="h-6 w-6 text-row" />
        <div>
          <div className="text-xl font-bold text-white">Neuen Plan anlegen</div>
          <div className="text-sm text-slate-400">Vier Schritte – danach steht dein Plan bis zum Zieldatum.</div>
        </div>
      </div>

      <WizardStep n={1} title="Wie möchtest du trainieren?" done={!!type}>
        <div className="grid gap-3 sm:grid-cols-2">
          {(Object.keys(PLAN_TYPES) as PlanType[]).map((t) => (
            <button
              key={t}
              onClick={() => {
                setType(t)
                setGoal(null)
                setUseCustom(false)
                setCustom((c) => ({ ...c, kind: KINDS_FOR[t].includes(c.kind) ? c.kind : KINDS_FOR[t][0] }))
              }}
              className={clsx(
                'rounded-2xl border p-4 text-left transition',
                type === t ? 'border-row/60 bg-row/10' : 'border-line bg-panel-2/60 hover:border-slate-600',
              )}
            >
              <div className="flex items-center gap-2">
                {KINDS_FOR[t].map((k) => (
                  <KindBadge key={k} kind={k} />
                ))}
                <span className="ml-1 font-semibold text-white">{PLAN_TYPES[t].label}</span>
              </div>
              <p className="mt-2 text-sm text-slate-400">{PLAN_TYPES[t].text}</p>
            </button>
          ))}
        </div>
        {type && missingTests.length > 0 && (
          <div
            className={clsx(
              'mt-3 rounded-xl border p-3 text-sm',
              noTest ? 'border-amber-400/30 bg-amber-400/5 text-amber-200' : 'border-line bg-panel-2/60 text-slate-300',
            )}
          >
            {noTest
              ? 'Dafür brauchst du zuerst einen Einschätzungstest: '
              : 'Dein Level ist hier nur aus dem anderen Gerät geschätzt. Deine ersten ruhigen Einheiten mit Puls korrigieren es. Genauer wird es mit dem Test '}
            {missingTests.map((k, i) => (
              <span key={k}>
                {i > 0 && ' oder '}
                <Link to={`/live/${THEME[k].path}?assess=1`} className="font-semibold underline">
                  {THEME[k].label}
                </Link>
              </span>
            ))}
            . Er dauert 6 Minuten.
          </div>
        )}
      </WizardStep>

      {type && !noTest && (
        <>
          <WizardStep n={2} title="Was ist dein Ziel?" done={!!finalGoal}>
            <div className="space-y-4">
              {both && (
                <>
                  <div className="grid gap-2 sm:grid-cols-3">
                    {NEUTRAL_PRESETS.map((p) => (
                      <button
                        key={p.goal.type}
                        onClick={() => setGoal(p.goal)}
                        className={clsx(
                          'flex flex-col items-start justify-start rounded-xl border p-3 text-left transition',
                          sameGoal(goal, p.goal) ? 'border-row/60 bg-row/10' : 'border-line bg-panel-2/60 hover:border-slate-600',
                        )}
                      >
                        <span className="font-medium text-white">{goalLabel(p.goal)}</span>
                        <span className="mt-0.5 text-xs text-slate-400">{p.hint}</span>
                      </button>
                    ))}
                  </div>
                  <p className="text-xs text-slate-500">
                    Für eine Strecke in einer bestimmten Zeit, zum Beispiel 5 km, wähle oben Rudern oder Laufen.
                  </p>
                  {ramp && (
                    <p className="rounded-xl border border-line bg-panel-2/60 p-3 text-sm text-slate-300">
                      <span className={clsx('font-semibold', THEME[ramp].text)}>Sanfter Einstieg beim {THEME[ramp].label}:</span>{' '}
                      Es beginnt mit etwa einem Viertel der Zeit und wächst bis Woche 7 auf die Hälfte.{' '}
                      {ramp === 'myrun' && 'In den ersten vier Wochen wechseln sich Traben und Gehen ab, damit sich Sehnen und Gelenke gewöhnen.'}
                    </p>
                  )}
                </>
              )}
              {!both && kinds.map((kind) => {
                const cap = kind === 'pm5' ? profile?.capacity_row ?? profile?.estimated_row : profile?.capacity_run ?? profile?.estimated_run
                const lvl = kind === 'pm5' ? profile?.level_row ?? profile?.estimated_level_row : profile?.level_run ?? profile?.estimated_level_run
                return (
                  <div key={kind}>
                    <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                      {presets(kind, lvl ?? null, cap).map((p) => {
                        const predicted = p.goal.type === 'distance_time' && cap ? predictTime(kind, cap, p.goal.distance_m) : null
                        const ratio = predicted && p.goal.type === 'distance_time' ? predicted / p.goal.time_s : null
                        return (
                          <button
                            key={goalLabel(p.goal)}
                            onClick={() => {
                              setGoal(p.goal)
                              setUseCustom(false)
                              if (weeks < minWeeks(p.goal)) setTargetDate(addWeeks(minWeeks(p.goal)))
                            }}
                            className={clsx(
                              'rounded-xl border p-3 text-left transition',
                              !useCustom && sameGoal(goal, p.goal) ? 'border-row/60 bg-row/10' : 'border-line bg-panel-2/60 hover:border-slate-600',
                            )}
                          >
                            <div className="font-medium text-white">{goalLabel(p.goal)}</div>
                            <div className="mt-0.5 text-xs text-slate-400">
                              {predicted && ratio
                                ? `Heute geschätzt ${fmtTime(predicted)} · ${ratio <= 1 ? 'schon drin' : ratio < 1.08 ? 'realistisch' : ratio < 1.18 ? 'ambitioniert' : 'sehr ehrgeizig'}`
                                : (p.hint ?? 'Ausdauer aufbauen')}
                            </div>
                          </button>
                        )
                      })}
                    </div>
                  </div>
                )
              })}

              {!both && <div className={clsx('rounded-xl border p-3', useCustom ? 'border-row/60 bg-row/5' : 'border-line')}>
                <button onClick={() => setUseCustom(!useCustom)} className="flex w-full items-center justify-between text-left">
                  <span className="font-medium text-white">Eigenes Ziel</span>
                  <ChevronDown className={clsx('h-4 w-4 text-slate-400 transition', useCustom && 'rotate-180')} />
                </button>
                {useCustom && (
                  <div className="mt-3 flex flex-wrap items-end gap-3">
                    <Segmented
                      value={custom.mode}
                      options={[
                        { value: 'distance_time', label: 'Strecke in Zeit' },
                        { value: 'duration', label: 'Dauer am Stück' },
                      ]}
                      onChange={(v) => setCustom({ ...custom, mode: v as Goal['type'] })}
                    />
                    {custom.mode === 'distance_time' ? (
                      <>
                        <SmallInput
                          label={custom.kind === 'myrun' && kinds.includes('myrun') ? 'Strecke (km)' : 'Strecke (m)'}
                          value={custom.distance}
                          onChange={(v) => setCustom({ ...custom, distance: v })}
                          placeholder={custom.kind === 'myrun' ? '7,5' : '3000'}
                        />
                        <SmallInput label="Zeit (mm:ss)" value={custom.time} onChange={(v) => setCustom({ ...custom, time: v })} placeholder="45:00" />
                      </>
                    ) : (
                      <SmallInput label="Minuten" value={custom.minutes} onChange={(v) => setCustom({ ...custom, minutes: v })} placeholder="45" />
                    )}
                  </div>
                )}
              </div>}
            </div>
          </WizardStep>

          <WizardStep n={3} title="Bis wann und wie oft?" done={weeks >= 2}>
            <div className="flex flex-wrap items-end gap-4">
              <label className="block">
                <span className="mb-1.5 block text-xs font-medium text-slate-400">Zieldatum</span>
                <input
                  type="date"
                  value={targetDate}
                  min={addWeeks(2)}
                  max={addWeeks(52)}
                  onChange={(e) => setTargetDate(e.target.value)}
                  className="rounded-xl border border-line bg-ink/60 px-4 py-2.5 text-white"
                />
              </label>
              <div>
                <span className="mb-1.5 block text-xs font-medium text-slate-400">Trainingstage pro Woche</span>
                <Segmented
                  value={String(days)}
                  options={[2, 3, 4].map((d) => ({ value: String(d), label: `${d} Tage` }))}
                  onChange={(v) => setDays(Number(v))}
                />
              </div>
              <div className="text-sm text-slate-400">{weeks >= 2 ? `${weeks} Wochen` : 'mindestens 2 Wochen'}</div>
            </div>
            {finalGoal?.type === 'weight_loss' ? (
              <p className="mt-3 text-sm text-slate-400">
                Jede Woche: {days - 1} × ruhige Ausdauer bzw. Steigungslauf, 1 × etwas längere ruhige Einheit (höchstens
                ca. 55 min). Keine harten Intervalle, der Puls bleibt unter ca. 70 % deiner Pulsreserve. Liegt er im Schnitt
                höher, nimmt der Plan das Tempo zurück.
                {!profile?.weight_kg && (
                  <>
                    {' '}
                    Trag dein Gewicht unter{' '}
                    <Link to="/settings" className="underline">
                      Einstellungen
                    </Link>{' '}
                    ein, dann stimmt die Kalorienanzeige besser.
                  </>
                )}
              </p>
            ) : (
              <p className="mt-3 text-sm text-slate-400">
                Jede Woche: {finalGoal?.type === 'strength' ? `${days > 3 ? 2 : 1} × Kraftintervalle` : <>1 × {kinds.includes('myrun') ? 'Intervalle, Tempo- oder Hügellauf' : 'Intervalle'}</>}, 1 × lange
                Einheit{days > 2 ? `, ${finalGoal?.type === 'strength' ? 1 : days - 2} × ruhiger Ausgleich` : ''}. Jede 4. Woche ist zur Erholung leichter.
                Laufband-Einheiten haben Steigung (lange Läufe wellig mit 1–3 %).
              </p>
            )}
            {weeks < minWeeks(finalGoal) && (
              <p className="mt-2 text-sm text-amber-200">
                Für dieses Ziel sind mindestens {minWeeks(finalGoal)} Wochen Vorbereitung sinnvoll.
              </p>
            )}
            <div className="mt-4 grid gap-2 sm:grid-cols-2">
              <Toggle
                on={strength}
                onChange={setStrength}
                title="Kraft nach der Einheit"
                text={`${finalGoal?.type === 'strength' ? 'Nach jeder ruhigen Einheit' : '2× pro Woche'}, ca. 10 min: Kniebeugen, Liegestütze, Plank … Nie nach harten Einheiten.`}
              />
              <Toggle on={stretch} onChange={setStretch} title="Dehnen am Ende" text="Nach jeder Einheit ca. 4 min, passend zum Gerät." />
            </div>
            <button onClick={() => setCatalog(true)} className="mt-2 text-xs text-slate-400 underline hover:text-white">
              Alle Übungen ansehen
            </button>
            {catalog && <CatalogDialog onClose={() => setCatalog(false)} />}
          </WizardStep>

          <WizardStep n={4} title="Plan erstellen">
            {error && <div className="mb-3 rounded-xl border border-rose-400/30 bg-rose-500/10 p-3 text-sm text-rose-200">{error}</div>}
            <button
              onClick={create}
              disabled={busy || !finalGoal || weeks < 2}
              className="inline-flex items-center gap-2 rounded-xl bg-row px-5 py-3 font-semibold text-ink hover:bg-cyan-300 disabled:opacity-40"
            >
              {busy ? <Loader2 className="h-5 w-5 animate-spin" /> : <Sparkles className="h-5 w-5" />}
              {finalGoal ? `Plan für „${goalLabel(finalGoal)}“ erstellen` : 'Ziel wählen'}
            </button>
          </WizardStep>
        </>
      )}
    </Card>
  )
}

/** Übungen als Fenster über dem Assistenten: Die Eingaben bleiben erhalten. */
function CatalogDialog({ onClose }: { onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    document.body.style.overflow = 'hidden'
    return () => {
      window.removeEventListener('keydown', onKey)
      document.body.style.overflow = ''
    }
  }, [onClose])
  return (
    <div className="fixed inset-0 z-[60] flex flex-col bg-ink/95 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label="Übungen">
      <div className="flex items-center gap-3 border-b border-line px-4 py-3 md:px-8">
        <div className="min-w-0 flex-1">
          <div className="text-lg font-bold text-white">Übungen</div>
          <div className="text-xs text-slate-400">Orange zeigt, wo du die Übung spürst.</div>
        </div>
        <button onClick={onClose} className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-panel-2 px-4 py-2 font-semibold text-white">
          <X className="h-4 w-4" /> Zurück zum Plan
        </button>
      </div>
      <div className="flex-1 overflow-y-auto px-4 py-5 md:px-8">
        <ExerciseCatalog />
      </div>
    </div>
  )
}

function Toggle({ on, onChange, title, text }: { on: boolean; onChange: (v: boolean) => void; title: string; text: string }) {
  return (
    <button
      onClick={() => onChange(!on)}
      className={clsx(
        'flex items-start gap-3 rounded-xl border p-3 text-left transition',
        on ? 'border-row/60 bg-row/10' : 'border-line bg-panel-2/60 hover:border-slate-600',
      )}
    >
      <span className={clsx('mt-0.5 flex h-5 w-9 shrink-0 rounded-full p-0.5 transition', on ? 'bg-row' : 'bg-white/15')}>
        <span className={clsx('h-4 w-4 rounded-full bg-white transition', on && 'translate-x-4')} />
      </span>
      <span>
        <span className="block font-medium text-white">{title}</span>
        <span className="block text-xs text-slate-400">{text}</span>
      </span>
    </button>
  )
}

function Segmented({ value, options, onChange }: { value: string; options: { value: string; label: string }[]; onChange: (v: string) => void }) {
  return (
    <div className="inline-flex rounded-xl border border-line bg-ink/60 p-1">
      {options.map((o) => (
        <button
          key={o.value}
          onClick={() => onChange(o.value)}
          className={clsx(
            'rounded-lg px-3 py-1.5 text-sm font-medium transition',
            value === o.value ? 'bg-white/15 text-white' : 'text-slate-400 hover:text-white',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

function SmallInput({ label, value, onChange, placeholder }: { label: string; value: string; onChange: (v: string) => void; placeholder?: string }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-xs font-medium text-slate-400">{label}</span>
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        inputMode="decimal"
        className="w-28 rounded-xl border border-line bg-ink/60 px-3 py-2 text-white placeholder-slate-600"
      />
    </label>
  )
}

// ───────────────────────────── Plan anzeigen ─────────────────────────────

function GoalProgress({ plan }: { plan: Plan }) {
  const gs = plan.goal_status
  if (gs.levels) {
    return (
      <div className="mt-4 grid grid-cols-2 gap-3">
        {gs.levels.map((l) => (
          <div key={l.kind} className="rounded-xl bg-ink/40 p-3">
            <div className="text-xs text-slate-400">Level {THEME[l.kind].label}</div>
            <div className={clsx('text-2xl font-bold tabular-nums', THEME[l.kind].text)}>{fmtLevel(l.now)}</div>
            <div className="text-xs text-slate-500">zu Beginn {fmtLevel(l.start)}</div>
          </div>
        ))}
        {plan.goal.ramp && plan.current_week < 6 && (
          <p className="col-span-2 text-xs text-slate-400">
            Sanfter Einstieg beim {THEME[plan.goal.ramp.kind].label}: Der Anteil wächst bis Woche 7 auf die Hälfte.
          </p>
        )}
      </div>
    )
  }
  if (gs.predicted_s && gs.goal_s) {
    const reached = gs.predicted_s <= gs.goal_s
    return (
      <div className="mt-4 grid grid-cols-2 gap-3">
        <div className="rounded-xl bg-ink/40 p-3">
          <div className="text-xs text-slate-400">Prognose heute</div>
          <div className={clsx('text-2xl font-bold tabular-nums', reached ? 'text-good' : 'text-white')}>{fmtTime(gs.predicted_s)}</div>
        </div>
        <div className="rounded-xl bg-ink/40 p-3">
          <div className="text-xs text-slate-400">Ziel</div>
          <div className="text-2xl font-bold tabular-nums text-white">{fmtTime(gs.goal_s)}</div>
        </div>
        <p className="col-span-2 text-xs text-slate-400">
          {reached
            ? 'Nach deiner aktuellen Fitness ist das Ziel schon in Reichweite. Jetzt geht es ums Festigen.'
            : `Dafür brauchst du etwa Fitnesslevel ${fmtLevel(gs.needed_level)} – aktuell ${fmtLevel(gs.level)}.`}
        </p>
      </div>
    )
  }
  if (gs.needed_level && gs.level != null) {
    return (
      <div className="mt-4">
        <div className="flex justify-between text-xs text-slate-400">
          <span>Level {fmtLevel(gs.level)}</span>
          <span>Ziel {fmtLevel(gs.needed_level)}</span>
        </div>
        <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-white/10">
          <div className="h-full rounded-full bg-good" style={{ width: `${Math.min(100, (gs.level / gs.needed_level) * 100)}%` }} />
        </div>
      </div>
    )
  }
  return null
}

function KcalRow({ plan }: { plan: Plan }) {
  const gs = plan.goal_status
  if (gs.kcal_total == null) return null
  const wl = plan.goal.type === 'weight_loss'
  return (
    <div className="mt-4 grid grid-cols-2 gap-3">
      <div className="rounded-xl bg-ink/40 p-3">
        <div className="flex items-center gap-1.5 text-xs text-slate-400">
          <Flame className="h-3.5 w-3.5 text-orange-400" /> Diese Woche
        </div>
        <div className="text-2xl font-bold tabular-nums text-white">
          {Math.round(gs.kcal_week ?? 0)} <span className="text-sm font-medium text-slate-500">kcal</span>
        </div>
      </div>
      <div className="rounded-xl bg-ink/40 p-3">
        <div className="text-xs text-slate-400">Seit Planbeginn</div>
        <div className="text-2xl font-bold tabular-nums text-white">
          {Math.round(gs.kcal_total)} <span className="text-sm font-medium text-slate-500">kcal</span>
        </div>
      </div>
      {wl && gs.hr_ceiling && (
        <p className="col-span-2 text-xs text-slate-400">
          Puls-Obergrenze {gs.hr_ceiling}
          {gs.avg_hr_week != null && (
            <>
              {' '}· diese Woche im Schnitt{' '}
              <span className={gs.avg_hr_week > gs.hr_ceiling ? 'font-semibold text-amber-300' : 'font-semibold text-good'}>
                {gs.avg_hr_week}
              </span>
            </>
          )}
          . Ruhig bleiben verbrennt anteilig mehr Fett und hält dich länger durch. Kalorien sind geschätzt (±15–20 %).
        </p>
      )}
    </div>
  )
}

function StepList({ ps }: { ps: PlanSession }) {
  return (
    <div className="space-y-3 border-t border-line/60 px-3 pb-3 pt-2">
      {ps.parts.map((p, i) => (
        <div key={i}>
          {ps.parts.length > 1 && <div className={clsx('mb-1 text-xs font-semibold', THEME[p.kind].text)}>{THEME[p.kind].label}</div>}
          <div className="grid gap-x-6 text-xs sm:grid-cols-2">
            {p.steps.map((s, j) => (
              <div key={j} className="flex justify-between gap-3 border-b border-line/40 py-1">
                <span className="text-slate-300">{s.label}</span>
                <span className="tabular-nums text-slate-400">
                  {fmtTime(s.duration_s)} ·{' '}
                  {p.kind === 'pm5'
                    ? `${fmtPace500(s.pace_s_per_500m)} /500 m · ${s.spm} SPM`
                    : `${fmtSpeed(s.speed_kmh)} km/h · ${fmtSpeed(s.incline_pct ?? 0)} %`}
                </span>
              </div>
            ))}
          </div>
          {p.hr_max && <div className="mt-1 text-xs text-slate-500">Puls höchstens {p.hr_max}</div>}
          {p.damper && <div className="mt-1 text-xs text-slate-500">Klappe {p.damper}</div>}
        </div>
      ))}
    </div>
  )
}

function StatusIcon({ ps }: { ps: PlanSession }) {
  if (ps.status === 'done') return <CheckCircle2 className="h-5 w-5 text-good" />
  if (ps.status === 'skipped') return <SkipForward className="h-5 w-5 text-slate-600" />
  return <CircleDashed className="h-5 w-5 text-slate-500" />
}

function SessionLine({ ps, startable }: { ps: PlanSession; startable: boolean }) {
  const [open, setOpen] = useState(false)
  return (
    <div className={clsx('rounded-xl border border-line', ps.status === 'skipped' && 'opacity-50')}>
    <div
      className="flex cursor-pointer items-center gap-3 p-3"
      onClick={() => setOpen(!open)}
      title="Abschnitte anzeigen"
    >
      <StatusIcon ps={ps} />
      <div className="flex shrink-0 -space-x-2">
        {ps.parts.map((p, i) => (
          <KindBadge key={i} kind={p.kind} />
        ))}
      </div>
      <div className="min-w-0 flex-1">
        <div className="truncate font-medium text-white">{ps.title}</div>
        <div className="truncate text-xs text-slate-400">
          {fmtMinutes(sessionMinutes(ps))} · {ps.parts[0].subtitle}
          {ps.parts_done > 0 && ps.status === 'planned' ? ` · Teil ${ps.parts_done}/${ps.parts.length} erledigt` : ''}
        </div>
        {startable && (
          <div className="mt-1.5">
            <ExtrasLinks psId={ps.id} part={ps.parts.length - 1} after={ps.parts[ps.parts.length - 1].after} />
          </div>
        )}
      </div>
      <Chip className={clsx('hidden sm:inline-flex', INTENSITY_STYLE[ps.parts[0].intensity])}>{CATEGORY_LABEL[ps.category]}</Chip>
      {startable && ps.status === 'planned' && (
        <Link
          to={startLink(ps)}
          onClick={(e) => e.stopPropagation()}
          className="rounded-lg bg-white/10 p-2 text-white hover:bg-white/20"
          aria-label="Starten"
        >
          <Play className="h-4 w-4 fill-current" />
        </Link>
      )}
      <ChevronDown className={clsx('h-4 w-4 shrink-0 text-slate-500 transition', open && 'rotate-180')} />
    </div>
    {open && <StepList ps={ps} />}
    </div>
  )
}

const STATUS_LABEL = { done: 'abgeschlossen', cancelled: 'beendet' } as const

/** Frühere Pläne: beendete und abgeschlossene, mit Bilanz; beendete lassen sich fortsetzen. */
function PastPlans({ hasActive }: { hasActive: boolean }) {
  const setPlan = usePlan((s) => s.set)
  const [plans, setPlans] = useState<PastPlan[] | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    api<PastPlan[]>('/api/plans').then(setPlans).catch(() => setPlans([]))
  }, [hasActive])
  if (!plans?.length) return null

  const resume = async (id: string) => {
    if (hasActive && !window.confirm('Der aktuelle Plan wird dabei beendet. Fortsetzen?')) return
    setBusy(id)
    setError('')
    try {
      setPlan(await api<Plan>(`/api/plans/${id}/resume`, { method: 'POST' }))
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(null)
    }
  }

  const f = (d: string) => new Date(d).toLocaleDateString('de-DE', { day: 'numeric', month: 'short', year: 'numeric' })
  return (
    <section>
      <SectionTitle>Frühere Pläne</SectionTitle>
      {error && <div className="mb-2 rounded-xl border border-rose-400/30 bg-rose-500/10 p-3 text-sm text-rose-200">{error}</div>}
      <div className="space-y-2">
        {plans.map((p) => (
          <div key={p.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-line bg-panel/60 p-3">
            <History className="h-5 w-5 shrink-0 text-slate-500" />
            <div className="min-w-0 flex-1">
              <div className="truncate font-medium text-white">
                {goalLabel(p.goal)} <span className="text-sm font-normal text-slate-500">· {PLAN_TYPES[p.plan_type].label}</span>
              </div>
              <div className="text-xs text-slate-400">
                {f(p.start_date)} – {f(p.target_date)} · {p.sessions_done} von {p.sessions_total} Einheiten ·{' '}
                {STATUS_LABEL[p.status]}
              </div>
            </div>
            {p.can_resume && (
              <button
                onClick={() => resume(p.id)}
                disabled={busy === p.id}
                className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-panel-2 px-3 py-2 text-sm font-semibold text-white disabled:opacity-40"
              >
                {busy === p.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <RotateCcw className="h-4 w-4" />} Fortsetzen
              </button>
            )}
          </div>
        ))}
      </div>
      <p className="mt-2 text-xs text-slate-500">
        Deine Trainings bleiben immer im Verlauf. Ein beendeter Plan lässt sich fortsetzen, solange das Zieldatum mindestens
        eine Woche entfernt ist; verpasste Wochen werden dabei übersprungen.
      </p>
    </section>
  )
}

function weekRange(plan: Plan, week: number): string {
  const start = new Date(plan.start_date)
  start.setDate(start.getDate() + week * 7)
  const end = new Date(start)
  end.setDate(end.getDate() + 6)
  const f = (d: Date) => d.toLocaleDateString('de-DE', { day: 'numeric', month: 'short' })
  return `${f(start)} – ${f(end)}`
}

function PlanOverview({ plan }: { plan: Plan }) {
  const setPlan = usePlan((s) => s.set)
  const next = nextSession(plan)
  const [openWeek, setOpenWeek] = useState<number | null>(plan.current_week)
  const [confirmCancel, setConfirmCancel] = useState(false)
  const byWeek = useMemo(() => {
    const m = new Map<number, PlanSession[]>()
    for (const s of plan.sessions) m.set(s.week, [...(m.get(s.week) ?? []), s])
    return m
  }, [plan.sessions])
  const done = plan.sessions.filter((s) => s.status === 'done').length
  const thisWeek = byWeek.get(plan.current_week) ?? []

  useEffect(() => {
    if (!confirmCancel) return
    const t = setTimeout(() => setConfirmCancel(false), 3000)
    return () => clearTimeout(t)
  }, [confirmCancel])

  const cancel = async () => {
    await api(`/api/plans/${plan.id}`, { method: 'DELETE' })
    setPlan(null)
  }

  return (
    <div className="space-y-8">
      <div className="grid gap-4 lg:grid-cols-5">
        {/* Ziel */}
        <Card className="lg:col-span-2">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
            <Target className="h-4 w-4" /> Ziel · {PLAN_TYPES[plan.plan_type].label}
          </div>
          <div className="mt-2 text-2xl font-bold text-white">{goalLabel(plan.goal)}</div>
          <div className="mt-1 flex items-center gap-2 text-sm text-slate-400">
            <CalendarDays className="h-4 w-4" /> bis{' '}
            {new Date(plan.target_date).toLocaleDateString('de-DE', { day: 'numeric', month: 'long', year: 'numeric' })}
          </div>
          <GoalProgress plan={plan} />
          <KcalRow plan={plan} />
          <div className="mt-4">
            <div className="flex justify-between text-xs text-slate-400">
              <span>
                Woche {plan.current_week + 1} von {plan.weeks}
              </span>
              <span>
                {done} von {plan.sessions.length} Einheiten
              </span>
            </div>
            <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-white/10">
              <div className="h-full rounded-full bg-row" style={{ width: `${(done / Math.max(1, plan.sessions.length)) * 100}%` }} />
            </div>
          </div>
        </Card>

        {/* Nächste Einheit */}
        <div className="lg:col-span-3">
          {next ? (
            <NextSessionCard ps={next} ahead={next.week > plan.current_week} />
          ) : (
            <Card className="flex h-full flex-col items-center justify-center text-center">
              <Flag className="h-8 w-8 text-good" />
              <div className="mt-2 text-lg font-semibold text-white">Alles erledigt!</div>
              <p className="text-sm text-slate-400">Für diese Woche steht nichts mehr an.</p>
            </Card>
          )}
        </div>
      </div>

      {/* Diese Woche */}
      <section>
        <SectionTitle>
          Diese Woche · {weekRange(plan, plan.current_week)}
        </SectionTitle>
        <div className="space-y-2">
          {thisWeek.map((ps) => (
            <SessionLine key={ps.id} ps={ps} startable />
          ))}
        </div>
      </section>

      {/* Alle Wochen */}
      <section>
        <SectionTitle>Alle Wochen</SectionTitle>
        <div className="space-y-2">
          {[...byWeek.entries()].map(([week, sessions]) => {
            const open = openWeek === week
            const weekDone = sessions.filter((s) => s.status === 'done').length
            const mins = sessions.reduce((a, s) => a + sessionMinutes(s), 0)
            const deload = week % 4 === 3 && week < plan.weeks - 1
            return (
              <div key={week} className="rounded-2xl border border-line bg-panel/80">
                <button onClick={() => setOpenWeek(open ? null : week)} className="flex w-full items-center gap-3 p-3 text-left md:p-4">
                  <span
                    className={clsx(
                      'flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-sm font-bold',
                      week === plan.current_week ? 'bg-row text-ink' : week < plan.current_week ? 'bg-white/10 text-slate-300' : 'bg-white/5 text-slate-400',
                    )}
                  >
                    {week + 1}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="font-medium text-white">
                      Woche {week + 1}
                      {deload && <span className="ml-2 text-xs font-normal text-emerald-300">Erholungswoche</span>}
                      {week === plan.weeks - 1 && (
                        <span className="ml-2 text-xs font-normal text-amber-300">
                          {['weight_loss', 'endurance', 'strength'].includes(plan.goal.type) ? 'Letzte Woche' : 'Zielwoche'}
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-slate-400">
                      {weekRange(plan, week)} · {fmtMinutes(mins)} · {weekDone}/{sessions.length} erledigt
                    </div>
                  </div>
                  <ChevronDown className={clsx('h-5 w-5 text-slate-500 transition', open && 'rotate-180')} />
                </button>
                {open && (
                  <div className="space-y-2 px-3 pb-3 md:px-4 md:pb-4">
                    {sessions.map((ps) => (
                      <SessionLine key={ps.id} ps={ps} startable={week <= plan.current_week + 1} />
                    ))}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </section>

      {/* Anpassungen */}
      {plan.log.length > 0 && (
        <section>
          <SectionTitle>Anpassungen</SectionTitle>
          <Card className="space-y-2.5">
            {plan.log.slice(0, 12).map((l, i) => (
              <div key={i} className="flex items-start gap-2.5 text-sm">
                {l.kind === 'up' ? (
                  <TrendingUp className="mt-0.5 h-4 w-4 shrink-0 text-good" />
                ) : l.kind === 'down' ? (
                  <TrendingDown className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
                ) : (
                  <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
                )}
                <span className="flex-1 text-slate-300">{l.text}</span>
                <span className="shrink-0 text-xs text-slate-500">
                  {new Date(l.at).toLocaleDateString('de-DE', { day: 'numeric', month: 'short' })}
                </span>
              </div>
            ))}
          </Card>
        </section>
      )}

      <div className="flex justify-end">
        <button
          onClick={() => (confirmCancel ? cancel() : setConfirmCancel(true))}
          className={clsx(
            'rounded-xl border px-4 py-2.5 text-sm font-semibold transition',
            confirmCancel ? 'border-rose-400 bg-rose-500 text-white' : 'border-line bg-panel-2 text-rose-300',
          )}
        >
          {confirmCancel ? 'Wirklich beenden? Du findest ihn danach unter „Frühere Pläne“.' : 'Plan beenden'}
        </button>
      </div>
    </div>
  )
}

export function NextSessionCard({ ps, ahead = false }: { ps: PlanSession; ahead?: boolean }) {
  const part = Math.min(ps.parts_done, ps.parts.length - 1)
  const kind = ps.parts[part].kind
  const theme = THEME[kind]
  return (
    <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} className="h-full">
      <div className={clsx('relative h-full overflow-hidden rounded-3xl border bg-gradient-to-br p-5 md:p-7', theme.border, theme.gradient)}>
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <div className={clsx('text-xs font-semibold uppercase tracking-wider', theme.text)}>
              {ahead ? 'Vorziehen aus nächster Woche' : 'Nächste Einheit'} · {CATEGORY_LABEL[ps.category]}
            </div>
            <h2 className="mt-2 text-2xl font-bold text-white md:text-3xl">{ps.title}</h2>
            <div className="mt-2 space-y-1">
              {ps.parts.map((p, i) => (
                <p key={i} className={clsx('text-slate-300', i < ps.parts_done && 'line-through opacity-50')}>
                  {ps.parts.length > 1 && <span className="mr-1.5 text-slate-500">{i + 1}.</span>}
                  {ps.parts.length > 1 ? `${THEME[p.kind].label}: ` : ''}
                  {p.subtitle}
                </p>
              ))}
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              <ExtrasLinks psId={ps.id} part={ps.parts.length - 1} after={ps.parts[ps.parts.length - 1].after} />
              <Chip className="bg-white/10 text-slate-200">{fmtMinutes(sessionMinutes(ps))}</Chip>
              <Chip className={INTENSITY_STYLE[ps.parts[0].intensity]}>{ps.parts[0].intensity}</Chip>
            </div>
          </div>
          <div className="flex shrink-0 flex-col gap-2">
            {ps.parts.map((p, i) => (
              <KindBadge key={i} kind={p.kind} size="lg" />
            ))}
          </div>
        </div>
        <Link
          to={startLink(ps)}
          className={clsx('mt-6 inline-flex items-center gap-2 rounded-xl px-5 py-3 font-semibold transition', theme.button)}
        >
          <Play className="h-5 w-5 fill-current" /> {ps.parts_done > 0 ? `Weiter mit Teil ${ps.parts_done + 1}` : 'Training starten'}
          <ArrowRight className="h-4 w-4" />
        </Link>
      </div>
    </motion.div>
  )
}
