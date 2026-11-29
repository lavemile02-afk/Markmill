// The files of a tool: the queue's controls, order, progress and results.
import { useState } from 'react'
import { aboutDuration, estimateSeconds, measuredSecondsLeft, orderJobs, queueSecondsLeft } from '../../shared/queueOrder'
import { queueBanner } from '../../shared/queueState'
import { reportLines } from '../../shared/reportView'
import type { Job, Settings } from '../../shared/types'
import { useStore } from './store'

export const STATUS_LABEL: Record<Job['status'], string> = {
  queued: 'Waiting',
  running: 'Converting',
  stopping: 'Stopping',
  paused: 'Paused',
  done: 'Done',
  failed: 'Failed',
  cancelled: 'Cancelled'
}

// Time left from the measured speed of the current stage; before that, the
// estimate made when the file was added.
function timing(job: Job, settings: Settings): string {
  const measured = job.status === 'running' ? measuredSecondsLeft(job) : undefined
  if (measured !== undefined) return `${aboutDuration(measured)} left`
  const e = job.estimate
  const t = estimateSeconds(job, settings)
  if (!e || t === undefined || !['queued', 'running'].includes(job.status)) return ''
  const engines = Object.entries(e.highBy ?? {})
  const names: Record<string, string> = { 'pdf-paddleocr-vl': 'PaddleOCR-VL', 'pdf-unlimited-ocr': 'Unlimited-OCR' }
  const other =
    job.tool === 'pdf' && engines.length > 1
      ? ` (High quality: ${engines.map(([id, s]) => `${names[id] ?? id} ${aboutDuration(s)}`).join(', ')})`
      : job.tool === 'pdf' && e.high && settings.quality === 'fast'
        ? ` (High quality: ${aboutDuration(e.high)})`
        : ''
  return `${e.detail}: ${aboutDuration(t)}${other}`
}

// One line under a finished job: what came out, from the engine's report.
function doneSummary(job: Job): string {
  const r = job.report ?? {}
  const parts: string[] = []
  if (typeof r.pages_in === 'number') parts.push(`${r.pages_in} page${r.pages_in === 1 ? '' : 's'}`)
  if (typeof r.duration_s === 'number') parts.push(clock(r.duration_s))
  if (typeof r.words === 'number') parts.push(`${r.words.toLocaleString()} words`)
  if (typeof r.chapters === 'number') parts.push(`${r.chapters} chapter notes`)
  if (typeof r.seconds === 'number' && r.seconds > 0) parts.push(`converted in ${clock(r.seconds)}`)
  return parts.join(' · ')
}

function clock(s: number): string {
  const t = Math.round(s)
  const h = Math.floor(t / 3600)
  const m = Math.floor((t % 3600) / 60)
  const sec = t % 60
  return h ? `${h} h ${String(m).padStart(2, '0')} min` : m ? `${m} min ${String(sec).padStart(2, '0')} s` : `${sec} s`
}

// One play / pause button for the whole queue (every tool): files added wait
// until Start; Pause stops the current file after its pages in progress.
function QueueControl() {
  const jobs = useStore((s) => s.jobs)
  const queue = useStore((s) => s.queue)
  const banner = queueBanner(queue, jobs)
  if (!banner.button) return null
  const label = { start: 'Start', resume: 'Resume', pause: 'Pause' }[banner.button]
  return (
    <span className="queue-control">
      <button
        className={banner.button === 'pause' ? 'play' : 'play primary'}
        onClick={() => (banner.button === 'pause' ? window.markmill.pauseQueue() : window.markmill.playQueue())}
        title={banner.button === 'pause' ? 'Pause the whole queue: the current file stops after the pages in progress and resumes first' : 'Convert the waiting files, one after the other'}
      >
        {banner.button === 'pause' ? '❚❚' : '▶'} {label}
      </button>
      {banner.text && (
        <span className="muted small" role="status">
          {banner.text}
        </span>
      )}
    </span>
  )
}

