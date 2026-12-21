import { ExerciseFigure } from '../components/ExerciseFigure'
import { Card, Chip } from '../components/ui'
import { EXERCISES, GROUP_LABEL, type ExerciseGroup, type ExerciseId } from '../data/exercises'

/** Übungen ohne Gerät mit bewegter Figur. */
export default function Exercises() {
  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-3xl font-bold tracking-tight text-white md:text-4xl">Übungen</h1>
        <p className="mt-1 text-slate-400">Orange zeigt, wo du die Übung spürst.</p>
      </header>
      <ExerciseCatalog />
    </div>
  )
}

/** Alle Übungen nach Gruppen (Seite „Übungen“ und Fenster im Plan-Assistenten). */
export function ExerciseCatalog() {
  return (
    <div className="space-y-6">
      {(Object.keys(GROUP_LABEL) as ExerciseGroup[]).map((group) => (
        <section key={group}>
          <h2 className="mb-3 text-sm font-semibold uppercase tracking-wider text-slate-400">{GROUP_LABEL[group]}</h2>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {(Object.keys(EXERCISES) as ExerciseId[])
              .filter((id) => EXERCISES[id].group === group)
              .map((id) => {
                const ex = EXERCISES[id]
                return (
                  <Card key={id}>
                    <ExerciseFigure id={id} className="w-full rounded-xl bg-ink/40" />
                    <div className="mt-3 flex items-center justify-between gap-2">
                      <h3 className="text-lg font-semibold text-white">{ex.name}</h3>
                      <Chip className="bg-white/10 text-slate-200">{ex.dose}</Chip>
                    </div>
                    <div className="text-sm text-slate-400">{ex.muscles}</div>
                    <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-slate-300">
                      {ex.cues.map((c) => (
                        <li key={c}>{c}</li>
                      ))}
                    </ul>
                  </Card>
                )
              })}
          </div>
        </section>
      ))}
    </div>
  )
}
