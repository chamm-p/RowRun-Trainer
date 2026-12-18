import clsx from 'clsx'
import { Volume2, VolumeX } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

// Minimaler Ausschnitt der YouTube-IFrame-API, den wir brauchen.
interface YTPlayer {
  playVideo(): void
  pauseVideo(): void
  mute(): void
  unMute(): void
  setPlaybackRate(rate: number): void
  getAvailablePlaybackRates(): number[]
  getCurrentTime(): number
  getDuration(): number
  getPlayerState(): number
  getVideoData?(): { title?: string }
  destroy(): void
}
interface YTNamespace {
  Player: new (
    el: HTMLElement,
    opts: {
      host?: string
      videoId: string
      playerVars?: Record<string, number | string>
      events?: { onReady?: () => void; onStateChange?: (e: { data: number }) => void; onError?: (e: { data: number }) => void }
    },
  ) => YTPlayer
}
declare global {
  interface Window {
    YT?: YTNamespace
    onYouTubeIframeAPIReady?: () => void
  }
}

let apiPromise: Promise<YTNamespace> | null = null
function loadApi(): Promise<YTNamespace> {
  if (window.YT?.Player) return Promise.resolve(window.YT)
  apiPromise ??= new Promise((resolve) => {
    window.onYouTubeIframeAPIReady = () => resolve(window.YT!)
    const s = document.createElement('script')
    s.src = 'https://www.youtube.com/iframe_api'
    document.head.appendChild(s)
  })
  return apiPromise
}

const ERRORS: Record<number, string> = {
  2: 'Ungültige Video-ID.',
  5: 'Das Video lässt sich hier nicht abspielen.',
  100: 'Video nicht gefunden oder privat.',
  101: 'Der Kanal erlaubt das Einbetten dieses Videos nicht.',
  150: 'Der Kanal erlaubt das Einbetten dieses Videos nicht.',
}

interface Props {
  youtubeId: string
  start: number
  /** läuft das Training gerade? */
  playing: boolean
  /** gewünschte Abspielgeschwindigkeit (1 = Originaltempo) */
  rate: number
  /** meldet regelmäßig die Position, um beim nächsten Mal weiterzumachen */
  onProgress?: (position: number, duration: number) => void
  onTitle?: (title: string) => void
  className?: string
}

/** YouTube-Video als Kulisse: ohne Bedienelemente, läuft nur, solange trainiert wird. */
export function VideoPlayer({ youtubeId, start, playing, rate, onProgress, onTitle, className }: Props) {
  const host = useRef<HTMLDivElement>(null)
  const player = useRef<YTPlayer | null>(null)
  const [ready, setReady] = useState(false)
  const [muted, setMuted] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [appliedRate, setAppliedRate] = useState(1)
  const progress = useRef(onProgress)
  progress.current = onProgress
  const title = useRef(onTitle)
  title.current = onTitle

  // Player anlegen
  useEffect(() => {
    let cancelled = false
    const el = document.createElement('div')
    host.current?.appendChild(el)
    loadApi().then((YT) => {
      if (cancelled) return
      player.current = new YT.Player(el, {
        host: 'https://www.youtube-nocookie.com',
        videoId: youtubeId,
        playerVars: {
          start: Math.floor(start),
          controls: 0,
          disablekb: 1,
          modestbranding: 1,
          rel: 0,
          playsinline: 1,
          iv_load_policy: 3,
          mute: 1, // iPad/iPhone spielen nur stumm automatisch ab – Ton per Knopf
        },
        events: {
          onReady: () => {
            setReady(true)
            const t = player.current?.getVideoData?.()?.title
            if (t) title.current?.(t)
          },
          onError: (e) => setError(ERRORS[e.data] ?? 'Das Video konnte nicht geladen werden.'),
        },
      })
    })
    return () => {
      cancelled = true
      const p = player.current
      if (p) {
        try {
          progress.current?.(p.getCurrentTime(), p.getDuration())
        } catch {
          /* Player schon weg */
        }
        p.destroy()
      }
      player.current = null
      el.remove()
    }
    // start nur beim Anlegen verwenden
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [youtubeId])

  // Abspielen/Pausieren mit dem Training
  useEffect(() => {
    if (!ready || !player.current) return
    if (playing) player.current.playVideo()
    else player.current.pauseVideo()
  }, [playing, ready])

  // Tempo: YouTube kennt nur feste Stufen – die nächstgelegene nehmen
  useEffect(() => {
    if (!ready || !player.current) return
    const rates = player.current.getAvailablePlaybackRates()
    const best = rates.reduce((a, b) => (Math.abs(b - rate) < Math.abs(a - rate) ? b : a), 1)
    // Hysterese: erst wechseln, wenn die neue Stufe klar besser passt – sonst springt es bei Tempo-Schwankungen
    const clearlyBetter = Math.abs(best - rate) + 0.05 < Math.abs(appliedRate - rate)
    if (best !== appliedRate && clearlyBetter) {
      player.current.setPlaybackRate(best)
      setAppliedRate(best)
    }
  }, [rate, ready, appliedRate])

  // Position alle 20 s merken
  useEffect(() => {
    if (!ready) return
    const t = setInterval(() => {
      const p = player.current
      if (p && playing) progress.current?.(p.getCurrentTime(), p.getDuration())
    }, 20_000)
    return () => clearInterval(t)
  }, [ready, playing])

  const toggleMute = () => {
    if (!player.current) return
    if (muted) player.current.unMute()
    else player.current.mute()
    setMuted(!muted)
  }

  return (
    <div className={clsx('relative overflow-hidden rounded-2xl border border-line bg-black', className)}>
      <div className="aspect-video w-full [&_iframe]:pointer-events-none [&_iframe]:h-full [&_iframe]:w-full" ref={host} />
      {error && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/80 p-6 text-center text-sm text-slate-300">
          {error}
        </div>
      )}
      {!error && (
        <div className="absolute right-3 top-3 flex gap-2">
          {appliedRate !== 1 && (
            <span className="rounded-full bg-black/60 px-2.5 py-1 text-xs font-semibold tabular-nums text-white backdrop-blur">
              {appliedRate.toString().replace('.', ',')}×
            </span>
          )}
          <button
            onClick={toggleMute}
            className="rounded-full bg-black/60 p-2 text-white backdrop-blur hover:bg-black/80"
            aria-label={muted ? 'Ton an' : 'Ton aus'}
          >
            {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
          </button>
        </div>
      )}
      {!playing && ready && !error && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/30 text-sm font-semibold text-white">
          Pausiert
        </div>
      )}
    </div>
  )
}
