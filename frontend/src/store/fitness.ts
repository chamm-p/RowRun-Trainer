import { create } from 'zustand'
import { api } from '../auth/api'

export interface FitnessPart {
  key: string
  label: string
  points: number
  max: number
  text: string
}

export interface FitnessScore {
  score: number
  change_7d: number
  load_42d: number
  load_7d: number
  parts: FitnessPart[]
  hints: string[]
  history: { date: string; score: number }[]
}

export const useFitness = create<{ data: FitnessScore | null; load: () => Promise<void> }>((set) => ({
  data: null,
  load: async () => {
    set({ data: await api<FitnessScore>('/api/fitness-score') })
  },
}))
