// The job queue: one job runs at a time in the whole app (so never two GPU
// jobs at once). The queue is saved to disk after every change and survives
// a restart; an interrupted job resumes from its last checkpoint, kept by the
// engine in the job's work folder.
import { EventEmitter } from 'node:events'
import { existsSync, readFileSync, renameSync, rm } from 'node:fs'
import { basename, join } from 'node:path'
import { powerSaveBlocker } from 'electron'
import { jobFrontmatter } from '../shared/frontmatter'
import { estimateSeconds, moveWaiting } from '../shared/queueOrder'
import { heldByTimer, IDLE, loadQueueState, pause, play, settle, stoppedStatus, timerChanged } from '../shared/queueState'
import { profileFor, resourcesFor } from '../shared/resources'
import type { Estimate, Job, PageRange, QueueState, Settings, ToolId } from '../shared/types'
import { EngineHost, EngineMessage } from './engineHost'
import { explain } from './errors'
import { writeAtomic } from './files'
import { limiter, restartStreak } from './jobview'
import { jobsFile, modelsDir, queueFile, workDir } from './paths'

// An engine that stops without a message is restarted this many times per job.
const MAX_AUTO_RESTARTS = 3
// An engine that sends nothing for this long is stuck (a deadlock seen in
// Docling's threaded pipeline, 2026-10-07: 0 % CPU for 20 min): it is
// stopped and restarted from its checkpoint, like a crash.
export const STALL_MS = 20 * 60_000

function optionsFor(tool: ToolId, s: Settings, component: string): Record<string, unknown> {
  if (tool === 'pdf') return { quality: s.quality, formulas: s.formulasQuality ?? s.quality, scans: s.scansQuality ?? s.quality, hq_engine: s.hqEngine, equations: s.equations, images: s.images, image_links: s.imageLinks ?? 'obsidian', ...(s.imageLinks === 'custom' ? { image_link_template: s.imageLinkTemplate ?? '' } : {}), images_dir: s.imagesDir || undefined, split_chapters: s.splitChapters ?? false, remove_repeated: s.removeRepeated !== false, ...jobFrontmatter(s, tool) }
  // Parakeet detects the language itself (no choice shown); Cohere gets the chosen one (index.ts makes it valid).
  return { language: component === 'audio-parakeet' ? 'auto' : s.language, timestamps: s.timestamps, srt: s.srt, vtt: s.vtt ?? false, ...jobFrontmatter(s, tool) }
}

export class JobQueue extends EventEmitter {
  private jobs: Job[] = []
  private hosts = new Map<string, EngineHost>()
  private running: Job | null = null
  private sleepBlock: number | null = null
  // Job whose engine announced it exits to give its memory back.
  private recycling: string | null = null
  // Time of the running engine's last message (stall watchdog).
  private lastMessageAt = 0
  private timerFired = false
  // Counts engine runs, so that a late failure of an old run is ignored.
  private runs = 0
  // Play / pause of the whole queue (shared/queueState.ts), saved in queue.json:
  // files added wait for Start; nothing starts unless the queue plays.
  private state: QueueState = IDLE
  // The file the queue's pause is stopping: it goes back to the waiting files.
  private pausing: string | null = null
  // Estimates start a Python process each: two at a time.
  private readonly estimateSlot = limiter(2)

