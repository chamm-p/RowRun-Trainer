import clsx from 'clsx'
import { Check, Loader2, RefreshCw, Tv } from 'lucide-react'
import { useEffect } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../auth/store'
import { fmtTime } from '../lib/format'
import { streamUrl, useVideoChoice, useVideos, type Video } from '../store/videos'

const SPEEDS = Array.from({ length: 37 }, (_, i) => 4 + i * 0.5)

/** Laufvideo aus dem NAS-Ordner wählen: Standbild und Name je Video. */
export function VideoPicker() {
  const { videos, configured, error, mediaToken, loaded, loading, load, update } = useVideos()
  const videoId = useVideoChoice((s) => s.videoId)
  const choose = useVideoChoice((s) => s.choose)
  const isAdmin = useAuth((s) => s.user?.role === 'admin')

  useEffect(() => {
    load()
  }, [load])

  const selected = videos.find((v) => v.id === videoId) ?? null

  return (
    <div className="mt-4 rounded-2xl border border-line bg-panel/80 p-4">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 font-semibold text-white">
          <Tv className="h-4 w-4 text-slate-400" /> Video zum Laufen
        </div>
        {configured && (
          <button
            onClick={() => load()}
            className="inline-flex items-center gap-1 rounded-lg bg-white/5 px-2.5 py-1.5 text-sm text-slate-300 hover:bg-white/10"
          >
            <RefreshCw className={clsx('h-3.5 w-3.5', loading && 'animate-spin')} /> Neu laden
          </button>
        )}
      </div>

      {!loaded ? (
        <div className="flex justify-center py-6">
          <Loader2 className="h-5 w-5 animate-spin text-slate-500" />
        </div>
      ) : !configured ? (
        <p className="mt-2 text-sm text-slate-400">
          Noch kein Video-Ordner eingerichtet.{' '}
          {isAdmin ? (
            <Link to="/settings" className="text-run underline">
              In den Einstellungen die NAS-Freigabe eintragen.
            </Link>
          ) : (
            'Das kann ein Admin in den Einstellungen tun.'
          )}
        </p>
      ) : error ? (
        <p className="mt-2 rounded-xl border border-rose-400/30 bg-rose-500/10 p-3 text-sm text-rose-200">{error}</p>
      ) : (
        <>
          <div className="mt-3 flex gap-3 overflow-x-auto pb-1">
            <button
              onClick={() => choose(null)}
              className={clsx(
                'flex aspect-video w-40 shrink-0 items-center justify-center self-start rounded-xl border text-sm',
                !selected ? 'border-white/60 bg-white/10 text-white' : 'border-line text-slate-400',
              )}
            >
              Ohne Video
            </button>
            {videos.map((v) => (
              <VideoTile
                key={v.id}
                v={v}
                src={streamUrl(v.id, mediaToken)}
                active={selected?.id === v.id}
                onPick={() => choose(v.id)}
                onSpeed={(s) => update(v.id, { base_speed_kmh: s }).catch(() => {})}
              />
            ))}
          </div>
          {videos.length === 0 && <p className="mt-2 text-sm text-slate-500">Im Ordner liegen noch keine Videos (mp4, m4v, mov).</p>}
        </>
      )}
    </div>
  )
}

function VideoTile({
  v,
  src,
  active,
  onPick,
  onSpeed,
}: {
  v: Video
  src: string
  active: boolean
  onPick: () => void
  onSpeed: (s: number) => void
}) {
  // Standbild: Video nur anladen und an eine Stelle springen (#t=), kein Abspielen.
  const still = Math.max(3, Math.min(60, (v.duration_s ?? 120) * 0.1))
  return (
    <div className="w-52 shrink-0">
      <button
        onClick={onPick}
        className={clsx('relative block w-full overflow-hidden rounded-xl border-2 bg-black', active ? 'border-run' : 'border-transparent')}
      >
        <video src={`${src}#t=${still}`} preload="metadata" muted playsInline className="pointer-events-none aspect-video w-full object-cover" />
        {active && (
          <span className="absolute left-1.5 top-1.5 rounded-full bg-run p-1 text-ink">
            <Check className="h-3 w-3" />
          </span>
        )}
        {v.position_s > 30 && v.duration_s ? (
          <span className="absolute inset-x-0 bottom-0 h-1 bg-black/50">
            <span className="block h-full bg-run" style={{ width: `${Math.min(100, (v.position_s / v.duration_s) * 100)}%` }} />
          </span>
        ) : null}
      </button>
      <button type="button" onClick={onPick} className="mt-1.5 line-clamp-2 text-left text-sm text-slate-200" title={v.path}>
        {v.name}
      </button>
      <div className="mt-1 flex items-center justify-between gap-2 text-xs text-slate-500">
        <select
          value={SPEEDS.includes(v.base_speed_kmh) ? v.base_speed_kmh : Math.round(v.base_speed_kmh * 2) / 2}
          onChange={(e) => onSpeed(Number(e.target.value))}
          className="rounded-md border border-line bg-ink/60 px-1.5 py-0.5 text-slate-300"
          aria-label="Tempo im Video"
          title="Tempo, mit dem das Video aufgenommen wurde"
        >
          {SPEEDS.map((s) => (
            <option key={s} value={s}>
              {s.toString().replace('.', ',')} km/h
            </option>
          ))}
        </select>
        {v.position_s > 30 && <span className="tabular-nums">weiter ab {fmtTime(v.position_s)}</span>}
      </div>
    </div>
  )
}
