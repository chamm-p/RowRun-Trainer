import clsx from 'clsx'
import { stepSpeedMps, workoutDuration, type Workout } from '../data/workouts'
import { THEME } from '../lib/theme'

/** Profil eines Trainings: Breite = Dauer, Höhe = Intensität. Optional mit Fortschrittsmarke. */
export function StepBar({ workout, progress, className }: { workout: Workout; progress?: number; className?: string }) {
  const total = workoutDuration(workout)
  const speeds = workout.steps.map((s) => stepSpeedMps(workout.kind, s))
  const lo = Math.min(...speeds)
  const hi = Math.max(...speeds)
  const theme = THEME[workout.kind]

  return (
    <div className={clsx('relative flex h-10 items-end gap-[2px]', className)}>
      {workout.steps.map((s, i) => {
        const rel = hi === lo ? 0.6 : 0.3 + ((speeds[i] - lo) / (hi - lo)) * 0.7
        return (
          <div
            key={i}
            title={s.label}
            className={clsx('rounded-sm', theme.bg)}
            style={{ width: `${(s.duration_s / total) * 100}%`, height: `${rel * 100}%`, opacity: 0.35 + rel * 0.55 }}
          />
        )
      })}
      {progress != null && (
        <div
          className="pointer-events-none absolute inset-y-[-4px] w-0.5 rounded bg-white shadow-[0_0_8px_white]"
          style={{ left: `${Math.min(1, Math.max(0, progress)) * 100}%` }}
        />
      )}
    </div>
  )
}
