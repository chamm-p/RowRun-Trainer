import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { FREE_DEFAULTS, type FreeGoal } from '../data/workouts'
import type { DeviceKind } from '../live/types'

/** Anzeige-Einstellungen im Training (bleiben auf dem Gerät gespeichert). */
interface Prefs {
  showVideo: boolean
  toggleVideo: () => void
  /** zuletzt gewähltes Ziel im freien Training */
  freeGoals: Record<DeviceKind, FreeGoal>
  setFreeGoal: (kind: DeviceKind, goal: FreeGoal) => void
}

export const usePrefs = create<Prefs>()(
  persist(
    (set) => ({
      showVideo: true,
      toggleVideo: () => set((s) => ({ showVideo: !s.showVideo })),
      freeGoals: FREE_DEFAULTS,
      setFreeGoal: (kind, goal) => set((s) => ({ freeGoals: { ...s.freeGoals, [kind]: goal } })),
    }),
    { name: 'rowrun-prefs-v2' },
  ),
)
