import clsx from 'clsx'
import { Check, Loader2, Plus, Trash2, Tv, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { DeviceKind } from '../live/types'
import { fmtTime } from '../lib/format'
import { thumbnail, useVideoChoice, useVideos, type Video } from '../store/videos'

/** Video als Kulisse wählen – oder neue YouTube-Links hinzufügen. */
export function VideoPicker({ kind }: { kind: DeviceKind }) {
  const { videos, loaded, load, add, remove, update } = useVideos()
  const choice = useVideoChoice((s) => s.choice[kind])
  const choose = useVideoChoice((s) => s.choose)
  const [adding, setAdding] = useState(false)
  const [url, setUrl] = useState('')
  const [speed, setSpeed] = useState('10')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null)
  const run = kind === 'myrun'

  useEffect(() => {
    if (!loaded) load().catch(() => {})
  }, [loaded, load])

  const mine = videos.filter((v) => v.kind === kind)
  const selected = mine.find((v) => v.id === choice) ?? null

  const submit = async () => {
    setBusy(true)
    setError('')
    try {
      const v = await add({ url, kind, base_speed_kmh: Number(speed.replace(',', '.')) || 10 })
      choose(kind, v.id)
      setUrl('')
      setAdding(false)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mt-4 rounded-2xl border border-line bg-panel/80 p-4">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 font-semibold text-white">
          <Tv className="h-4 w-4 text-slate-400" /> Video {run ? 'zum Laufen' : 'zum Rudern'}
        </div>
        <button
          onClick={() => setAdding(!adding)}
          className="inline-flex items-center gap-1 rounded-lg bg-white/5 px-2.5 py-1.5 text-sm text-slate-200 hover:bg-white/10"
        >
          {adding ? <X className="h-4 w-4" /> : <Plus className="h-4 w-4" />} {adding ? 'Abbrechen' : 'Hinzufügen'}
        </button>
      </div>

      {adding && (
        <div className="mt-3 space-y-3 rounded-xl border border-line bg-ink/40 p-3">
          <label className="block">
            <span className="mb-1.5 block text-xs font-medium text-slate-400">YouTube-Link</span>
            <input
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://www.youtube.com/watch?v=…"
              className="w-full rounded-xl border border-line bg-ink/60 px-3 py-2.5 text-white placeholder-slate-600"
            />
          </label>
          {run && (
            <label className="block">
              <span className="mb-1.5 block text-xs font-medium text-slate-400">Tempo im Video (km/h)</span>
              <input
                value={speed}
                onChange={(e) => setSpeed(e.target.value)}
                inputMode="decimal"
                className="w-28 rounded-xl border border-line bg-ink/60 px-3 py-2 text-white"
              />
              <span className="mt-1 block text-xs text-slate-500">
                Bei diesem Tempo läuft das Video normal schnell. Läufst du schneller oder langsamer, passt es sich an.
              </span>
            </label>
          )}
          {error && <div className="text-sm text-rose-300">{error}</div>}
          <button
            onClick={submit}
            disabled={busy || url.trim().length < 5}
            className="inline-flex items-center gap-2 rounded-xl bg-run px-4 py-2 text-sm font-semibold text-ink disabled:opacity-40"
          >
            {busy && <Loader2 className="h-4 w-4 animate-spin" />} Video speichern
          </button>
        </div>
      )}

      <div className="mt-3 flex gap-3 overflow-x-auto pb-1">
        <button
          onClick={() => choose(kind, null)}
          className={clsx(
            'flex w-36 shrink-0 flex-col items-center justify-center self-start rounded-xl border text-sm',
            !selected ? 'border-white/60 bg-white/10 text-white' : 'border-line text-slate-400',
          )}
          style={{ aspectRatio: '16 / 9' }}
        >
          Ohne Video
        </button>
        {mine.map((v) => (
          <VideoTile
            key={v.id}
            v={v}
            run={run}
            active={selected?.id === v.id}
            onPick={() => choose(kind, v.id)}
            confirming={confirmDelete === v.id}
            onDelete={async () => {
              if (confirmDelete !== v.id) {
                setConfirmDelete(v.id)
                setTimeout(() => setConfirmDelete((c) => (c === v.id ? null : c)), 3000)
                return
              }
              if (choice === v.id) choose(kind, null)
              await remove(v.id)
            }}
            onSpeed={(s) => update(v.id, { base_speed_kmh: s })}
          />
        ))}
      </div>
      {mine.length === 0 && !adding && (
        <p className="mt-2 text-xs text-slate-500">
          Füg einen YouTube-Link hinzu, zum Beispiel eine Laufstrecke aus Läuferperspektive. Das Video läuft nur, solange
          du trainierst.
        </p>
      )}
    </div>
  )
}

function VideoTile({
  v,
  run,
  active,
  onPick,
  onDelete,
  confirming,
  onSpeed,
}: {
  v: Video
  run: boolean
  active: boolean
  onPick: () => void
  onDelete: () => void
  confirming: boolean
  onSpeed: (s: number) => void
}) {
  return (
    <div className="w-44 shrink-0">
      <button
        onClick={onPick}
        className={clsx('relative block w-full overflow-hidden rounded-xl border-2', active ? 'border-run' : 'border-transparent')}
      >
        <img src={thumbnail(v.youtube_id)} alt="" className="aspect-video w-full object-cover" loading="lazy" />
        {active && (
          <span className="absolute left-1.5 top-1.5 rounded-full bg-run p-1 text-ink">
            <Check className="h-3 w-3" />
          </span>
        )}
        {v.position_s > 30 && v.duration_s ? (
          <span className="absolute inset-x-0 bottom-0 h-1 bg-black/50">
            <span className="block h-full bg-rose-500" style={{ width: `${Math.min(100, (v.position_s / v.duration_s) * 100)}%` }} />
          </span>
        ) : null}
      </button>
      <div className="mt-1.5 line-clamp-2 text-xs text-slate-300" title={v.title}>
        {v.title}
      </div>
      <div className="mt-1 flex items-center justify-between gap-2 text-xs text-slate-500">
        {run ? (
          <select
            value={v.base_speed_kmh}
            onChange={(e) => onSpeed(Number(e.target.value))}
            className="rounded-md border border-line bg-ink/60 px-1.5 py-0.5 text-slate-300"
            aria-label="Tempo im Video"
          >
            {Array.from({ length: 27 }, (_, i) => 4 + i * 0.5).map((s) => (
              <option key={s} value={s}>
                {s.toString().replace('.', ',')} km/h
              </option>
            ))}
          </select>
        ) : (
          <span />
        )}
        {v.position_s > 30 && <span className="tabular-nums">ab {fmtTime(v.position_s)}</span>}
        <button
          onClick={onDelete}
          className={clsx('rounded-md p-1', confirming ? 'bg-rose-500 text-white' : 'hover:text-rose-300')}
          aria-label={confirming ? 'Wirklich löschen?' : 'Video löschen'}
          title={confirming ? 'Nochmal tippen zum Löschen' : 'Löschen'}
        >
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  )
}
