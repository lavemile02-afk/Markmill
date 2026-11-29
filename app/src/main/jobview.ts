// Pure views of the job list (no Electron): taskbar state, finished jobs.
// Tested by scripts/test-jobview.ts.
import type { Job } from '../shared/types'

export interface TaskbarState {
  progress: number // -1: no bar; 0..1: fraction; 2: indeterminate
  mode: 'none' | 'normal' | 'indeterminate' | 'error' | 'paused'
}

// Pure: what the taskbar should show for a list of jobs.
// Files waiting for Start (queue not playing) show no bar.
export function taskbarState(jobs: Job[], playing = true): TaskbarState {
  const running = jobs.find((j) => j.status === 'running' || j.status === 'stopping')
  if (running) {
    if (running.total > 0) return { progress: Math.min(1, running.done / running.total), mode: 'normal' }
    return { progress: 2, mode: 'indeterminate' }
  }
  if (playing && jobs.some((j) => j.status === 'queued')) return { progress: 2, mode: 'indeterminate' }
  return { progress: -1, mode: 'none' }
}

// Pure: jobs that just finished or failed since the previous list.
export function newlyFinished(before: Map<string, Job['status']>, jobs: Job[]): Job[] {
  return jobs.filter((j) => (j.status === 'done' || j.status === 'failed') && before.get(j.id) !== undefined && before.get(j.id) !== j.status)
}

// Run at most `n` tasks at a time, in the order they were asked (estimates
// start a Python process each: dropping a folder of 100 PDFs must not start
// 100 processes at once).
export function limiter(n: number): <T>(task: () => Promise<T>) => Promise<T> {
  let active = 0
  const waiting: (() => void)[] = []
  return async <T>(task: () => Promise<T>): Promise<T> => {
    if (active >= n) await new Promise<void>((resolve) => waiting.push(resolve))
    active++
    try {
      return await task()
    } finally {
      active--
      waiting.shift()?.()
    }
  }
}

// After an engine stopped without a message: give up only when it stopped
// MAX times in a row without any progress (a long book may hit a rare crash
// several times while moving on each time).
export function restartStreak(job: { restartStreak?: number; restartDone?: number; done: number }): { streak: number; done: number } {
  const moved = job.restartDone === undefined || job.done > job.restartDone
  return { streak: moved ? 1 : (job.restartStreak ?? 0) + 1, done: job.done }
}

// Pure: the notification for the files finished since the last one, once
// nothing is left to run (null while the queue goes on, or if nothing finished).
export function batchNotice(finished: Job[], jobs: Job[]): { title: string; body: string; silent: boolean } | null {
  if (!finished.length || jobs.some((j) => ['queued', 'running', 'stopping'].includes(j.status))) return null
  const failed = finished.filter((j) => j.status === 'failed')
  const name = (j: Job): string => j.input.split(/[\/]/).pop() ?? j.input
  if (finished.length === 1) {
    const j = finished[0]
    return j.status === 'done' ? { title: 'Conversion finished', body: name(j), silent: true } : { title: 'Conversion failed', body: `${name(j)}: ${j.error ?? 'see Markmill'}`, silent: false }
  }
  const done = finished.length - failed.length
  return {
    title: failed.length ? `${done} of ${finished.length} files converted` : `${finished.length} files converted`,
    body: failed.length ? `Failed: ${failed.slice(0, 3).map(name).join(', ')}${failed.length > 3 ? ` and ${failed.length - 3} more` : ''}` : 'All done.',
    silent: !failed.length
  }
}
