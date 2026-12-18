import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { api } from '../auth/api'
import type { DeviceKind } from '../live/types'

export interface Video {
  id: string
  youtube_id: string
  title: string
  kind: DeviceKind
  base_speed_kmh: number
  position_s: number
  duration_s: number | null
}

interface VideoStore {
  videos: Video[]
  loaded: boolean
  load: () => Promise<void>
  add: (v: { url: string; title?: string; kind: DeviceKind; base_speed_kmh: number }) => Promise<Video>
  update: (id: string, patch: Partial<Pick<Video, 'title' | 'base_speed_kmh' | 'position_s' | 'duration_s'>>) => Promise<void>
  remove: (id: string) => Promise<void>
}

export const useVideos = create<VideoStore>((set, get) => ({
  videos: [],
  loaded: false,
  load: async () => set({ videos: await api<Video[]>('/api/videos'), loaded: true }),
  add: async (body) => {
    const v = await api<Video>('/api/videos', { body })
    set({ videos: [v, ...get().videos] })
    return v
  },
  update: async (id, patch) => {
    const v = await api<Video>(`/api/videos/${id}`, { method: 'PATCH', body: patch })
    set({ videos: get().videos.map((x) => (x.id === id ? v : x)) })
  },
  remove: async (id) => {
    await api(`/api/videos/${id}`, { method: 'DELETE' })
    set({ videos: get().videos.filter((x) => x.id !== id) })
  },
}))

/** Welches Video läuft beim nächsten Training auf welchem Gerät (null = ohne Video). Bleibt im Gerät gespeichert. */
export const useVideoChoice = create<{
  choice: Record<DeviceKind, string | null>
  choose: (kind: DeviceKind, id: string | null) => void
}>()(
  persist(
    (set, get) => ({
      choice: { pm5: null, myrun: null },
      choose: (kind, id) => set({ choice: { ...get().choice, [kind]: id } }),
    }),
    { name: 'rowrun-video-choice' },
  ),
)

export const thumbnail = (youtubeId: string) => `https://i.ytimg.com/vi/${youtubeId}/mqdefault.jpg`