  constructor(
    private readonly settings: () => Settings,
    private readonly extensions: (tool: ToolId, component: string) => Record<string, unknown>,
    private readonly estimator: (tool: ToolId, input: string, pages?: PageRange) => Promise<Estimate | undefined>,
    // The engine is installed and up to date (after an app update its lock may
    // have changed: the queue waits for the update, never runs the old one).
    private readonly engineReady: (component: string) => boolean,
    // "Move converted files to…": the new path of the source, or null.
    private readonly mover: (job: Job) => Promise<string | null>,
    // The engine a new job of this tool starts with.
    private readonly componentFor: (tool: ToolId) => string
  ) {
    super()
    // Timer: checked every 15 s; at the deadline the running job stops at its
    // next checkpoint (nothing finished is lost) and the queue waits.
    setInterval(() => this.checkTimer(), 15_000)
    setInterval(() => this.checkStall(), 60_000)
    if (existsSync(jobsFile)) {
      try {
        const saved = JSON.parse(readFileSync(jobsFile, 'utf-8'))
        if (Array.isArray(saved)) this.jobs = saved.filter((j) => j && typeof j.id === 'string' && typeof j.input === 'string')
      } catch {
        // A damaged list must not keep the app from starting: kept aside for a bug report.
        try {
          renameSync(jobsFile, `${jobsFile}.damaged-${Date.now()}`)
        } catch {
          // nothing more to do
        }
      }
      // A job that was running when the app stopped resumes from its checkpoint.
      for (const job of this.jobs) if (job.status === 'running' || job.status === 'stopping') job.status = 'queued'
    }
    // The queue's state survives a restart: a queue that was playing goes on,
    // a paused or not started one waits for the user.
    try {
      this.state = loadQueueState(JSON.parse(readFileSync(queueFile, 'utf-8')))
    } catch {
      // none yet, or damaged: idle
    }
  }

  queueState(): QueueState {
    return this.state
  }

  private setState(state: QueueState): void {
    this.state = state
    writeAtomic(queueFile, JSON.stringify(state))
    this.emit('queue', state)
  }

  // Start / Resume: a frozen timer starts again with the time it had left.
  play(): void {
    const r = play(this.state, Date.now())
    if (r.stopAt) this.emit('stopAt', r.stopAt) // index.ts saves it in the settings, synchronously
    this.timerFired = false
    for (const j of this.jobs) if (j.status === 'queued' && j.message.startsWith('Stopped by the timer')) j.message = 'Waiting'
    this.setState(r.state)
    this.save()
    this.next()
  }

  // Pause everything: the running file stops at its next checkpoint (nothing
  // finished is lost) and resumes first when the queue plays again.
  pause(): void {
    if (this.state.mode !== 'playing') return
    this.setState(pause(this.settings().stopAt, Date.now()))
    const job = this.running
    if (job && job.status === 'running') {
      this.pausing = job.id
      job.status = 'stopping'
      job.message = 'Pausing: stops after the pages in progress…'
      this.save()
      this.hostOf(job)?.stop('after_unit')
    }
  }

  // The timer was set or cancelled: while paused, it stays frozen.
  timerChanged(): void {
    const state = timerChanged(this.state, this.settings().stopAt, Date.now())
    if (state !== this.state) this.setState(state)
    this.next()
  }

  list(): Job[] {
    return this.jobs
  }

  private save(): void {
    writeAtomic(jobsFile, JSON.stringify(this.jobs, null, 1))
    this.emit('changed', this.jobs)
  }

  // Files added wait at the end of the queue; they start with the queue (Start).
  add(tool: ToolId, files: string[], outputDir: string, pages?: PageRange, speakers?: number | 'auto'): void {
    for (const input of files) {
      // A page range means nothing for an EPUB (no pages).
      const range = /\.epub$/i.test(input) ? undefined : pages
      // The same file twice is allowed only for different page ranges.
      if (this.jobs.some((j) => j.input === input && ['queued', 'running', 'paused'].includes(j.status) && j.pages?.first === range?.first && j.pages?.last === range?.last)) continue
      const job: Job = { id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, tool, input, outputDir, status: 'queued', done: 0, total: 0, message: 'Waiting', createdAt: Date.now(), ...(range ? { pages: range } : {}), ...(speakers ? { speakers } : {}) }
      this.jobs.push(job)
      this.estimateSlot(() => this.estimator(tool, input, range)).then((estimate) => {
        if (!estimate) return
        job.estimate = estimate
        this.save()
      })
    }
    this.save()
    this.next()
  }

