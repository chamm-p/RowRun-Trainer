import clsx from 'clsx'
import { motion } from 'framer-motion'
import { ArrowRight, Check, Loader2, Pause, Play, SkipForward, X } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { api } from '../auth/api'
import { ExerciseFigure } from '../components/ExerciseFigure'
import { EXERCISES } from '../data/exercises'
import { beep, countdownBeep, finishFanfare, unlockAudio } from '../live/sound'
import { EXTRA_LABEL, extrasLink, markExtraDone, type ExtraItem, type ExtraKind, type Extras } from '../store/extras'
import type { PlanSession } from '../store/plan'

const READY_S = 5 // Countdown vor jeder Übung

/**
 * Ein Schritt im geführten Ablauf. Alles läuft auf Zeit:
 * ready = 5-s-Countdown vor der Übung, reps = Wiederholungen im Takt der Figur, hold = Halten, rest = Pause.
 */
interface RunStep {
  item: ExtraItem
  kind: 'ready' | 'reps' | 'hold' | 'rest'
  ms: number
  repMs?: number
  side?: 'links' | 'rechts'
  round?: string
}

function buildSteps(kind: ExtraKind, after: Extras): RunStep[] {
  const out: RunStep[] = []
  const exercise = (item: ExtraItem, round?: string) => {
    const sides = item.sides ? (['links', 'rechts'] as const) : [undefined]
    for (const side of sides) {
      out.push({ item, kind: 'ready', ms: READY_S * 1000, side, round })
      if (item.reps) {
        const repMs = EXERCISES[item.id].cycleMs
        out.push({ item, kind: 'reps', ms: item.reps * repMs, repMs, side, round })
      } else out.push({ item, kind: 'hold', ms: (item.hold_s ?? 30) * 1000, side, round })
    }
  }
  if (kind === 'strength' && after.strength) {
    const b = after.strength
    for (let r = 0; r < b.rounds; r++) {
      b.items.forEach((item, i) => {
        const round = `Runde ${r + 1}/${b.rounds}`
        // Pause, danach noch der Countdown: zusammen die geplante Pausenzeit
        if (r > 0 || i > 0) out.push({ item, kind: 'rest', ms: Math.max(5, b.rest_s - READY_S) * 1000, round })
        exercise(item, round)
      })
    }
  }
  if (kind === 'stretch' && after.stretch) {
    after.stretch.items.forEach((item, i) => {
      if (i > 0) out.push({ item, kind: 'rest', ms: 5000 })
      exercise(item)
    })
  }
  return out
}

