// Scan feedback tones, made with the Web Audio API: no sound files, nothing loaded.
// Accepted is one short high beep, a warning two mid beeps, a problem one long low buzz,
// so each can be told apart without looking at the screen.

export type ScanSound = 'accepted' | 'warning' | 'problem'

let audio: AudioContext | null = null

function tone(ctx: AudioContext, start: number, freq: number, length: number, type: OscillatorType): void {
  const osc = ctx.createOscillator()
  const gain = ctx.createGain()
  osc.type = type
  osc.frequency.value = freq
  gain.gain.setValueAtTime(0.0001, start)
  gain.gain.exponentialRampToValueAtTime(0.25, start + 0.01)
  gain.gain.setValueAtTime(0.25, start + length - 0.02)
  gain.gain.exponentialRampToValueAtTime(0.0001, start + length)
  osc.connect(gain).connect(ctx.destination)
  osc.start(start)
  osc.stop(start + length + 0.02)
}

export function playScanSound(kind: ScanSound): void {
  try {
    audio ??= new AudioContext()
    const now = audio.currentTime
    if (kind === 'accepted') tone(audio, now, 1800, 0.08, 'sine')
    else if (kind === 'warning') {
      tone(audio, now, 900, 0.09, 'square')
      tone(audio, now + 0.14, 900, 0.09, 'square')
    } else tone(audio, now, 220, 0.4, 'sawtooth')
  } catch {
    // No audio device: the banner still shows the result.
  }
}
