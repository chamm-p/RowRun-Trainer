import clsx from 'clsx'
import { Maximize2, Minimize2, Volume2, VolumeX } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'

interface Props {
  src: string
  /** Startposition in Sekunden (dort ging es zuletzt weiter) */
  start: number
  /** läuft das Training gerade und bewegt man sich? */
  playing: boolean
  /** gewünschte Abspielgeschwindigkeit (1 = Originaltempo) */
  rate: number
  /** meldet regelmäßig die Position, um beim nächsten Mal weiterzumachen */
  onProgress?: (position: number, duration: number) => void
  /** Vollbild: Video füllt den ganzen Bildschirm, darüber die Einblendung */
  expanded: boolean
  onToggleExpand: () => void
  /** Einblendung im Vollbild (Werte, Steuerung) */
  overlay?: ReactNode
  /** eingebettet: die ganze Höhe des Elternelements füllen statt 16:9 */
  fill?: boolean
}

const MIN_RATE = 0.5
const MAX_RATE = 2

/**
 * Laufvideo als Kulisse. Ein einziges <video>-Element, das zwischen eingebettet und Vollbild
 * wechselt – so läuft es beim Umschalten ohne Neuladen weiter. Am Ende beginnt es von vorn.
 */
export function VideoPlayer({ src, start, playing, rate, onProgress, expanded, onToggleExpand, overlay, fill = false }: Props) {
  const wrap = useRef<HTMLDivElement>(null)
  const video = useRef<HTMLVideoElement>(null)
  const [muted, setMuted] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [ready, setReady] = useState(false)
  const progress = useRef(onProgress)
  progress.current = onProgress

  const report = () => {
    const v = video.current
    if (v && v.duration && Number.isFinite(v.duration)) progress.current?.(v.currentTime, v.duration)
  }

  // Startposition setzen, sobald die Länge bekannt ist
  const onLoaded = () => {
    const v = video.current
    if (!v) return
    if (start > 0 && start < v.duration - 5) v.currentTime = start
    setReady(true)
  }

  // Abspielen/Pausieren mit dem Training
  useEffect(() => {
    const v = video.current
    if (!v || !ready) return
    if (playing) v.play().catch(() => {})
    else v.pause()
  }, [playing, ready])

  // Geschwindigkeit stufenlos dem Lauftempo anpassen
  useEffect(() => {
    const v = video.current
    if (!v) return
    const r = Math.min(MAX_RATE, Math.max(MIN_RATE, rate || 1))
    if (Math.abs(v.playbackRate - r) > 0.02) v.playbackRate = r
  }, [rate, ready])

  // Position alle 20 s und beim Verlassen merken
  useEffect(() => {
    const t = setInterval(() => playing && report(), 20_000)
    return () => clearInterval(t)
  }, [playing])
  useEffect(() => () => report(), [])

  // Echtes Vollbild, wo der Browser es kann (iPad, Desktop). Sonst reicht die Darstellung über alles.
  useEffect(() => {
    const el = wrap.current as (HTMLDivElement & { webkitRequestFullscreen?: () => void }) | null
    if (!el) return
    const doc = document as Document & { webkitFullscreenElement?: Element; webkitExitFullscreen?: () => void }
    if (expanded) {
      if (el.requestFullscreen) el.requestFullscreen().catch(() => {})
      else el.webkitRequestFullscreen?.()
    } else if (document.fullscreenElement || doc.webkitFullscreenElement) {
      if (document.exitFullscreen) document.exitFullscreen().catch(() => {})
      else doc.webkitExitFullscreen?.()
    }
  }, [expanded])
  // Verlässt man das Vollbild mit der Geste/Esc, auch die Ansicht zurückstellen
  useEffect(() => {
    const onChange = () => {
      if (!document.fullscreenElement && expanded) onToggleExpand()
    }
    document.addEventListener('fullscreenchange', onChange)
    return () => document.removeEventListener('fullscreenchange', onChange)
  }, [expanded, onToggleExpand])

  const toggleMute = () => {
    const v = video.current
    if (!v) return
    v.muted = !muted
    setMuted(!muted)
  }

  return (
    <div
      ref={wrap}
      className={clsx(
        'overflow-hidden bg-black',
        expanded ? 'fixed inset-0 z-50' : clsx('relative rounded-2xl border border-line', fill && 'h-full'),
      )}
    >
      <video
        ref={video}
        src={src}
        muted={muted}
        loop
        playsInline
        preload="auto"
        onLoadedMetadata={onLoaded}
        onError={() => setError('Das Video lässt sich nicht abspielen. Entweder ist die NAS nicht erreichbar, oder dieses Gerät kann das Format nicht (am sichersten: MP4 mit H.264).')}
        className={clsx('block w-full bg-black object-cover', expanded || fill ? 'h-full' : 'aspect-video')}
      />

      {error && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/80 p-6 text-center text-sm text-slate-300">
          {error}
        </div>
      )}

      {!playing && ready && !error && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/30 text-lg font-semibold text-white">
          Pausiert
        </div>
      )}

      {expanded && overlay}

      <div className={clsx('absolute right-3 flex gap-2', expanded ? 'top-[max(0.75rem,env(safe-area-inset-top))]' : 'top-3')}>
        {Math.abs((video.current?.playbackRate ?? 1) - 1) > 0.04 && (
          <span className="rounded-full bg-black/60 px-2.5 py-1.5 text-xs font-semibold tabular-nums text-white backdrop-blur">
            {(video.current?.playbackRate ?? 1).toFixed(2).replace('.', ',')}×
          </span>
        )}
        <button
          onClick={toggleMute}
          className="rounded-full bg-black/60 p-2 text-white backdrop-blur hover:bg-black/80"
          aria-label={muted ? 'Ton an' : 'Ton aus'}
        >
          {muted ? <VolumeX className="h-5 w-5" /> : <Volume2 className="h-5 w-5" />}
        </button>
        <button
          onClick={onToggleExpand}
          className="rounded-full bg-black/60 p-2 text-white backdrop-blur hover:bg-black/80"
          aria-label={expanded ? 'Vollbild verlassen' : 'Vollbild'}
        >
          {expanded ? <Minimize2 className="h-5 w-5" /> : <Maximize2 className="h-5 w-5" />}
        </button>
      </div>
    </div>
  )
}
