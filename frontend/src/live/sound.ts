// Kurze Signaltöne über WebAudio (ohne Audiodateien).
// iOS gibt Ton erst nach einer Berührung frei: unlockAudio() im Klick auf „Start“ aufrufen.

let ctx: AudioContext | null = null

export function unlockAudio(): void {
  try {
    if (!ctx) {
      const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
      ctx = new AC()
    }
    if (ctx.state === 'suspended') ctx.resume().catch(() => {})
  } catch {
    ctx = null
  }
}

export function beep(freq = 880, duration = 0.12, volume = 0.25): void {
  if (!ctx) return
  try {
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.type = 'sine'
    osc.frequency.value = freq
    const t = ctx.currentTime
    gain.gain.setValueAtTime(0, t)
    gain.gain.linearRampToValueAtTime(volume, t + 0.01)
    gain.gain.exponentialRampToValueAtTime(0.0001, t + duration)
    osc.connect(gain).connect(ctx.destination)
    osc.start(t)
    osc.stop(t + duration + 0.02)
  } catch {
    /* kein Ton – egal */
  }
}

/** Countdown-Ton: kurz und tief, bei 0 lang und hoch. */
export function countdownBeep(n: number): void {
  if (n > 0) beep(660, 0.12)
  else beep(1320, 0.45, 0.3)
}

/** Ankündigung einer automatischen Laufbandänderung: zwei kurze Töne. */
export function announceBeep(up: boolean): void {
  beep(up ? 880 : 520, 0.09)
  setTimeout(() => beep(up ? 1100 : 440, 0.09), 140)
}

/** Phasenwechsel: drei aufsteigende Töne. */
export function phaseChime(): void {
  beep(660, 0.12, 0.3)
  setTimeout(() => beep(880, 0.12, 0.3), 150)
  setTimeout(() => beep(1175, 0.25, 0.3), 300)
}

/** Ziel erreicht: kleine Fanfare. */
export function finishFanfare(): void {
  ;[523, 659, 784, 1047].forEach((f, i) => setTimeout(() => beep(f, i === 3 ? 0.6 : 0.16, 0.32), i * 170))
}
