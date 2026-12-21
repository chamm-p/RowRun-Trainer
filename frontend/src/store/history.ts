import { create } from 'zustand'
import { api } from '../auth/api'
import type { SessionSummary } from '../live/types'

interface HistoryStore {
  sessions: SessionSummary[]
  loaded: boolean
  load: () => Promise<void>
  add: (s: SessionSummary) => void
  replace: (s: SessionSummary) => void
  remove: (id: string) => void
}

// Einheiten liegen pro Nutzer auf dem Server; hier nur zwischengespeichert.
export const useHistory = create<HistoryStore>((set) => ({
  sessions: [],
  loaded: false,
  load: async () => {
    const sessions = await api<SessionSummary[]>('/api/sessions')
    set({ sessions, loaded: true })
  },
  add: (s) => set((st) => ({ sessions: [s, ...st.sessions] })),
  remove: (id) => set((st) => ({ sessions: st.sessions.filter((x) => x.id !== id) })),
  replace: (s) => set((st) => ({ sessions: st.sessions.map((x) => (x.id === s.id ? s : x)) })),
}))
