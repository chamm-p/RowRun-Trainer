import { motion } from 'framer-motion'
import { ShieldCheck } from 'lucide-react'

/** Skizze: Magnet-Schlüssel am Laufband, Spiralschnur, Clip am Hosenbund. */
function ClipIllustration() {
  // Spiralschnur als Schleifen entlang einer Kurve
  const coil = Array.from({ length: 13 }, (_, i) => {
    const x = 92 + i * 9
    const y = 70 + Math.sin(i / 2.2) * 10 + i * 2.2
    return `M${x} ${y} c 4 -9 10 -9 9 0 c -1 7 -7 7 -6 1`
  }).join(' ')
  return (
    <svg viewBox="0 0 320 170" className="mx-auto w-full max-w-sm" role="img" aria-label="Notaus-Clip am Hosenbund, Schnur zum Magneten am Laufband">
      <defs>
        <linearGradient id="console" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#334155" />
          <stop offset="1" stopColor="#1e293b" />
        </linearGradient>
      </defs>
      {/* Laufband-Konsole */}
      <rect x="8" y="30" width="86" height="64" rx="10" fill="url(#console)" stroke="#475569" />
      <rect x="18" y="40" width="50" height="22" rx="4" fill="#0f172a" />
      <text x="43" y="55" textAnchor="middle" className="fill-emerald-400 text-[10px] font-bold">8,5</text>
      {/* Magnet-Schlüssel */}
      <circle cx="78" cy="74" r="13" fill="#dc2626" stroke="#fecaca" strokeWidth="2" />
      <circle cx="78" cy="74" r="5" fill="#fef2f2" />
      <text x="51" y="110" textAnchor="middle" className="fill-slate-400 text-[9px] font-semibold">Magnet am Laufband</text>

      {/* Spiralschnur */}
      <path d={coil} fill="none" stroke="#f87171" strokeWidth="2" strokeLinecap="round" />
      <path d="M90 76 Q 94 72 96 70" stroke="#f87171" strokeWidth="2" fill="none" />

      {/* Hose mit Bund */}
      <path d="M212 40 H300 L306 160 H266 L256 92 L246 160 H206 Z" fill="#1d4ed8" opacity="0.85" />
      <rect x="210" y="36" width="92" height="16" rx="3" fill="#1e3a8a" stroke="#93c5fd" strokeWidth="1" />
      {/* Clip am Bund */}
      <motion.g
        initial={{ y: -6 }}
        animate={{ y: [-6, 0, 0] }}
        transition={{ duration: 1.6, repeat: Infinity, repeatDelay: 1.2 }}
      >
        <rect x="218" y="26" width="22" height="36" rx="4" fill="#e2e8f0" stroke="#94a3b8" />
        <rect x="222" y="30" width="14" height="6" rx="2" fill="#94a3b8" />
      </motion.g>
      <path d="M205 104 Q 214 84 229 62" stroke="#f87171" strokeWidth="2" fill="none" />
      <text x="258" y="22" textAnchor="middle" className="fill-slate-300 text-[9px] font-semibold">Clip an die Kleidung</text>
    </svg>
  )
}

/** Vor jedem Lauf: Notaus-Clip anstecken und bestätigen. */
export function SafetyClipDialog({ onConfirm, onCancel }: { onConfirm: () => void; onCancel: () => void }) {
  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      className="fixed inset-0 z-[70] flex items-end justify-center bg-ink/80 p-4 backdrop-blur-sm sm:items-center"
    >
      <motion.div
        initial={{ y: 30, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        transition={{ type: 'spring', stiffness: 200, damping: 22 }}
        className="w-full max-w-md rounded-3xl border border-line bg-panel p-5 text-center shadow-2xl"
      >
        <ClipIllustration />
        <h2 className="mt-3 text-xl font-bold text-white">Notaus-Clip angesteckt?</h2>
        <p className="mt-1 text-sm text-slate-400">Clip an die Kleidung, Magnet ans Laufband. Bei einem Sturz stoppt das Band sofort.</p>
        <button
          onClick={onConfirm}
          className="mt-4 flex w-full items-center justify-center gap-2 rounded-2xl bg-run py-4 text-lg font-bold text-ink"
        >
          <ShieldCheck className="h-5 w-5" /> Clip ist angesteckt
        </button>
        <button onClick={onCancel} className="mt-2 w-full py-2 text-sm text-slate-400">
          Zurück
        </button>
      </motion.div>
    </motion.div>
  )
}
