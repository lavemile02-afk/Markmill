// Dictation in the review mode: one recorded clip -> its words, by the Whisper
// extension. Its engine stays running between clips (the model loads once) and
// is stopped after a few idle minutes, on leaving the review, or before the
// queue starts a file: never two GPU jobs at once.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { EngineHost, EngineMessage } from './engineHost'
import { modelsDir, workDir } from './paths'

export const DICTATION = 'audio-faster-whisper'
const IDLE_MS = 3 * 60_000
// A first use also downloads the model.
const TIMEOUT_MS = 20 * 60_000

// The language of the transcript, as its report says; else Whisper detects it.
export function dictationLanguage(language: unknown): string | null {
  return typeof language === 'string' && /^[a-z]{2}$/.test(language) ? language : null
}

export class Dictation {
  private host: EngineHost | null = null
  private pending: { id: string; resolve: (text: string) => void; reject: (err: Error) => void } | null = null
  private busy = false
  private closing = false
  private releaseAsked = false
  private idle: NodeJS.Timeout | null = null

  constructor(
    // The engine has exited: its memory is free again.
    private readonly onFree: () => void,
    private readonly log: (line: string) => void
  ) {}

  // True when no dictation engine holds the GPU; else frees it (onFree follows).
  free(): boolean {
    if (!this.host) return true
    this.release()
    return false
  }

  // Stops the engine; a clip being transcribed is finished first.
  release(): void {
    if (this.idle) clearTimeout(this.idle)
    this.idle = null
    if (!this.host) return
    if (this.busy) this.releaseAsked = true
    else {
      this.closing = true
      this.host.kill()
    }
  }

  private start(): EngineHost {
    if (this.host) return this.host
    const host = new EngineHost(DICTATION)
    host.on('log', (line: string) => this.log(line))
    host.on('message', (msg: EngineMessage) => {
      if (!this.pending || msg.job_id !== this.pending.id) return
      if (msg.type === 'result') this.pending.resolve(String((msg.report as { text?: unknown } | undefined)?.text ?? ''))
      else if (msg.type === 'error') this.pending.reject(new Error(String(msg.message)))
    })
    host.on('exit', (code: number | null) => {
      this.pending?.reject(new Error(`The dictation engine stopped (exit code ${code}).`))
      this.drop()
    })
    this.host = host
    return host
  }

  private drop(): void {
    if (!this.host) return
    this.host = null
    this.closing = false
    this.releaseAsked = false
    this.onFree()
  }

  async transcribe(audio: Uint8Array, language: string | null): Promise<string> {
    if (this.busy) throw new Error('A dictation is already being transcribed.')
    if (this.closing) throw new Error('The dictation engine is closing: try again in a moment.')
    this.busy = true
    if (this.idle) clearTimeout(this.idle)
    const id = `dictation-${Date.now()}`
    const clip = join(workDir, `${id}.webm`)
    let late: NodeJS.Timeout | undefined
    try {
      mkdirSync(workDir, { recursive: true })
      writeFileSync(clip, audio)
      const host = this.start()
      return await new Promise<string>((resolve, reject) => {
        this.pending = { id, resolve, reject }
        late = setTimeout(() => {
          this.releaseAsked = true
          reject(new Error('The dictation took too long and was stopped.'))
        }, TIMEOUT_MS)
        host.run({ id, action: 'dictate', input: clip, language, models_dir: join(modelsDir, DICTATION) }, 'full').catch((err: Error) => {
          this.releaseAsked = true
          reject(err)
        })
      })
    } finally {
      clearTimeout(late)
      this.pending = null
      this.busy = false
      rmSync(clip, { force: true }) // the recording is never kept
      if (this.releaseAsked) this.release()
      else if (this.host) this.idle = setTimeout(() => this.release(), IDLE_MS)
    }
  }
}
