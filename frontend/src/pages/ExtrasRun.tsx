import clsx from 'clsx'
import { motion } from 'framer-motion'
import { ArrowRight, Check, Loader2, Pause, Play, SkipForward, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { api } from '../auth/api'
import { ExerciseFigure } from '../components/ExerciseFigure'
import { EXERCISES } from '../data/exercises'
import { beep, countdownBeep, finishFanfare, unlockAudio } from '../live/sound'
import { EXTRA_LABEL, extrasLink, markExtraDone, type ExtraItem, type ExtraKind, type Extras } from '../store/extras'
import type { PlanSession } from '../store/plan'

/** Ein Schritt im geführten Ablauf: Übung (Wiederholungen oder Halten) oder Pause/Wechsel. */
interface RunStep {
  item: ExtraItem
  kind: 'reps' | 'hold' | 'rest'
  seconds: number
  side?: 'links' | 'rechts'
  round?: string
}

function buildSteps(kind: ExtraKind, after: Extras): RunStep[] {
  const out: RunStep[] = []
  const push = (item: ExtraItem, round?: string) => {
    const sides = item.sides ? (['links', 'rechts'] as const) : [undefined]
    sides.forEach((side, i) => {
      if (i > 0) out.push({ item, kind: 'rest', seconds: kind === 'stretch' ? 5 : 10, side, round })
      out.push({ item, kind: item.hold_s ? 'hold' : 'reps', seconds: item.hold_s ?? 0, side, round })
    })
  }
  if (kind === 'strength' && after.strength) {
    const b = after.strength
    for (let r = 0; r < b.rounds; r++) {
      b.items.forEach((item, i) => {
        if (r > 0 || i > 0) out.push({ item, kind: 'rest', seconds: b.rest_s, round: `Runde ${r + 1}/${b.rounds}` })
        push(item, `Runde ${r + 1}/${b.rounds}`)
      })
    }
  }
  if (kind === 'stretch' && after.stretch) {
    after.stretch.items.forEach((item, i) => {
      if (i > 0) out.push({ item, kind: 'rest', seconds: 8 })
      push(item)
    })
  }
  return out
}

function useWakeLock() {
  useEffect(() => {
    if (!('wakeLock' in navigator)) return
    let lock: WakeLockSentinel | null = null
    navigator.wakeLock.request('screen').then((l) => (lock = l)).catch(() => {})
    return () => {
      lock?.release().catch(() => {})
    }
  }, [])
}

/** Geführter Kraft- oder Dehnblock nach einer Plan-Einheit. Neuer Block = neuer Ablauf (key). */
export default function ExtrasRun() {
  const { psId, part, kind } = useParams()
  return <Runner key={`${psId}/${part}/${kind}`} />
}

function Runner() {
  const { psId = '', part = '0', kind = 'stretch' } = useParams() as { psId: string; part: string; kind: ExtraKind }
  const navigate = useNavigate()
  const [ps, setPs] = useState<PlanSession | null>(null)
  const [error, setError] = useState('')
  const [index, setIndex] = useState(-1) // −1 = Übersicht vor dem Start
  const [left, setLeft] = useState(0)
  const [paused, setPaused] = useState(false)
  const tick = useRef<number | null>(null)
  useWakeLock()

  useEffect(() => {
    api<PlanSession>(`/api/plan-sessions/${psId}`).then(setPs).catch((e: Error) => setError(e.message))
  }, [psId])

  const after = ps?.parts[Number(part)]?.after
  const steps = useMemo(() => (after ? buildSteps(kind, after) : []), [after, kind])
  const step = steps[index]
  const done = index >= steps.length && steps.length > 0
  const other: ExtraKind = kind === 'strength' ? 'stretch' : 'strength'
  const otherNext = kind === 'strength' && after?.[other] // nach der Kraft dehnen

  const go = (i: number) => {
    setIndex(i)
    setLeft(steps[i]?.seconds ?? 0)
    if (i >= steps.length) {
      markExtraDone(psId, kind)
      finishFanfare()
    } else if (steps[i].kind !== 'rest') beep(1100, 0.2)
  }

  // Zeit läuft für Halten und Pausen; Wiederholungen bestätigt man selbst
  useEffect(() => {
    if (!step || step.kind === 'reps' || paused) return
    tick.current = window.setInterval(() => {
      setLeft((l) => {
        const n = l - 1
        if (n <= 3 && n > 0) countdownBeep(n)
        return n
      })
    }, 1000)
    return () => {
      if (tick.current) clearInterval(tick.current)
    }
  }, [step, paused])
  useEffect(() => {
    if (step && step.kind !== 'reps' && left <= 0) go(index + 1)
  }, [left]) // eslint-disable-line react-hooks/exhaustive-deps

  const title = EXTRA_LABEL[kind]
  if (error) return <Shell title={title}><p className="text-center text-slate-300">{error}</p></Shell>
  if (!ps) return <Shell title={title}><Loader2 className="mx-auto h-7 w-7 animate-spin text-slate-500" /></Shell>
  if (!steps.length) return <Shell title={title}><p className="text-center text-slate-300">Für diese Einheit ist kein Block geplant.</p></Shell>

  if (index < 0) {
    const items = (kind === 'strength' ? after!.strength!.items : after!.stretch!.items)
    return (
      <Shell title={title}>
        <p className="text-center text-slate-400">
          {kind === 'strength'
            ? `${after!.strength!.rounds} Runden, dazwischen ${after!.strength!.rest_s} s Pause · ca. ${after!.strength!.minutes} min`
            : `Jede Dehnung ruhig halten, nicht wippen · ca. ${after!.stretch!.minutes} min`}
        </p>
        <div className="mt-5 grid grid-cols-2 gap-3 md:grid-cols-4">
          {items.map((it) => (
            <div key={it.id} className="rounded-2xl border border-line bg-panel/80 p-3">
              <ExerciseFigure id={it.id} className="w-full rounded-xl bg-ink/40" />
              <div className="mt-2 text-sm font-semibold text-white">{EXERCISES[it.id].name}</div>
              <div className="text-xs text-slate-400">{dose(it)}</div>
            </div>
          ))}
        </div>
        <button
          onClick={() => {
            unlockAudio()
            go(0)
          }}
          className="mx-auto mt-6 flex items-center gap-2 rounded-2xl bg-row px-8 py-4 text-lg font-bold text-ink"
        >
          <Play className="h-5 w-5 fill-current" /> Los geht’s
        </button>
      </Shell>
    )
  }

  if (done) {
    return (
      <Shell title={title}>
        <motion.div initial={{ scale: 0.9, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} className="text-center">
          <div className="mx-auto flex h-20 w-20 items-center justify-center rounded-3xl bg-good/15">
            <Check className="h-10 w-10 text-good" />
          </div>
          <h2 className="mt-4 text-3xl font-bold text-white">{kind === 'strength' ? 'Kraft geschafft!' : 'Gut gedehnt!'}</h2>
          <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:justify-center">
            {otherNext && (
              <button
                onClick={() => navigate(extrasLink(psId, Number(part), other), { replace: true })}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-row px-5 py-3 font-semibold text-ink"
              >
                Weiter mit Dehnen <ArrowRight className="h-4 w-4" />
              </button>
            )}
            <Link to="/plan" className="rounded-xl border border-line bg-panel-2 px-5 py-3 font-semibold text-white">
              Zum Plan
            </Link>
          </div>
        </motion.div>
      </Shell>
    )
  }

  const ex = EXERCISES[step.item.id]
  const rest = step.kind === 'rest'
  const nextUp = rest ? step : steps.slice(index + 1).find((s) => s.kind !== 'rest')
  return (
    <Shell title={title} progress={index / steps.length}>
      <div className="grid items-center gap-6 md:grid-cols-2">
        <div className={clsx('rounded-3xl border border-line bg-panel/80 p-3', rest && 'opacity-60')}>
          <ExerciseFigure id={step.item.id} className="w-full" />
        </div>
        <div className="text-center md:text-left">
          <div className="text-sm font-semibold uppercase tracking-wider text-slate-400">
            {rest ? 'Pause · gleich' : step.round ?? 'Dehnen'}
            {step.side ? ` · ${step.side === 'links' ? 'linke' : 'rechte'} Seite` : ''}
          </div>
          <h2 className="mt-1 text-3xl font-bold text-white md:text-4xl">{ex.name}</h2>
          <div className="mt-4 text-7xl font-bold tabular-nums text-white">
            {step.kind === 'reps' ? `${step.item.reps} ×` : `${left} s`}
          </div>
          <ul className="mt-4 space-y-1 text-left text-slate-300">
            {ex.cues.map((c) => (
              <li key={c}>· {c}</li>
            ))}
          </ul>
          {!rest && nextUp && nextUp !== step && (
            <div className="mt-3 text-sm text-slate-500">
              Danach: {nextUp.item.id === step.item.id && nextUp.side ? `${nextUp.side === 'links' ? 'linke' : 'rechte'} Seite` : EXERCISES[nextUp.item.id].name}
            </div>
          )}
          <div className="mt-6 flex flex-wrap justify-center gap-3 md:justify-start">
            {step.kind === 'reps' ? (
              <button onClick={() => go(index + 1)} className="inline-flex items-center gap-2 rounded-2xl bg-good px-6 py-4 text-lg font-bold text-ink">
                <Check className="h-5 w-5" /> Geschafft
              </button>
            ) : (
              <button
                onClick={() => setPaused(!paused)}
                className="inline-flex items-center gap-2 rounded-2xl border border-line bg-panel-2 px-6 py-4 text-lg font-semibold text-white"
              >
                {paused ? <Play className="h-5 w-5" /> : <Pause className="h-5 w-5" />} {paused ? 'Weiter' : 'Pause'}
              </button>
            )}
            <button
              onClick={() => go(index + 1)}
              className="inline-flex items-center gap-2 rounded-2xl border border-line px-5 py-4 text-slate-300"
            >
              <SkipForward className="h-5 w-5" /> {rest ? 'Pause überspringen' : 'Überspringen'}
            </button>
          </div>
        </div>
      </div>
    </Shell>
  )
}

function dose(it: ExtraItem): string {
  const each = it.sides ? ' je Seite' : ''
  return it.reps ? `${it.reps} Wiederholungen${each}` : `${it.hold_s} s halten${each}`
}

function Shell({ title, progress, children }: { title: string; progress?: number; children: React.ReactNode }) {
  return (
    <div className="mx-auto min-h-dvh max-w-5xl px-4 py-5 md:px-8">
      <div className="mb-6 flex items-center gap-3">
        <h1 className="text-xl font-bold text-white">{title}</h1>
        {progress != null && (
          <div className="h-2 flex-1 overflow-hidden rounded-full bg-white/10">
            <div className="h-full rounded-full bg-good transition-all" style={{ width: `${progress * 100}%` }} />
          </div>
        )}
        <Link to="/plan" className="ml-auto rounded-xl border border-line p-2 text-slate-400 hover:text-white" aria-label="Schließen">
          <X className="h-5 w-5" />
        </Link>
      </div>
      {children}
    </div>
  )
}
