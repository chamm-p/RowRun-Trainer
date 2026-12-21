import { create } from 'zustand'
import { api } from '../auth/api'

export interface Profile {
  birth_year: number | null
  resting_hr: number | null
  max_hr: number | null
  max_hr_effective: number
  resting_hr_effective: number
  weight_kg: number | null
  sex: 'm' | 'w' | null
  max_speed_kmh: number
  hr_sensor: { mode: 'off' | 'any' | 'paired'; name: string | null; address: string | null }
  complete: boolean
  capacity_row: number | null
  capacity_run: number | null
  level_row: number | null
  level_run: number | null
  /** Ohne Test aus dem anderen Gerät geschätzt, sonst null */
  estimated_row: number | null
  estimated_run: number | null
  estimated_level_row: number | null
  estimated_level_run: number | null
}

interface ProfileStore {
  profile: Profile | null
  load: () => Promise<void>
  save: (p: Pick<Profile, 'birth_year' | 'resting_hr' | 'max_hr' | 'weight_kg' | 'sex' | 'max_speed_kmh'>) => Promise<void>
}

export const useProfile = create<ProfileStore>((set) => ({
  profile: null,
  load: async () => set({ profile: await api<Profile>('/api/profile') }),
  save: async (p) => set({ profile: await api<Profile>('/api/profile', { method: 'PUT', body: p }) }),
}))

export const fmtLevel = (l: number | null | undefined) => (l == null ? '–' : l.toFixed(1).replace('.', ','))
