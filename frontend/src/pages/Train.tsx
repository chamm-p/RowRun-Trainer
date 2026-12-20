import { motion } from 'framer-motion'
import { ChevronRight } from 'lucide-react'
import { Link } from 'react-router-dom'
import { StepBar } from '../components/StepBar'
import { Chip, KindBadge, SectionTitle } from '../components/ui'
import { WORKOUTS, workoutById, workoutDuration } from '../data/workouts'
import { fmtMinutes } from '../lib/format'
import { INTENSITY_STYLE, THEME } from '../lib/theme'

export default function Train() {
  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-3xl font-bold tracking-tight text-white md:text-4xl">Training</h1>
      </header>

      <div className="grid gap-8 lg:grid-cols-2">
        {(['pm5', 'myrun'] as const).map((kind) => (
          <section key={kind}>
            <SectionTitle>
              <span className="inline-flex items-center gap-2">
                {THEME[kind].label} · {THEME[kind].device}
              </span>
            </SectionTitle>
            <div className="space-y-3">
              {WORKOUTS.filter((x) => x.kind === kind).map((x) => workoutById(x.id)!).map((w, i) => (
                <motion.div
                  key={w.id}
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: i * 0.05 }}
                >
                  <Link
                    to={`/live/${THEME[kind].path}?workout=${w.id}`}
                    className="group block rounded-2xl border border-line bg-panel/80 p-4 transition hover:border-slate-600 hover:bg-panel-2"
                  >
                    <div className="flex items-start gap-3">
                      <KindBadge kind={kind} />
                      <div className="min-w-0 flex-1">
                        <div className="font-semibold text-white">{w.title}</div>
                        <div className="text-sm text-slate-400">{w.freeSetup ? 'Distanz oder Dauer und Zielpace wählen' : w.subtitle}</div>
                      </div>
                      <ChevronRight className="mt-2 h-5 w-5 text-slate-600 transition group-hover:translate-x-0.5 group-hover:text-slate-300" />
                    </div>
                    {!w.freeSetup && <StepBar workout={w} className="mt-3 h-7" />}
                    <div className="mt-3 flex gap-2">
                      {!w.freeSetup && <Chip className="bg-white/5 text-slate-300">{fmtMinutes(workoutDuration(w))}</Chip>}
                      <Chip className={INTENSITY_STYLE[w.intensity]}>{w.intensity}</Chip>
                    </div>
                  </Link>
                </motion.div>
              ))}
            </div>
          </section>
        ))}
      </div>
    </div>
  )
}