  remove(id: string): void {
    const job = this.jobs.find((j) => j.id === id)
    if (!job || job.status === 'running' || job.status === 'stopping') return
    this.jobs = this.jobs.filter((j) => j.id !== id)
    this.save()
    // Its checkpoint (pages, pictures: gigabytes for a book) goes too; the note on disk stays.
    rm(join(workDir, id), { recursive: true, force: true }, () => {})
  }

  // A waiting file moves to this place among the waiting files (0: next);
  // the order is saved with the queue. Others (running, finished) stay put.
  move(id: string, position: number): void {
    const moved = moveWaiting(this.jobs, id, position)
    if (moved === this.jobs) return
    this.jobs = moved
    this.save()
  }

  stop(id: string, mode: 'after_unit' | 'now'): void {
    const job = this.jobs.find((j) => j.id === id)
    if (!job) return
    if (job.status === 'queued' || job.status === 'paused') {
      job.status = 'cancelled'
      job.message = 'Cancelled'
      this.save()
      return
    }
    if (job === this.running) {
      job.status = 'stopping'
      job.message = mode === 'now' ? 'Stopping now…' : 'Stopping after the current pages…'
      this.save()
      const host = this.hostOf(job)
      if (mode === 'now') host?.kill()
      else host?.stop('after_unit')
    }
  }

  resume(id: string): void {
    const job = this.jobs.find((j) => j.id === id)
    if (job && (job.status === 'paused' || job.status === 'failed' || job.status === 'cancelled')) {
      job.status = 'queued'
      if (job.message.startsWith('Stopped by the timer')) job.message = 'Waiting'
      this.save()
      // Resuming a file is asking for work: the queue plays.
      this.play()
    }
  }

  private hostOf(job: Job): EngineHost | undefined {
    return this.hosts.get(this.componentOf(job))
  }

  // A job keeps the engine it started with (its checkpoint belongs to that engine).
  private componentOf(job: Job): string {
    return job.component ?? this.componentFor(job.tool)
  }

  private host(component: string): EngineHost {
    let host = this.hosts.get(component)
    if (!host) {
      host = new EngineHost(component)
      host.on('message', (msg: EngineMessage) => this.onMessage(msg))
      host.on('log', (line: string) => this.emit('log', line))
      host.on('exit', (code: number | null) => this.onEngineExit(code))
      this.hosts.set(component, host)
    }
    return host
  }

  // The resource profile changed: applied to the running job at once.
  applyProfile(): void {
    const job = this.running
    if (job) this.hostOf(job)?.setProfile(profileFor(job.tool, this.settings()), resourcesFor(job.tool, this.settings()))
  }

  // Something else may hold the GPU (the dictation model): false while it is
  // being freed; whoever holds it calls kick() once done.
  gpuFree: () => boolean = () => true

  busy(): boolean {
    return !!this.running
  }

  // Settings that affect what may start (the timer) changed.
  kick(): void {
    this.next()
  }

  private checkStall(): void {
    const job = this.running
    if (!job || !['running', 'stopping'].includes(job.status) || !this.lastMessageAt) return
    if (Date.now() - this.lastMessageAt < STALL_MS) return
    this.emit('log', `[markmill] no message from the engine for ${Math.round(STALL_MS / 60_000)} min during ${basename(job.input)} at ${job.done}/${job.total}: stopping it; it restarts from its checkpoint`)
    this.lastMessageAt = Date.now()
    this.hostOf(job)?.kill() // exit -> onEngineExit -> automatic restart
  }

  private checkTimer(): void {
    const at = this.settings().stopAt
    if (!at) {
      this.timerFired = false
      return
    }
    if (this.state.mode === 'paused') return // frozen while the queue is paused
    if (Date.now() >= at && !this.timerFired) {
      this.timerFired = true
      // A queue that was not playing has nothing to stop: the timer just ends.
      const playing = this.state.mode === 'playing'
      if (playing) {
        this.setState(heldByTimer())
        for (const j of this.jobs) if (j.status === 'queued') j.message = 'Stopped by the timer: press Resume to go on'
        this.save()
        if (this.running && this.running.status === 'running') this.stop(this.running.id, 'after_unit')
      }
      this.emit('timer', 'fired', playing)
    }
  }