function QueueHeader({ jobs, settings }: { jobs: Job[]; settings: Settings }) {
  const count = (s: Job['status'][]): number => jobs.filter((j) => s.includes(j.status)).length
  const finished = jobs.filter((j) => j.status === 'done' || j.status === 'cancelled')
  const parts = [
    [count(['running', 'stopping']), 'converting'],
    [count(['queued']), 'waiting'],
    [count(['paused']), 'paused'],
    [count(['failed']), 'failed'],
    [count(['done']), 'done']
  ].filter(([n]) => n) as [number, string][]
  return (
    <div className="queue-header">
      <h2>Files</h2>
      <QueueControl />
      <span className="muted small">{parts.map(([n, label]) => `${n} ${label}`).join(' · ')}</span>
      {(() => {
        const left = queueSecondsLeft(jobs, settings.quality, settings.hqEngine)
        return left.seconds > 0 ? <span className="muted small" title="From each file's estimate, made when it was added">· {aboutDuration(left.seconds)} left in total{left.unknown ? ' (some files not estimated)' : ''}</span> : null
      })()}
      {finished.length > 0 && (
        <button className="link" onClick={() => finished.forEach((j) => window.markmill.removeJob(j.id))} title="Remove finished files from this list (the notes stay on disk)">
          Clear finished
        </button>
      )}
    </div>
  )
}

