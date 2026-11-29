// Activity orb and bottom bar (shown only while something runs).
import { useEffect, useRef, useState } from 'react'
import { initialTone, rawTone, stepTone, ToneState, TONE_COLOR, TONE_LABEL } from '../../shared/orbTone'
import { aboutDuration, estimateSeconds, measuredSecondsLeft } from '../../shared/queueOrder'
import type { Job, Settings, ToolId } from '../../shared/types'
import { ThinkingOrb } from '../vendor/thinking-orbs/index.js'
import type { OrbState } from '../vendor/thinking-orbs/types'
import { activeJob, useStore } from './store'

// Which animation for which stage of the engines (engines/*/engine.py).
function orbStateFor(job: Pick<Job, 'stage' | 'message' | 'done' | 'total' | 'tool'>): OrbState {
  const m = job.message.toLowerCase()
  if (!job.stage || job.stage === 'models') return 'working' // starting, downloading or loading models
  if (job.stage === 'transcribe') return 'listening'
  if (job.stage === 'second-opinion') return 'weaving' // two transcriptions compared
  if (job.stage === 'hq-ocr' || m.includes('ocr text layer')) return 'shaping'
  if (m.includes('equation')) return 'solving'
  if (job.stage === 'convert' && job.total > 0 && job.done >= job.total) return 'composing' // writing the note
  return 'searching' // reading and analysing pages
}

const STAGE_LABEL: Record<OrbState, string> = {
  working: 'Getting ready',
  searching: 'Reading pages',
  solving: 'Reading equations',
  listening: 'Transcribing',
  weaving: 'Second opinion',
  shaping: 'Reading scanned pages',
  composing: 'Writing the note',
  connecting: 'Working',
  breathing: 'Working'
}

function loading(job: Job): boolean {
  return !job.stage || job.stage === 'models' || /^(starting|restarting)/i.test(job.message)
}

// Seconds per unit expected from the estimate made when the file was added.
function expectedUnit(job: Job, settings: Settings): number | undefined {
  const t = estimateSeconds(job, settings)
  return t && job.total ? t / job.total : undefined
}

function useVisible(): boolean {
  const [visible, setVisible] = useState(document.visibilityState === 'visible')
  useEffect(() => {
    const on = (): void => setVisible(document.visibilityState === 'visible')
    document.addEventListener('visibilitychange', on)
    return () => document.removeEventListener('visibilitychange', on)
  }, [])
  return visible
}

// Tone of the running job, observed every 2 s, with hysteresis (shared/orbTone.ts).
function useJobTone(job: Job | undefined, settings: Settings | null): ToneState {
  const [tone, setTone] = useState<ToneState>(() => initialTone(Date.now()))
  const track = useRef<{ id?: string; done: number; message: string; at: number; units: number[] }>({ done: 0, message: '', at: Date.now(), units: [] })
  const lowMemory = useLowMemory()
  useEffect(() => {
    if (!job) return
    const t = track.current
    const now = Date.now()
    if (t.id !== job.id) Object.assign(t, { id: job.id, done: job.done, message: job.message, at: now, units: [] })
    if (job.done > t.done) {
      t.units = [...t.units, (now - t.at) / 1000 / (job.done - t.done)].slice(-10)
      t.at = now
    } else if (job.message !== t.message) t.at = now // a sign of life (heartbeat while reading pages)
    t.done = job.done
    t.message = job.message
  }, [job?.id, job?.done, job?.message])
  useEffect(() => {
    if (!job || !settings) return
    const tick = (): void => {
      const t = track.current
      const observed = rawTone({ loading: loading(job), now: Date.now(), lastProgressAt: t.at, recentUnitS: t.units, expectedUnitS: expectedUnit(job, settings), lowMemory })
      setTone((s) => stepTone(s, observed, Date.now()))
    }
    tick()
    const id = setInterval(tick, 2000)
    return () => clearInterval(id)
  }, [job?.id, job?.stage, settings, lowMemory])
  return tone
}

// Under 1 GB free (or 6 %): yellow, with advice (provisional threshold).
function useLowMemory(): boolean {
  const [low, setLow] = useState(false)
  useEffect(() => {
    const check = (): void => {
      window.markmill.memory().then((m) => setLow(m.freeGb < Math.max(1, 0.06 * m.totalGb)))
    }
    check()
    const id = setInterval(check, 15000)
    return () => clearInterval(id)
  }, [])
  return low
}