  // A queued job that may start now: none after the timer's deadline, and
  // none whose estimate says it would not finish before it.
  private startable(): Job | undefined {
    if (this.state.mode !== 'playing') return undefined
    const at = this.settings().stopAt
    const ready = new Map<string, boolean>() // asked once per engine (it reads and hashes the lock file)
    const queued = this.jobs.filter((j) => {
      if (j.status !== 'queued') return false
      const c = this.componentOf(j)
      if (!ready.has(c)) ready.set(c, this.engineReady(c))
      return this.waitForEngine(j, ready.get(c)!)
    })
    if (!at) return queued[0]
    const left = (at - Date.now()) / 1000
    if (left <= 0) return undefined
    for (const j of queued) {
      const need = estimateSeconds(j, this.settings()) ?? 0
      if (need <= left) return j
      if (j.message !== 'Waiting: would not finish before the timer') {
        j.message = 'Waiting: would not finish before the timer'
        this.save()
      }
    }
    return undefined
  }

  // False (with a message) while the job's engine needs installing or updating.
  private waitForEngine(job: Job, ready: boolean): boolean {
    const msg = 'Waiting: the engine must be installed or updated first'
    if (ready) {
      if (job.message === msg) job.message = 'Waiting'
      return true
    }
    if (job.message !== msg) {
      job.message = msg
      this.save()
    }
    return false
  }

  private next(): void {
    if (this.running) return
    const job = this.startable()
    if (!job) {
      this.allowSleep()
      const state = settle(this.state, this.jobs) // nothing left: the next files wait for Start
      if (state !== this.state) this.setState(state)
      return
    }
    if (!this.gpuFree()) return
    this.running = job
    const run = ++this.runs
    this.lastMessageAt = Date.now()
    job.status = 'running'
    job.stageStart = undefined
    job.message = 'Starting the engine…'
    job.error = undefined
    this.save()
    if (this.settings().preventSleep && this.sleepBlock === null) this.sleepBlock = powerSaveBlocker.start('prevent-app-suspension')
    const s = this.settings()
    const component = this.componentOf(job)
    job.component = component
    this.host(component)
      .run({
        id: job.id,
        action: 'convert',
        input: job.input,
        output_dir: job.outputDir,
        work_dir: join(workDir, job.id),
        models_dir: join(modelsDir, component),
        options: { ...optionsFor(job.tool, s, component), ...(job.pages ? { pages: [job.pages.first, job.pages.last] } : {}), ...(job.speakers ? { speakers: job.speakers } : {}) },
        resources: resourcesFor(job.tool, s),
        extensions: this.extensions(job.tool, component)
      }, profileFor(job.tool, s))
      .catch((err: Error) => {
        // An engine that exits while starting is handled by onEngineExit
        // (restarted, paused or failed), which may already have started a new
        // run: only a run still current and still running fails here.
        if (run !== this.runs || this.running !== job || job.status !== 'running') return
        this.finish(job, 'failed', { error: explain(err.message), message: 'Failed' })
      })
  }