const sideText = (side?: 'links' | 'rechts') => (side ? `${side === 'links' ? 'linke' : 'rechte'} Seite` : '')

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
  const [elapsed, setElapsed] = useState(0) // ms im aktuellen Schritt
  const [paused, setPaused] = useState(false)
  const [lastSec, setLastSec] = useState<number | null>(null) // zuletzt angezeigte Sekunde bzw. Wiederholung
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
    setElapsed(0)
    setLastSec(null)
    setPaused(false)
    if (i >= steps.length) {
      markExtraDone(psId, kind)
      finishFanfare()
    } else if (steps[i].kind === 'reps' || steps[i].kind === 'hold') countdownBeep(0) // Start: langer hoher Ton
  }

  // Takt: alle 100 ms weiterzählen, in der Pause steht die Zeit
  useEffect(() => {
    if (!step || paused) return
    let last = performance.now()
    const id = window.setInterval(() => {
      const now = performance.now()
      const dt = now - last
      last = now
      setElapsed((e) => e + dt)
    }, 100)
    return () => clearInterval(id)
  }, [step, paused])

  // Töne und Weiterschalten
  useEffect(() => {
    if (!step) return
    if (elapsed >= step.ms) return go(index + 1)
    if (step.kind === 'reps' && step.repMs) {
      const rep = Math.floor(elapsed / step.repMs)
      if (rep !== lastSec) {
        if (rep > 0) beep(880, 0.08, 0.2) // jede neue Wiederholung
        setLastSec(rep)
      }
      return
    }
    const sec = Math.ceil((step.ms - elapsed) / 1000)
    if (sec !== lastSec) {
      if ((step.kind === 'ready' || step.kind === 'hold') && sec <= 3 && sec > 0) countdownBeep(sec)
      setLastSec(sec)
    }
  }, [elapsed]) // eslint-disable-line react-hooks/exhaustive-deps

  const title = EXTRA_LABEL[kind]
  if (error) return <Shell title={title}><p className="text-center text-slate-300">{error}</p></Shell>
  if (!ps) return <Shell title={title}><Loader2 className="mx-auto h-7 w-7 animate-spin text-slate-500" /></Shell>
  if (!steps.length) return <Shell title={title}><p className="text-center text-slate-300">Für diese Einheit ist kein Block geplant.</p></Shell>

  if (index < 0) {
    const items = kind === 'strength' ? after!.strength!.items : after!.stretch!.items
    return (
      <Shell title={title}>
        <p className="text-center text-slate-400">
          {kind === 'strength'
            ? `${after!.strength!.rounds} Runden, dazwischen ${after!.strength!.rest_s} s Pause · ca. ${after!.strength!.minutes} min`
            : `Jede Dehnung ruhig halten, nicht wippen · ca. ${after!.stretch!.minutes} min`}
        </p>
        <p className="mt-1 text-center text-sm text-slate-500">
          Vor jeder Übung zählt die App 5 Sekunden herunter. Die Wiederholungen zählt sie im Takt der Figur.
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
  const waiting = step.kind === 'ready' || step.kind === 'rest'
  const secLeft = Math.max(0, Math.ceil((step.ms - elapsed) / 1000))
  const repsLeft = step.repMs ? Math.max(0, (step.item.reps ?? 0) - Math.floor(elapsed / step.repMs)) : 0
  const nextEx = steps.slice(index + 1).find((s) => s.kind === 'reps' || s.kind === 'hold')
  const kicker =
    step.kind === 'rest'
      ? 'Pause'
      : step.kind === 'ready'
        ? 'Gleich geht’s los'
        : [step.round ?? (kind === 'stretch' ? 'Dehnen' : ''), sideText(step.side)].filter(Boolean).join(' · ')
  // In Pause und Countdown zeigt die Figur die Startposition der nächsten Übung
  const shown = step.kind === 'rest' ? steps[index + 1] ?? step : step
  const shownEx = EXERCISES[shown.item.id]

  return (
    <Shell title={title} progress={index / steps.length}>
      <div className="grid items-center gap-6 md:grid-cols-2">
        <div className={clsx('rounded-3xl border border-line bg-panel/80 p-3', waiting && 'opacity-70')}>
          <ExerciseFigure
            key={index}
            id={shown.item.id}
            at={waiting ? 0 : undefined}
            clockMs={step.kind === 'reps' ? elapsed : undefined}
            className="w-full"
          />
        </div>
        <div className="text-center md:text-left">
          <div className="text-sm font-semibold uppercase tracking-wider text-slate-400">{kicker}</div>
          <h2 className="mt-1 text-3xl font-bold text-white md:text-4xl">
            {step.kind === 'rest' ? `Als Nächstes: ${shownEx.name}` : ex.name}
          </h2>
          {step.kind === 'ready' && (
            <div className="mt-1 text-slate-400">
              {dose(step.item, true)}
              {step.side ? ` · ${sideText(step.side)}` : ''}
            </div>
          )}
          <motion.div
            key={`${index}-${step.kind === 'reps' ? repsLeft : secLeft}`}
            initial={{ scale: step.kind === 'ready' ? 1.3 : 1.08, opacity: 0.4 }}
            animate={{ scale: 1, opacity: 1 }}
            className={clsx('mt-4 font-bold tabular-nums', step.kind === 'ready' ? 'text-8xl text-row' : 'text-7xl text-white')}
          >
            {step.kind === 'reps' ? `${repsLeft} ×` : `${secLeft}${step.kind === 'ready' ? '' : ' s'}`}
          </motion.div>
          {step.kind === 'reps' && step.repMs && (
            <div className="mt-2 h-1.5 w-full max-w-xs overflow-hidden rounded-full bg-white/10 md:mx-0 mx-auto">
              <div className="h-full rounded-full bg-good" style={{ width: `${((elapsed % step.repMs) / step.repMs) * 100}%` }} />
            </div>
          )}
          <ul className="mt-4 space-y-1 text-left text-slate-300">
            {shownEx.cues.map((c) => (
              <li key={c}>· {c}</li>
            ))}
          </ul>
          {!waiting && nextEx && (
            <div className="mt-3 text-sm text-slate-500">
              Danach: {nextEx.item.id === step.item.id && nextEx.side ? sideText(nextEx.side) : EXERCISES[nextEx.item.id].name}
            </div>
          )}
          <div className="mt-6 flex flex-wrap justify-center gap-3 md:justify-start">
            <button
              onClick={() => setPaused(!paused)}
              className="inline-flex items-center gap-2 rounded-2xl border border-line bg-panel-2 px-6 py-4 text-lg font-semibold text-white"
            >
              {paused ? <Play className="h-5 w-5" /> : <Pause className="h-5 w-5" />} {paused ? 'Weiter' : 'Pause'}
            </button>
            <button
              onClick={() => go(index + 1)}
              className="inline-flex items-center gap-2 rounded-2xl border border-line px-5 py-4 text-slate-300"
            >
              <SkipForward className="h-5 w-5" /> {waiting ? 'Sofort starten' : step.kind === 'reps' ? 'Fertig' : 'Überspringen'}
            </button>
          </div>
        </div>
      </div>
    </Shell>
  )
}

function dose(it: ExtraItem, single = false): string {
  const each = it.sides && !single ? ' je Seite' : ''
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
