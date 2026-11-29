// The Note view: the note being written (read-only, text appears at the
// bottom) or the finished note (editable, saved with a button or Ctrl+S).
// Leaving with unsaved changes asks first; the file is never overwritten if it
// changed on disk since it was opened without the user saying so.
import { MutableRefObject, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { renderNote } from '../../shared/noteMarkdown'
import type { NoteData } from '../../shared/types'
import { BiblioPanel } from './BiblioPanel'
import { STATUS_LABEL } from './FileList'
import { useStore } from './store'
import { errorText, useLeaveGuard, useSaveShortcut } from './hooks'

// App asks this before it leaves the view (another tool, Settings, Back, closing the window).
export type LeaveGuard = MutableRefObject<((go: () => void) => void) | null>

export function NoteView({ jobId, onClose, onReview, onOpenSettings, guard }: { jobId: string; onClose: () => void; onReview?: (jobId: string) => void; onOpenSettings: () => void; guard: LeaveGuard }) {
  const [biblio, setBiblio] = useState(false)
  const job = useStore((s) => s.jobs.find((j) => j.id === jobId))
  const [data, setData] = useState<NoteData>()
  const [text, setText] = useState('')
  const [base, setBase] = useState('') // the text on disk, as last loaded or saved
  const [mode, setMode] = useState<'edit' | 'preview'>('edit')
  const [error, setError] = useState('')
  const [stale, setStale] = useState(false)
  const [ask, setAsk] = useState<{ go: () => void } | null>(null)
  const [saving, setSaving] = useState(false)

  const live = !!data?.live
  const dirty = !live && text !== base
  const finished = job?.status === 'done'
  // While running, the text follows the engine; once done, a fresh read of the file.
  const tick = finished ? 'done' : `${job?.done}/${job?.preview?.length}`

  const load = useCallback((): (() => void) => {
    let stop = false
    window.markmill
      .noteLoad(jobId)
      .then((d) => {
        if (stop) return
        setData(d)
        setText(d.text)
        if (!d.live) setBase(d.text)
        setStale(false)
        setError('')
      })
      .catch((err: Error) => !stop && setError(errorText(err)))
    return () => {
      stop = true
    }
  }, [jobId])
  useEffect(load, [load, tick])

  const save = useCallback(
    async (overwrite = false): Promise<boolean> => {
      if (!data?.sha || saving) return false
      setSaving(true)
      try {
        const r = await window.markmill.noteSave(jobId, text, data.sha, overwrite)
        if (!r.ok) {
          setStale(true)
          setAsk(null)
          return false
        }
        setData({ ...data, sha: r.sha })
        setBase(text)
        setStale(false)
        setError('')
        return true
      } catch (err) {
        setError(`Not saved: ${errorText(err)}`)
        setAsk(null)
        return false
      } finally {
        setSaving(false)
      }
    },
    [data, jobId, saving, text]
  )

  const leave = useCallback((go: () => void): void => (dirty ? setAsk({ go }) : go()), [dirty])
  useLeaveGuard(guard, dirty, leave)
  useSaveShortcut(() => {
    if (dirty) save()
  })

  // Text arriving while running keeps the view on the bottom, unless the reader scrolled up.
  const scroller = useRef<HTMLElement | null>(null)
  const pinned = useRef(true)
  const onScroll = (): void => {
    const el = scroller.current
    if (el) pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24
  }
  useLayoutEffect(() => {
    const el = scroller.current
    if (live && pinned.current && el) el.scrollTop = el.scrollHeight
  }, [text, live, mode])

  const html = useMemo(() => (mode === 'preview' ? renderNote(text) : ''), [mode, text])
  const name = job ? job.input.split(/[\\/]/).pop() : ''
  const answer = async (choice: 'save' | 'discard'): Promise<void> => {
    const go = ask?.go
    if (choice === 'save' && !(await save())) return
    setAsk(null)
    // Discarded text must not trigger the close handler again.
    if (choice === 'discard') window.markmill.noteDirty(false)
    go?.()
  }

  return (
    <div className="note-page">
      <div className="note-bar">
        <button className="link" onClick={() => leave(onClose)}>
          Back
        </button>
        <h2 className="note-name" title={job?.output ?? job?.input}>
          {name}
        </h2>
        {job && <span className={`pill ${job.status}`}>{STATUS_LABEL[job.status]}</span>}
        <span className="note-spacer" />
        <span className="segmented" role="group" aria-label="Note display">
          <button className={mode === 'edit' ? 'active' : ''} aria-pressed={mode === 'edit'} onClick={() => ((pinned.current = true), setMode('edit'))}>
            {live ? 'Text' : 'Edit'}
          </button>
          <button className={mode === 'preview' ? 'active' : ''} aria-pressed={mode === 'preview'} onClick={() => ((pinned.current = true), setMode('preview'))}>
            Preview
          </button>
        </span>
        {job?.tool === 'audio' && finished && onReview && (
          <button onClick={() => leave(() => onReview(jobId))} title="Listen, check the flagged passages, correct and replace words">
            Review
          </button>
        )}
        {job?.tool === 'pdf' && finished && data && !live && (
          <button aria-expanded={biblio} onClick={() => setBiblio(!biblio)} title="Look up the DOI of this document and fill the frontmatter">
            Find bibliographic data
          </button>
        )}
        {dirty && (
          <button className="primary save-button" onClick={() => save()} disabled={saving} title="Save the note (Ctrl+S)">
            Save
          </button>
        )}
      </div>
      {live && <p className="muted small note-hint">The conversion is not finished: the text so far shows here, as it is written, and cannot be edited until it is done.{job?.tool === 'audio' ? ' For a recording, the latest paragraphs show.' : ''}</p>}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {stale && (
        <div className="note-banner warn" role="alert">
          <span>This note was changed on disk (in Obsidian, for example) since you opened it.</span>
          <button onClick={() => load()} title="Read the file again and drop your changes">
            Reload
          </button>
          <button className="primary" onClick={() => save(true)} title="Replace the file with your text">
            Overwrite
          </button>
          <button className="link" onClick={() => setStale(false)}>
            Keep editing
          </button>
        </div>
      )}
      {ask && (
        <div className="note-banner" role="alertdialog" aria-label="Unsaved changes">
          <span>Save your changes to this note first?</span>
          <button className="primary" onClick={() => answer('save')} disabled={saving}>
            Save
          </button>
          <button onClick={() => answer('discard')}>Don't save</button>
          <button className="link" onClick={() => setAsk(null)}>
            Cancel
          </button>
        </div>
      )}
      {biblio && data && !live && (
        <BiblioPanel
          jobId={jobId}
          text={text}
          onApply={(next) => {
            setText(next)
            setMode('edit')
            setBiblio(false)
            requestAnimationFrame(() => scroller.current?.scrollTo(0, 0)) // show what was written
          }}
          onClose={() => setBiblio(false)}
          onOpenSettings={() => leave(onOpenSettings)}
        />
      )}
      {!data && !error ? (
        <p className="muted">Loading the note…</p>
      ) : data && mode === 'edit' ? (
        <textarea
          ref={(el) => {
            scroller.current = el
          }}
          className="note-editor"
          value={text}
          readOnly={live}
          spellCheck={false}
          aria-label="Note text"
          placeholder={live ? 'Nothing written yet.' : undefined}
          onChange={(e) => setText(e.target.value)}
          onScroll={onScroll}
        />
      ) : data ? (
        <div
          ref={(el) => {
            scroller.current = el
          }}
          className="note-preview"
          onScroll={onScroll}
          onClick={(e) => {
            if ((e.target as Element).closest('a')) e.preventDefault()
          }}
          dangerouslySetInnerHTML={{ __html: html }}
        />
      ) : null}
    </div>
  )
}
