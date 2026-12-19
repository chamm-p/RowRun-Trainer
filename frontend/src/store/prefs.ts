import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { ControlMode } from '../live/treadmill'

/** Anzeige-Einstellungen im Training (bleiben auf dem Gerät gespeichert). */
interface Prefs {
  showRace: boolean
  showVideo: boolean
  /** Laufbandsteuerung für das nächste Training (Vorgabe: aus) */
  control: ControlMode
  toggleRace: () => void
  toggleVideo: () => void
  setControl: (m: ControlMode) => void
}

export const usePrefs = create<Prefs>()(
  persist(
    (set) => ({
      showRace: true,
      showVideo: true,
      control: 'off',
      toggleRace: () => set((s) => ({ showRace: !s.showRace })),
      toggleVideo: () => set((s) => ({ showVideo: !s.showVideo })),
      setControl: (control) => set({ control }),
    }),
    { name: 'rowrun-prefs' },
  ),
)