function ActivityOrb({ state, tone, paused, label, background }: { state: OrbState; tone: ToneState; paused: boolean; label: string; background: boolean }) {
  const visible = useVisible()
  return (
    <span className="orb" title={`${label}. ${TONE_LABEL[tone.tone]}: ${tone.reason}`}>
      <ThinkingOrb state={state} size={20} color={TONE_COLOR[tone.tone]} paused={paused || !visible} speed={background ? 0.5 : 1} aria-label={label} />
    </span>
  )
}

function timeLeft(job: Job): string {
  const left = measuredSecondsLeft(job)
  return left === undefined ? '' : `${aboutDuration(left)} left`
}

const TOOL_NAME: Record<ToolId, string> = { pdf: 'PDF', audio: 'Audio' }

// Bottom bar, like a music player's: visible while a file is converted,
// whichever tool or page is shown. Click to open that tool.
export function ActivityBar({ onOpenTool }: { onOpenTool: (tool: ToolId) => void }) {
  const jobs = useStore((s) => s.jobs)
  const settings = useStore((s) => s.settings)
  const job = activeJob(jobs)
  const tone = useJobTone(job, settings)
  const [announce, setAnnounce] = useState('')
  const lastAnnounce = useRef(0)
  const pct = job && job.total > 0 ? Math.round((100 * job.done) / job.total) : null
  // Screen readers: progress at most every 30 s, and every change of state at once.
  useEffect(() => {
    if (!job) return
    if (Date.now() - lastAnnounce.current < 30000) return
    lastAnnounce.current = Date.now()
    setAnnounce(`${job.input.split(/[\\/]/).pop()}: ${pct ?? 0} percent`)
  }, [pct, job?.id])
  useEffect(() => {
    if (tone.tone === 'red' || tone.tone === 'yellow') setAnnounce(`${TONE_LABEL[tone.tone]}. ${tone.reason}`)
  }, [tone.tone])
  if (!job || !settings) return <div className="sr-only" aria-live="polite">{announce}</div>
  const state = orbStateFor(job)
  const name = job.input.split(/[\\/]/).pop()
  const warnings = [
    job.autoRestarts ? `Engine restarted ${job.autoRestarts} time(s)` : '',
    settings.stopAt ? `Stops at ${new Date(settings.stopAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : '',
    tone.tone === 'yellow' || tone.tone === 'red' ? tone.reason : ''
  ].filter(Boolean)
  return (
    <footer className={`activity-bar tone-${tone.tone}`} aria-label="Conversion in progress">
      <button className="activity-open" onClick={() => onOpenTool(job.tool)} title={`Open ${TOOL_NAME[job.tool]} to Markdown`}>
        <ActivityOrb state={state} tone={tone} paused={job.status === 'stopping'} label={STAGE_LABEL[state]} background={(settings.profiles?.[job.tool] ?? settings.defaultProfile) === 'background'} />
        <span className="activity-text">
          <span className="activity-file">{name}</span>
          <span className="muted small">
            {TOOL_NAME[job.tool]} · {STAGE_LABEL[state]} · <span className={`tone-label ${tone.tone}`}>{TONE_LABEL[tone.tone]}</span>
            {job.message ? ` · ${job.message}` : ''}
          </span>
        </span>
      </button>
      <div className="activity-progress">
        <div className="activity-track" role="progressbar" aria-label={`Progress of ${name}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct ?? undefined} aria-valuetext={pct === null ? 'Starting' : `${pct} percent`}>
          <div className="activity-fill" style={{ width: `${pct ?? 0}%` }} />
        </div>
        <span className="muted small">{[pct === null ? '' : `${pct} %`, timeLeft(job)].filter(Boolean).join(' · ')}</span>
      </div>
      {warnings.length > 0 && <span className="activity-warn small" title={warnings.join('\n')}>⚠ {warnings[0]}</span>}
      <div className="activity-actions">
        {job.status === 'running' && (
          <>
            <button onClick={() => window.markmill.pauseQueue()} title="Pause the queue: the current file stops after the pages in progress; Resume goes on where it stopped" aria-label="Pause the queue">
              ❚❚
            </button>
            <button onClick={() => window.markmill.stopJob(job.id, 'now')} title="Stop now" aria-label="Stop now">
              ■
            </button>
          </>
        )}
      </div>
      <div className="sr-only" aria-live="polite">
        {announce}
      </div>
    </footer>
  )
}
