// App-wide state shared by every view (tool panels, settings, the activity
// bar): jobs, settings and component statuses, fed by the main process.
// It lives outside the components, so a running job stays visible whichever
// tool or page is shown.
import { useSyncExternalStore } from 'react'
import type { ComponentStatus, Job, QueueState, Settings } from '../../shared/types'

interface State {
  jobs: Job[]
  settings: Settings | null
  statuses: Record<string, ComponentStatus>
  queue: QueueState
  // The timer's sleep countdown: when the computer will sleep.
  sleepAt: number | null
}

let state: State = { jobs: [], settings: null, statuses: {}, queue: { mode: 'idle' }, sleepAt: null }
const listeners = new Set<() => void>()
let started = false

function set(patch: Partial<State>): void {
  state = { ...state, ...patch }
  listeners.forEach((l) => l())
}

function start(): void {
  if (started) return
  started = true
  // Screenshots (scripts/ui-check.mjs): a pretend running job shows the
  // activity bar. Set through the URL hash, without a reload (the window
  // blocks navigation).
  const demo = (): Job[] =>
    location.hash === '#demo-activity'
      ? [{ id: 'demo', tool: 'pdf', input: 'C:\\demo\\A long article about peatlands.pdf', outputDir: 'C:\\demo', status: 'running', done: 37, total: 120, message: 'Pages 33-40 of 120', createdAt: 0, stage: 'convert', stageStart: { at: Date.now() - 300_000, done: 0 }, estimate: { fast: 600, detail: '120 pages' } }]
      : []
  let real: Job[] = []
  const setJobs = (jobs: Job[]): void => {
    real = jobs
    set({ jobs: [...demo(), ...jobs] })
  }
  window.addEventListener('hashchange', () => setJobs(real))
  window.markmill.jobs().then(setJobs)
  window.markmill.settings().then((settings) => set({ settings }))
  window.markmill.onJobs(setJobs)
  window.markmill.onSettings((settings) => set({ settings }))
  window.markmill.onComponent((s) => set({ statuses: { ...state.statuses, [s.id]: s } }))
  window.markmill.queueState().then((queue) => set({ queue }))
  window.markmill.onQueue((queue) => set({ queue }))
  window.markmill.onSleep((sleepAt) => set({ sleepAt }))
}

function subscribe(l: () => void): () => void {
  start()
  listeners.add(l)
  return () => listeners.delete(l)
}

export function useStore<T>(pick: (s: State) => T): T {
  return useSyncExternalStore(subscribe, () => pick(state))
}

export async function refreshStatus(id: string): Promise<void> {
  const s = await window.markmill.componentStatus(id)
  set({ statuses: { ...state.statuses, [s.id]: s } })
}

export async function saveSettings(patch: Partial<Settings>): Promise<void> {
  set({ settings: await window.markmill.saveSettings(patch) })
}

// The job shown in the activity bar: the one running (or stopping).
export function activeJob(jobs: Job[]): Job | undefined {
  return jobs.find((j) => j.status === 'running' || j.status === 'stopping')
}
