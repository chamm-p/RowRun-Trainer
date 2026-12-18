import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { mockHistory } from '../data/mockHistory'
import type { SessionSummary } from '../live/types'

interface HistoryStore {
  sessions: SessionSummary[]
  add: (s: SessionSummary) => void
  resetDemo: () => void
}

// Vorläufig im Browser gespeichert (localStorage). Später kommen die Sessions vom Backend.
export const useHistory = create<HistoryStore>()(
  persist(
    (set) => ({
      sessions: mockHistory(),
      add: (s) => set((st) => ({ sessions: [s, ...st.sessions] })),
      resetDemo: () => set({ sessions: mockHistory() }),
    }),
    { name: 'rowrun-history', version: 1 },
  ),
)