export function FileList({ jobs, settings, onReview, onOpenNote }: { jobs: Job[]; settings: Settings; onReview?: (jobId: string) => void; onOpenNote?: (jobId: string) => void }) {
  // Reordering: positions count the waiting files of every tool.
  const allJobs = useStore((s) => s.jobs)
  const waitingIds = allJobs.filter((j) => j.status === 'queued').map((j) => j.id)
  const [dragged, setDragged] = useState<string | null>(null)
  const shown = orderJobs(jobs)
  const shownWaiting = shown.filter((j) => j.status === 'queued')
  // Up / down: to the place of the previous / next waiting file of this list.
  const neighbour = (job: Job, step: -1 | 1): number | null => {
    const k = shownWaiting.findIndex((j) => j.id === job.id) + step
    return k < 0 || k >= shownWaiting.length ? null : waitingIds.indexOf(shownWaiting[k].id)
  }
  const move = (id: string, position: number | null): void => {
    if (position !== null && position >= 0) window.markmill.moveJob(id, position)
  }

  return (
    <>
      {jobs.length === 0 ? (
        <p className="muted small empty">No files yet. Converted notes will be listed here.</p>
      ) : (
        <section className="queue-wrap">
          <QueueHeader jobs={jobs} settings={settings} />
          <table className="queue">
            <tbody>
              {shown.map((job) => {
                const pct = job.total > 0 ? Math.round((100 * job.done) / job.total) : null
                const waiting = job.status === 'queued'
                return (
                  <tr
                    key={job.id}
                    className={`job ${job.status} ${dragged === job.id ? 'dragged' : ''}`}
                    draggable={waiting}
                    onDragStart={(e) => {
                      e.dataTransfer.setData('application/x-markmill-job', job.id)
                      e.dataTransfer.effectAllowed = 'move'
                      setDragged(job.id)
                    }}
                    onDragEnd={() => setDragged(null)}
                    onDragOver={(e) => {
                      if (waiting && dragged) e.preventDefault()
                    }}
                    onDrop={(e) => {
                      const id = e.dataTransfer.getData('application/x-markmill-job')
                      if (!waiting || !id) return
                      e.preventDefault()
                      setDragged(null)
                      move(id, waitingIds.indexOf(job.id))
                    }}
                    onKeyDown={(e) => {
                      // Without a mouse: Alt+Up / Alt+Down move the focused waiting file.
                      if (!waiting || !e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return
                      e.preventDefault()
                      move(job.id, neighbour(job, e.key === 'ArrowUp' ? -1 : 1))
                    }}
                    tabIndex={waiting ? 0 : undefined}
                    aria-label={waiting ? `${job.input.split(/[\\/]/).pop()}, waiting, number ${shownWaiting.indexOf(job) + 1} of ${shownWaiting.length}. Alt+Up or Alt+Down to move it.` : undefined}
                  >
                    <td className="file" title={job.input}>
                      <div className="name">
                        {job.input.split(/[\\/]/).pop()}
                        {job.pages && <span className="muted small range-tag"> · pages {job.pages.first}–{job.pages.last === 100_000 ? 'end' : job.pages.last}</span>}
                      {job.speakers && <span className="muted small range-tag"> · {job.speakers === 'auto' ? 'several speakers' : `${job.speakers} speakers`}</span>}
                      </div>
                      <div className="muted small">{job.status === 'done' ? doneSummary(job) : job.error ?? job.message}</div>
                      {timing(job, settings) && <div className="muted small">{timing(job, settings)}</div>}
                      {job.autoRestarts && job.status !== 'done' ? <div className="error small">The engine restarted automatically {job.autoRestarts} time(s) (unknown cause).</div> : null}
                      <div className="extras">
                      {job.status === 'done' && reportLines(job.report).length > 0 && (
                        <details className="details small">
                          <summary>Details</summary>
                          <ul>
                            {reportLines(job.report).map((line) => (
                              <li key={line}>{line}</li>
                            ))}
                          </ul>
                        </details>
                      )}
                      {Array.isArray(job.report?.warnings) && (job.report!.warnings as string[]).length > 0 && (
                        <details className="warnings small">
                          <summary>⚠ {(job.report!.warnings as string[]).length === 1 ? '1 point to check' : `${(job.report!.warnings as string[]).length} points to check`}</summary>
                          <ul>
                            {(job.report!.warnings as string[]).map((w) => (
                              <li key={w}>{w}</li>
                            ))}
                          </ul>
                        </details>
                      )}
                      </div>
                    </td>
                    <td className="state">
                      <span className={`pill ${job.status}`}>{STATUS_LABEL[job.status]}</span>
                      {pct !== null && ['running', 'stopping', 'paused'].includes(job.status) && (
                        <div className="bar">
                          <progress max={job.total} value={job.done} />
                          <span className="small muted">{pct} %</span>
                        </div>
                      )}
                    </td>
                    <td className="actions">
                      {waiting && shownWaiting.length > 1 && (
                        <span className="reorder">
                          <button className="icon" disabled={waitingIds.indexOf(job.id) === 0} onClick={() => move(job.id, 0)} aria-label="Convert next" title="Convert next (first of the waiting files)">
                            ⤒
                          </button>
                          <button className="icon" disabled={neighbour(job, -1) === null} onClick={() => move(job.id, neighbour(job, -1))} aria-label="Move up" title="Move up (Alt+Up)">
                            ↑
                          </button>
                          <button className="icon" disabled={neighbour(job, 1) === null} onClick={() => move(job.id, neighbour(job, 1))} aria-label="Move down" title="Move down (Alt+Down)">
                            ↓
                          </button>
                        </span>
                      )}
                      {job.status === 'running' && <button onClick={() => window.markmill.stopJob(job.id, 'after_unit')} title="Stop after the pages in progress (nothing finished is lost); resume later">Stop</button>}
                      {job.status === 'queued' && <button onClick={() => window.markmill.stopJob(job.id, 'after_unit')} title="Take this file out of the queue">Cancel</button>}
                      {job.status === 'cancelled' && <button onClick={() => window.markmill.resumeJob(job.id)}>Queue again</button>}
                      {job.status === 'running' && <button onClick={() => window.markmill.stopJob(job.id, 'now')} title="Stop at once">Stop now</button>}
                      {(job.status === 'paused' || job.status === 'failed') && <button className="primary" onClick={() => window.markmill.resumeJob(job.id)}>Resume</button>}
                      {job.status === 'done' && job.tool === 'audio' && job.output && onReview && (
                        <button onClick={() => onReview(job.id)} title="Listen, check the flagged passages, correct and replace words">
                          Review
                        </button>
                      )}
                      {['running', 'stopping', 'paused', 'done'].includes(job.status) && onOpenNote && <button onClick={() => onOpenNote(job.id)} title={job.status === 'done' ? 'Read and edit the note' : 'Read the note as it is written'}>Open</button>}
                      {job.status === 'done' && job.output && <button onClick={() => window.markmill.openPath(job.output!)} title="Open the note in the default application">Open elsewhere</button>}
                      {job.status === 'done' && <button onClick={() => window.markmill.openPath(job.outputDir)} title="Open the output folder">Folder</button>}
                      {!['running', 'stopping'].includes(job.status) && (
                        <button className="icon" onClick={() => window.markmill.removeJob(job.id)} aria-label="Remove from the list" title={job.status === 'done' ? 'Remove from the list (the note stays on disk)' : job.status === 'queued' ? 'Remove from the list' : 'Remove from the list (the progress so far is discarded)'}>
                          ✕
                        </button>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </section>
      )}
    </>
  )
}
