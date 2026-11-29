// Runs a Python engine as a child process and talks to it over stdio
// (one JSON object per line). No network port: if the app quits or
// crashes, the engine's stdin closes and the engine exits by itself.
import { ChildProcessWithoutNullStreams, spawn } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { join } from 'node:path'
import { setPriority } from 'node:os'
import { createInterface } from 'node:readline'
import { constants } from 'node:os'
import type { ResourceProfile } from '../shared/types'
import { enginesDir, envPython, modelsDir } from './paths'

export const PRIORITY: Record<ResourceProfile, number> = {
  full: constants.priority.PRIORITY_NORMAL,
  balanced: constants.priority.PRIORITY_BELOW_NORMAL,
  background: constants.priority.PRIORITY_LOW // "idle" class on Windows
}

export interface EngineMessage {
  v: number
  type: 'ready' | 'progress' | 'checkpoint' | 'preview' | 'log' | 'result' | 'error' | 'stopped' | 'recycle'
  job_id?: string
  [key: string]: unknown
}

export class EngineHost extends EventEmitter {
  private proc: ChildProcessWithoutNullStreams | null = null
  private ready: Promise<void> | null = null

  constructor(private readonly component: string) {
    super()
  }

  private start(): Promise<void> {
    if (this.ready) return this.ready
    const script = join(enginesDir(), this.component, 'engine.py')
    const env = {
      ...process.env,
      PYTHONIOENCODING: 'utf-8',
      PYTHONUNBUFFERED: '1',
      HF_HOME: join(modelsDir, 'huggingface'),
      HF_HUB_DISABLE_TELEMETRY: '1',
      DO_NOT_TRACK: '1'
    }
    const proc = spawn(envPython(this.component), ['-u', script], { env, windowsHide: true })
    this.proc = proc
    this.ready = new Promise((resolve, reject) => {
      const lines = createInterface({ input: proc.stdout })
      lines.on('line', (line) => {
        let msg: EngineMessage
        try {
          msg = JSON.parse(line)
        } catch {
          this.emit('log', line)
          return
        }
        if (msg.type === 'ready') resolve()
        this.emit('message', msg)
      })
      createInterface({ input: proc.stderr }).on('line', (line) => this.emit('log', line))
      proc.on('error', reject)
      proc.on('exit', (code) => {
        this.proc = null
        this.ready = null
        this.emit('exit', code)
        reject(new Error(`The engine stopped (exit code ${code}).`))
      })
    })
    return this.ready
  }

  async run(job: Record<string, unknown>, profile: ResourceProfile = 'balanced'): Promise<void> {
    await this.start()
    this.setProfile(profile, (job.resources as Record<string, unknown> | undefined) ?? { profile })
    this.proc?.stdin.write(JSON.stringify({ type: 'start', job }) + '\n')
  }

  stop(mode: 'after_unit' | 'now'): void {
    this.proc?.stdin.write(JSON.stringify({ type: 'stop', mode }) + '\n')
  }

  // Resource profile of the running job: process priority (Windows children,
  // such as extensions, inherit an idle or below-normal class) and the
  // engine's own levers (threads, GPU rests, memory budgets: shared/resources.ts).
  setProfile(profile: ResourceProfile, resources: Record<string, unknown> = { profile }): void {
    if (this.proc?.pid) {
      try {
        setPriority(this.proc.pid, PRIORITY[profile])
      } catch (err) {
        this.emit('log', `[markmill] could not set the engine priority: ${(err as Error).message}`)
      }
    }
    this.proc?.stdin.write(JSON.stringify({ type: 'policy', resources }) + '\n')
  }

  kill(): void {
    if (!this.proc) return
    this.proc.stdin.end() // the engine exits when its stdin closes
    const proc = this.proc
    setTimeout(() => proc.kill(), 5000)
  }
}
