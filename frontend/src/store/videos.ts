import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { api } from '../auth/api'
import type { DeviceKind } from '../live/types'

/** Trainingsvideo aus dem freigegebenen NAS-Ordner (Laufen oder Rudern). */
export interface Video {
  id: string
  name: string
  path: string
  kind: DeviceKind // aus dem Lauf- oder dem Ruder-Ordner
  size: number
  base_speed_kmh: number
  duration_s: number | null
  position_s: number
}

interface VideoStore {
  videos: Video[]
  configured: boolean
  error: string | null
  errors: Partial<Record<DeviceKind, string>> // Ordner eines Geräts nicht lesbar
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
  errors: {},
  mediaToken: null,
  loaded: false,
  loading: false,
  load: async () => {
    if (get().loading) return
    set({ loading: true })
    try {
      const r = await api<{ configured: boolean; videos: Video[]; error: string | null; errors: VideoStore['errors']; media_token: string | null }>(
        '/api/videos',
      )
      // NAS kurz weg: die bekannte Liste behalten, damit ein laufendes Video nicht verschwindet
      if (r.error) set({ configured: r.configured, error: r.error, errors: r.errors, loaded: true })
      else set({ videos: r.videos, configured: r.configured, error: null, errors: r.errors, mediaToken: r.media_token, loaded: true })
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