  private onMessage(msg: EngineMessage): void {
    this.lastMessageAt = Date.now()
    const job = this.jobs.find((j) => j.id === msg.job_id)
    if (!job) return
    if (msg.type === 'progress') {
      const stage = String(msg.stage ?? '')
      if (stage !== job.stage || !job.stageStart) {
        job.stage = stage
        job.stageStart = { at: Date.now(), done: Number(msg.done ?? 0) }
      }
      job.done = Number(msg.done ?? 0)
      job.total = Number(msg.total ?? 0)
      job.message = String(msg.message ?? '')
      this.save()
    } else if (msg.type === 'recycle') {
      this.recycling = job.id
      job.message = 'Restarting the engine to free memory…'
      this.save()
    } else if (msg.type === 'preview') {
      job.preview = String(msg.text ?? '').slice(-2000)
      this.save()
    } else if (msg.type === 'result') {
      const outputs = (msg.outputs as string[]) ?? []
      const report = { ...((msg.report as Record<string, unknown>) ?? {}) }
      if (job.autoRestarts) {
        report.engine_restarts = job.autoRestarts
        report.warnings = [...((report.warnings as string[]) ?? []), `The engine restarted automatically ${job.autoRestarts} time(s) (unknown cause); the conversion resumed from its last checkpoint.`]
      }
      this.finish(job, 'done', { output: outputs[0], report, message: `Done: ${basename(outputs[0] ?? '')}` })
      // "Move converted files to…": in the background; the job follows its file.
      this.mover(job).then((moved) => {
        if (!moved) return
        job.input = moved
        job.report = { ...(job.report ?? {}), moved_to: moved }
        this.save()
      })
    } else if (msg.type === 'stopped') {
      this.finish(job, 'paused', { message: 'Paused: resumes where it stopped' })
    } else if (msg.type === 'error') {
      this.finish(job, 'failed', { error: explain(String(msg.message)), message: 'Failed' })
      this.emit('log', `[markmill] engine error: ${String(msg.message)}`)
      this.emit('log', String(msg.detail ?? ''))
    }
  }

  private onEngineExit(code: number | null): void {
    const job = this.running
    if (!job) return
    if (this.recycling === job.id) {
      // A fresh engine resumes the job from its checkpoint.
      this.recycling = null
      this.running = null
      job.status = job.status === 'stopping' ? stoppedStatus(job.id, this.pausing) : 'queued'
      if (job.id === this.pausing) {
        this.pausing = null
        job.message = 'Paused with the queue: resumes where it stopped'
      }
      this.save()
      this.next()
      return
    }
    if (job.status === 'stopping') {
      this.finish(job, 'paused', { message: 'Stopped: resumes where it stopped' })
      return
    }
    // Stopped without a message (twice in seven long runs, cause unknown):
    // restart it, it resumes from the checkpoint; say so, never silently.
    const restarts = (job.autoRestarts ?? 0) + 1
    const streak = restartStreak(job)
    this.emit('log', `[markmill] the engine stopped without a message (exit code ${code}) during ${basename(job.input)} at ${job.done}/${job.total}; restart ${restarts} (${streak.streak}/${MAX_AUTO_RESTARTS} without progress)`)
    if (streak.streak > MAX_AUTO_RESTARTS) {
      this.finish(job, 'failed', { error: `The engine stopped unexpectedly ${streak.streak} times in a row at the same place (exit code ${code}); see the log.`, message: 'Failed' })
      return
    }
    this.running = null
    Object.assign(job, { status: 'queued', autoRestarts: restarts, restartStreak: streak.streak, restartDone: streak.done, message: 'The engine restarted automatically (unknown cause)' })
    this.save()
    this.next()
  }

  private finish(job: Job, status: Job['status'], extra: Partial<Job>): void {
    Object.assign(job, { status, preview: undefined }, extra)
    if (job.id === this.pausing) {
      this.pausing = null
      // Stopped by the queue's pause: first of the waiting files again.
      if (status === 'paused') Object.assign(job, { status: 'queued', message: 'Paused with the queue: resumes where it stopped' })
    }
    if (this.running === job) this.running = null
    this.save()
    this.next()
  }

  private allowSleep(): void {
    if (this.sleepBlock !== null) {
      powerSaveBlocker.stop(this.sleepBlock)
      this.sleepBlock = null
    }
  }

  shutdown(): void {
    for (const host of this.hosts.values()) host.kill()
    this.allowSleep()
  }
}
