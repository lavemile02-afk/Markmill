// Play / pause of the whole queue. Pure, shared
// by the main process (jobs.ts) and the renderer; tested by
// scripts/test-queue-state.ts.
//
// Files added wait until the user presses Start ("idle"). "playing": the
// queue runs its files one after the other, and goes back to "idle" once
// nothing is left. "paused": the user paused (the running file stops at its
// next checkpoint and goes back to the head of the waiting files), or the
// timer fired. A pause freezes the timer: the time left is kept and starts
// again on resume.
import type { Job, QueueState } from './types'

export const IDLE: QueueState = { mode: 'idle' }

// A state read from disk; anything unexpected: idle (nothing starts by surprise).
export function loadQueueState(raw: unknown): QueueState {
  if (typeof raw !== 'object' || raw === null) return IDLE
  const r = raw as Record<string, unknown>
  if (r.mode !== 'idle' && r.mode !== 'playing' && r.mode !== 'paused') return IDLE
  const out: QueueState = { mode: r.mode }
  if (r.mode === 'paused') {
    if (r.reason === 'timer') out.reason = 'timer'
    if (typeof r.timerLeftMs === 'number' && Number.isFinite(r.timerLeftMs) && r.timerLeftMs > 0) out.timerLeftMs = r.timerLeftMs
  }
  return out
}

// The user pauses: the timer's time left is kept (none if it is past or unset).
export function pause(stopAt: number | null | undefined, now: number): QueueState {
  return { mode: 'paused', ...(stopAt && stopAt > now ? { timerLeftMs: stopAt - now } : {}) }
}

// The timer fired: paused, the timer used up.
export function heldByTimer(): QueueState {
  return { mode: 'paused', reason: 'timer' }
}

// The user presses Start / Resume. `stopAt` is the timer's new deadline when
// a frozen timer starts again, undefined when the timer is left as it is.
export function play(state: QueueState, now: number): { state: QueueState; stopAt?: number } {
  return { state: { mode: 'playing' }, ...(state.mode === 'paused' && state.timerLeftMs ? { stopAt: now + state.timerLeftMs } : {}) }
}

// The timer was set or cancelled while paused: frozen from now on.
export function timerChanged(state: QueueState, stopAt: number | null | undefined, now: number): QueueState {
  if (state.mode !== 'paused') return state
  const { timerLeftMs: _old, ...rest } = state
  return stopAt && stopAt > now ? { ...rest, timerLeftMs: stopAt - now } : rest
}

// Playing with nothing left to run or to wait for: back to idle, so that the
// next files added wait for Start.
export function settle(state: QueueState, jobs: Job[]): QueueState {
  if (state.mode !== 'playing') return state
  return jobs.some((j) => ['queued', 'running', 'stopping'].includes(j.status)) ? state : IDLE
}

// The status of a file whose engine stopped: a file stopped by the queue's
// pause goes back to the waiting files (it resumes first, from its checkpoint);
// one the user stopped alone is paused.
export function stoppedStatus(jobId: string, pausing: string | null): 'queued' | 'paused' {
  return jobId === pausing ? 'queued' : 'paused'
}

// What the queue's header says and which button it shows.
export function queueBanner(state: QueueState, jobs: Job[]): { button: 'start' | 'resume' | 'pause' | null; text: string } {
  const waiting = jobs.filter((j) => j.status === 'queued').length
  const busy = jobs.some((j) => j.status === 'running' || j.status === 'stopping')
  const files = `${waiting} file${waiting === 1 ? '' : 's'} waiting`
  if (state.mode === 'playing') return busy || waiting ? { button: 'pause', text: '' } : { button: null, text: '' }
  if (busy) return { button: 'resume', text: 'Pausing: the current file stops after the pages in progress' }
  if (!waiting) return { button: null, text: '' }
  if (state.mode === 'paused') {
    const why = state.reason === 'timer' ? 'Stopped by the timer' : 'Paused'
    return { button: 'resume', text: `${why}: ${files}. Press Resume to go on` }
  }
  return { button: 'start', text: `${files}: press Start to begin` }
}
