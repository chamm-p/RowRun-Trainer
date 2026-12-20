import { create } from 'zustand'
import { api } from '../auth/api'

/** Vom Admin freigegebene Funktionen (Einstellungen → Training). */
interface Features {
  treadmillControl: boolean
  loaded: boolean
  load: () => Promise<void>
  setTreadmillControl: (on: boolean) => Promise<void>
}

export const useFeatures = create<Features>((set) => ({
  treadmillControl: true,
  loaded: false,
  load: async () => {
    try {
      const r = await api<{ treadmill_control: boolean }>('/api/settings/features')
      set({ treadmillControl: r.treadmill_control, loaded: true })
    } catch {
      set({ loaded: true })
    }
  },
  setTreadmillControl: async (on) => {
    const r = await api<{ treadmill_control: boolean }>('/api/settings/features', {
      method: 'PUT',
      body: { treadmill_control: on },
    })
    set({ treadmillControl: r.treadmill_control })
  },
}))
