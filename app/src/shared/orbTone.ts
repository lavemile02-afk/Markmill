// Colour of the activity orb from the real speed compared with the expected
// one (pure functions; tests in scripts/test-orb-tone.ts). Colour is never
// the only signal: each tone has a plain-English label and explanation.
//   neutral  loading models or starting: no speed to judge yet (never red)
//   green    progressing at about the expected speed
//   yellow   slower than expected, or memory is low
//   red      no progress for much longer than a unit usually takes
// Hysteresis: a new tone shows only after 3 observations in a row and at
// least 10 s after the last change, so the orb does not flicker.

export type OrbTone = 'neutral' | 'green' | 'yellow' | 'red'

export const TONE_COLOR: Record<OrbTone, string | undefined> = {
  neutral: undefined, // the orb's own grey ink
  green: '#2f9e6e',
  yellow: '#d39b12',
  red: '#d64545'
}

// Thresholds (provisional, 2026-10-07; to check against real runs).
export const SLOW_FACTOR = 1.5 // recent seconds per unit above 1.5 x expected: yellow
export const STALL_FACTOR = 5 // no progress for 5 x the recent median unit...
export const STALL_MIN_S = 60 // ...and at least 60 s: red
export const CONFIRM_OBSERVATIONS = 3
export const MIN_TONE_S = 10

export interface SpeedInput {
  loading: boolean // models loading, engine starting: neutral
  now: number // ms
  lastProgressAt: number // ms, last time the count went up (or the stage started)
  recentUnitS: number[] // seconds per unit for the last few units (pages, seconds of audio...)
  expectedUnitS?: number // from the estimate made when the file was added
  lowMemory?: boolean
}

export function median(xs: number[]): number {
  if (!xs.length) return NaN
  const s = [...xs].sort((a, b) => a - b)
  const m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

export function rawTone(i: SpeedInput): { tone: OrbTone; reason: string } {
  if (i.loading) return { tone: 'neutral', reason: 'Loading: the speed is judged once work starts.' }
  const idle = (i.now - i.lastProgressAt) / 1000
  const med = median(i.recentUnitS)
  const stallAfter = Math.max(STALL_MIN_S, Number.isFinite(med) ? STALL_FACTOR * med : 0)
  // Before the first unit, only a long silence can be judged (relative to the expected speed).
  const firstStall = Math.max(STALL_MIN_S, i.expectedUnitS ? STALL_FACTOR * i.expectedUnitS : 15 * 60)
  if (idle > (Number.isFinite(med) ? stallAfter : firstStall)) return { tone: 'red', reason: `No progress for ${Math.round(idle / 60) || 1} min: it may be stuck. Markmill restarts a stuck engine after 20 min.` }
  if (i.lowMemory) return { tone: 'yellow', reason: 'Memory is low: close other apps or use the Background profile.' }
  if (Number.isFinite(med) && i.expectedUnitS && med > SLOW_FACTOR * i.expectedUnitS) return { tone: 'yellow', reason: 'Slower than expected (a hard page, or the computer is busy).' }
  return { tone: 'green', reason: 'Working at the expected speed.' }
}

export interface ToneState {
  tone: OrbTone
  reason: string
  since: number // ms, when the shown tone started
  candidate?: OrbTone
  count: number
}

export function initialTone(now: number): ToneState {
  return { tone: 'neutral', reason: 'Starting.', since: now, count: 0 }
}

// One observation: the shown tone changes only when the new one is confirmed.
export function stepTone(s: ToneState, observed: { tone: OrbTone; reason: string }, now: number): ToneState {
  if (observed.tone === s.tone) return { ...s, reason: observed.reason, candidate: undefined, count: 0 }
  // Back to neutral (a new stage loading) is immediate: nothing is being judged.
  if (observed.tone === 'neutral') return { tone: 'neutral', reason: observed.reason, since: now, count: 0 }
  const count = observed.tone === s.candidate ? s.count + 1 : 1
  if (count >= CONFIRM_OBSERVATIONS && now - s.since >= MIN_TONE_S * 1000) return { tone: observed.tone, reason: observed.reason, since: now, count: 0 }
  return { ...s, candidate: observed.tone, count }
}

export const TONE_LABEL: Record<OrbTone, string> = {
  neutral: 'Getting ready',
  green: 'On track',
  yellow: 'Slower than expected',
  red: 'No progress'
}
