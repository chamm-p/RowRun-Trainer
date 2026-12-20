import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { api } from '../auth/api'
import type { DeviceKind } from '../live/types'

/** Trainingsvideo aus dem freigegebenen NAS-Ordner (Laufen oder Rudern). */
export interface Video {
  id: string
  name: string
  path: string
  size: number
  base_speed_kmh: number
  duration_s: number | null
  position_s: number
}

interface VideoStore {
  videos: Video[]
  configured: boolean
  error: string | null
  mediaToken: string | null
  loaded: boolean
  loading: boolean
  load: () => Promise<void>
  update: (id: string, patch: Partial<Pick<Video, 'base_speed_kmh' | 'position_s' | 'duration_s'>>) => Promise<void>
}

export const useVideos = create<VideoStore>((set, get) => ({
  videos: [],
  configured: false,
  error: null,
  mediaToken: null,
  loaded: false,
  loading: false,
  load: async () => {
    if (get().loading) return
    set({ loading: true })
    try {
      const r = await api<{ configured: boolean; videos: Video[]; error: string | null; media_token: string | null }>(
        '/api/videos',
      )
      set({ videos: r.videos, configured: r.configured, error: r.error, mediaToken: r.media_token, loaded: true })
    } catch (e) {
      set({ error: (e as Error).message, loaded: true })
    } finally {
      set({ loading: false })
    }
  },
  update: async (id, patch) => {
    set({ videos: get().videos.map((v) => (v.id === id ? { ...v, ...patch } : v)) })
    await api(`/api/videos/${id}`, { method: 'PATCH', body: patch })
  },
}))

export function streamUrl(id: string, token: string | null): string {
  return `/api/videos/${id}/stream?t=${encodeURIComponent(token ?? '')}`
}

/** Ruder- oder Laufvideo? Ruder-Videos liegen in einem Ordner/mit Namen „Rudern“ bzw. „Row“. */
export function videoKind(v: Pick<Video, 'path'>): DeviceKind {
  return /rud|row/i.test(v.path) ? 'pm5' : 'myrun'
}

/** Gewähltes Video je Gerät (null = ohne Video). Bleibt auf dem Gerät gespeichert. */
export const useVideoChoice = create<{
  ids: Partial<Record<DeviceKind, string | null>>
  choose: (kind: DeviceKind, id: string | null) => void
}>()(
  persist(
    (set) => ({ ids: {}, choose: (kind, id) => set((s) => ({ ids: { ...s.ids, [kind]: id } })) }),
    { name: 'rowrun-video-choice-v3' },
  ),
)
