import type { Job, Settings } from './types'

// The estimate that applies to a file with the current settings (seconds); none if not estimated.
export function estimateSeconds(job: Job, settings: Pick<Settings, 'quality' | 'hqEngine'>): number | undefined {
  const e = job.estimate
  if (!e || e.unreadable) return undefined
  if (job.tool !== 'pdf' || settings.quality !== 'high') return e.fast
  return e.highBy?.[settings.hqEngine ?? 'pdf-paddleocr-vl'] ?? e.high ?? e.fast
}

// Seconds left at the speed measured in the current stage; none before the first unit.
export function measuredSecondsLeft(job: Job, now = Date.now()): number | undefined {
  const s = job.stageStart
  if (!s || job.done <= s.done || job.total <= job.done) return undefined
  return ((now - s.at) / 1000 / (job.done - s.done)) * (job.total - job.done)
}

export function aboutDuration(seconds: number): string {
  if (seconds < 90) return 'about a minute'
  const m = Math.round(seconds / 60)
  return m < 60 ? `about ${m} min` : `about ${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`
}

// Queue order on screen: what runs, then what waits (in the order it will
// run), then what needs attention, then finished files (latest first).
export function orderJobs(jobs: Job[]): Job[] {
  const rank: Record<Job['status'], number> = { running: 0, stopping: 0, queued: 1, paused: 2, failed: 2, done: 3, cancelled: 3 }
  return jobs
    .map((job, i) => ({ job, i }))
    .sort((a, b) => rank[a.job.status] - rank[b.job.status] || (rank[a.job.status] === 3 ? b.i - a.i : a.i - b.i))
    .map((x) => x.job)
}

// Seconds of work left in the queue, from each file's estimate (the running
// file counts for the part not done yet). Files without an estimate are
// left out; `unknown` says how many.
export function queueSecondsLeft(jobs: Job[], quality: 'fast' | 'high', hqEngine?: string, now = Date.now()): { seconds: number; unknown: number } {
  let seconds = 0
  let unknown = 0
  for (const j of jobs) {
    if (!['queued', 'running', 'stopping'].includes(j.status)) continue
    // The running file: its measured speed, as on its own row (the two disagreed).
    const measured = j.status === 'running' ? measuredSecondsLeft(j, now) : undefined
    if (measured !== undefined) {
      seconds += measured
      continue
    }
    const t = estimateSeconds(j, { quality, hqEngine: hqEngine as Settings['hqEngine'] })
    if (t === undefined) {
      unknown++
      continue
    }
    const left = j.status === 'queued' || !j.total ? 1 : Math.max(0, 1 - j.done / j.total)
    seconds += t * left
  }
  return { seconds, unknown }
}

// Move a waiting file to `position` among the waiting files (0: runs next;
// clamped to the end). Only waiting files move, and only among themselves:
// the others keep their place in the list. Returns the new list, or the
// same one when nothing moves.
export function moveWaiting(jobs: Job[], id: string, position: number): Job[] {
  const slots = jobs.flatMap((j, i) => (j.status === 'queued' ? [i] : []))
  const waiting = slots.map((i) => jobs[i])
  const from = waiting.findIndex((j) => j.id === id)
  if (from < 0) return jobs
  const to = Math.max(0, Math.min(waiting.length - 1, Math.floor(position)))
  if (to === from) return jobs
  const [job] = waiting.splice(from, 1)
  waiting.splice(to, 0, job)
  const out = [...jobs]
  slots.forEach((slot, k) => (out[slot] = waiting[k]))
  return out
}
