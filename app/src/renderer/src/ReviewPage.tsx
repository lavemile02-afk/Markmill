// Review mode of a finished transcript (docs/design/audio-editing.md, step 4):
// passages to check highlighted, a click on a timestamp plays the audio from
// there, find and replace with a preview, then one save that never
// overwrites a note changed elsewhere (main/review.ts).
import { KeyboardEvent as ReactKeyboardEvent, useEffect, useMemo, useRef, useState } from 'react'
import { previewReplace, ReviewData, shownName, speakerRows, Turn, withName } from '../../shared/transcript'
import { Icon } from './Icon'
import type { LeaveGuard } from './NoteView'
import { useDictation } from './useDictation'
import { errorText, useLeaveGuard, useSaveShortcut } from './hooks'

// 75 -> "01:15", 3725 -> "1:02:05" (as in the note).
function fmt(s: number): string {
  const t = Math.round(s)
  const h = Math.floor(t / 3600)
  const mm = String(Math.floor((t % 3600) / 60)).padStart(2, '0')
  const ss = String(t % 60).padStart(2, '0')
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`
}

// Values of the lists that are not names (a name never holds "*").
const OTHER = '*other'
const DRAG = 'text/markmill-turn'

export function ReviewPage({ jobId, onClose, guard }: { jobId: string; onClose: () => void; guard: LeaveGuard }) {
  const [data, setData] = useState<ReviewData>()
  const [error, setError] = useState('')
  // Draft texts by paragraph key; a key absent means "as in the note".
  const [draft, setDraft] = useState<Record<string, string>>({})
  // Staged like the texts until Save: speaker of one turn, turns to remove, removed turns to restore.
  const [who, setWho] = useState<Record<string, string>>({})
  const [gone, setGone] = useState<string[]>([])
  const [restores, setRestores] = useState<number[]>([])
  const [other, setOther] = useState<{ key: string; name: string } | null>(null)
  // Extracts removed from the lists (by start time, which a save does not change).
  // shortcut: forgotten when the review is closed; store it in the review data if asked.
  const [dismissed, setDismissed] = useState<number[]>([])
  const [noise, setNoise] = useState<{ key: string; start: number } | null>(null)
  const [onlyFlagged, setOnlyFlagged] = useState(false)
  const [find, setFind] = useState('')
  const [replace, setReplace] = useState('')
  const [caseSensitive, setCaseSensitive] = useState(false)
  const [wholeWord, setWholeWord] = useState(true)
  const [status, setStatus] = useState('')
  // Where the user was going when asked about unsaved changes.
  const [leaving, setLeaving] = useState<{ go: () => void } | null>(null)
  const [saving, setSaving] = useState(false)
  const audio = useRef<HTMLAudioElement>(null)

  // Shown next to the count of changes, which would otherwise hide it.
  const [micNote, setMicNote] = useState('')
  // Dictation: the words replace the turn's draft, to be read again before saving.
  const dictation = useDictation(jobId, (key, text) => setDraft((d) => ({ ...d, [key]: text })), setMicNote)

  const discard = (): void => {
    dictation.cancel()
    setMicNote('')
    setDraft({})
    setWho({})
    setGone([])
    setRestores([])
    setOther(null)
    setNoise(null)
    setLeaving(null)
  }

  const load = (): void => {
    window.markmill
      .reviewLoad(jobId)
      .then((d) => {
        setData(d)
        discard()
      })
      .catch((err: Error) => setError(errorText(err)))
  }
  useEffect(load, [jobId])

  const changes = useMemo(() => {
    if (!data) return {}
    const out: Record<string, string> = {}
    for (const p of data.paragraphs) if (draft[p.key] !== undefined && draft[p.key].trim() !== p.text) out[p.key] = draft[p.key].trim()
    return out
  }, [data, draft])
  const changeCount = new Set([...Object.keys(changes), ...Object.keys(who), ...gone]).size + restores.length

  // The turns as they will be saved, and the participants they make.
  const turns = useMemo(() => {
    const out: Record<string, Turn> = {}
    for (const [key, t] of Object.entries(data?.turns ?? {})) out[key] = who[key] === undefined ? t : withName(t, who[key], data!.voices)
    return out
  }, [data, who])
  const rows = useMemo(() => (data ? speakerRows(data.paragraphs, data.turns, turns, data.voices, new Set(gone), new Set(dismissed)) : []), [data, turns, gone, dismissed])
  const participants = [...new Set(rows.map((r) => r.name))]

  const setSpeaker = (key: string, name: string): void => {
    const base = data?.turns[key]
    if (!base) return
    const next = withName(base, name, data.voices)
    const same = next.name === base.name && shownName(next, data.voices) === shownName(base, data.voices)
    setWho(({ [key]: _, ...rest }) => (same ? rest : { ...rest, [key]: name }))
  }
  const commitOther = (): void => {
    if (other) setSpeaker(other.key, other.name)
    setOther(null)
  }
  const remove = (key: string): void => setGone((g) => [...new Set([...g, key])])
  const undo = (key: string): void => {
    setDraft(({ [key]: _, ...rest }) => rest)
    setWho(({ [key]: _, ...rest }) => rest)
    setGone((g) => g.filter((k) => k !== key))
  }

  const texts = useMemo(() => (data ? data.paragraphs.filter((p) => !gone.includes(p.key)).map((p) => ({ key: p.key, text: draft[p.key] ?? p.text })) : []), [data, draft, gone])
  const matches = useMemo(() => previewReplace(texts, find, replace, { caseSensitive, wholeWord }), [texts, find, replace, caseSensitive, wholeWord])

  const missed = (n: number): string => (n ? ` The subtitles of ${n} turn${n > 1 ? 's' : ''} were not found and are unchanged: check the .srt and .vtt files.` : '')

  // True when the corrections are on disk (in the note, or in a new note after a conflict).
  const save = async (): Promise<boolean> => {
    if (!data || !changeCount || saving || dictation.mic) return !changeCount
    setSaving(true)
    try {
      const r = await window.markmill.reviewSave(jobId, data.sha, changes, { speakers: who, remove: gone, restore: restores })
      if (r.conflict) {
        setStatus(`The note was changed in another program since it was opened, so it was not overwritten: your corrections are in a new note, "${r.path.split(/[\\/]/).pop()}".`)
      } else {
        setStatus(`Saved: ${changeCount} paragraph${changeCount > 1 ? 's' : ''} changed${r.skipped ? ` (${r.skipped} could not be placed)` : ''}.${missed(r.unmatched)}`)
        load()
      }
      return true
    } catch (err) {
      setStatus(`Not saved: ${errorText(err)}`)
      setLeaving(null)
      return false
    } finally {
      setSaving(false)
    }
  }

  useSaveShortcut(save)

  // A sample plays until its end, then stops; any other play cancels the stop.
  const stopAt = useRef<number | null>(null)
  useEffect(() => {
    const a = audio.current
    if (!a) return
    const onTime = (): void => {
      if (stopAt.current !== null && a.currentTime >= stopAt.current) {
        a.pause()
        stopAt.current = null
      }
    }
    a.addEventListener('timeupdate', onTime)
    return () => a.removeEventListener('timeupdate', onTime)
  }, [data?.media])

  const play = (start: number | null, end: number | null = null): void => {
    const a = audio.current
    if (!a || start === null) return
    stopAt.current = end
    a.currentTime = Math.max(0, start - (end === null ? 1 : 0.2)) // a second before: the paragraph's first word is heard
    a.play().catch(() => undefined)
  }

  // Speakers (meetings): names written by the user, by generic label.
  const [names, setNames] = useState<Record<string, string>>({})

  const named = Object.values(names).some((n) => n.trim())
  const applyNames = async (): Promise<void> => {
    if (!data || !named) return
    try {
      const r = await window.markmill.reviewRenameSpeakers(jobId, data.sha, names)
      setStatus(r.renamed ? `Speakers named: ${r.renamed} paragraph${r.renamed > 1 ? 's' : ''} updated in the note.${missed(r.unmatched)}` : 'Nothing to change.')
      setNames({})
      load()
    } catch (err) {
      setStatus(`Not changed: ${errorText(err)}`)
    }
  }

  // The next flagged paragraph below the one being edited (or the top of the page), played from its start.
  const nextFlagged = (): void => {
    if (!data) return
    const items = [...document.querySelectorAll<HTMLElement>('.paragraph.flagged')]
    const top = document.querySelector('.review-tools')?.getBoundingClientRect().bottom ?? 0
    const next = items.find((el) => el.getBoundingClientRect().top > top + 8) ?? items[0]
    if (!next) return
    next.scrollIntoView({ behavior: 'smooth', block: 'center' })
    next.querySelector('textarea')?.focus({ preventScroll: true })
    const key = next.dataset.key
    play(data.paragraphs.find((p) => p.key === key)?.start ?? null)
  }

  // Leaving (Back, the sidebar, closing the window) asks first, as in the Note view.
  const leave = (go: () => void): void => (changeCount ? setLeaving({ go }) : go())
  useLeaveGuard(guard, changeCount > 0, leave)

  if (error)
    return (
      <div className="review-page">
        <div className="settings-head">
          <h1>Review</h1>
          <button className="link" onClick={onClose}>
            Back
          </button>
        </div>
        <p className="error">{error}</p>
      </div>
    )
  if (!data) return <p className="muted">Loading the transcript…</p>

  const flaggedCount = data.paragraphs.filter((p) => p.flags.length).length
  const shown = onlyFlagged ? data.paragraphs.filter((p) => p.flags.length) : data.paragraphs
  return (
    <div className="review-page">
      <div className="settings-head">
        <h1>Review</h1>
        <button className="link" onClick={() => leave(onClose)}>
          Back
        </button>
      </div>
      <p className="muted review-name">
        {data.name} · {data.paragraphs.length} paragraphs{flaggedCount ? ` · ${flaggedCount} with a passage to check` : ''}{' '}
        <button className="link" onClick={() => window.markmill.openPath(data.note)}>
          Open the note
        </button>
      </p>

      <section className="card review-tools" aria-label="Player and find and replace">
        {data.media ? <audio ref={audio} src={data.media} controls preload="metadata" className="review-audio" /> : <p className="muted small">Playback is not available for this file format yet; the timestamps are still shown.</p>}
        {data.media && <p className="muted small review-hint">Click a timestamp to listen from there; Ctrl+Enter in a paragraph plays it again; Ctrl+S saves.</p>}
        <div className="options">
          <label>
            Find <input type="search" value={find} onChange={(e) => setFind(e.target.value)} aria-label="Find" />
          </label>
          <label>
            Replace with <input type="text" value={replace} onChange={(e) => setReplace(e.target.value)} aria-label="Replace with" />
          </label>
          <label>
            <input type="checkbox" checked={wholeWord} onChange={(e) => setWholeWord(e.target.checked)} /> Whole words
          </label>
          <label>
            <input type="checkbox" checked={caseSensitive} onChange={(e) => setCaseSensitive(e.target.checked)} /> Match case
          </label>
          {find && (
            <>
              <span className="muted small">
                {matches.reduce((s, m) => s + m.count, 0)} found in {matches.length} paragraph{matches.length === 1 ? '' : 's'}
              </span>
              <button disabled={!matches.length} onClick={() => setDraft((d) => ({ ...d, ...Object.fromEntries(matches.map((m) => [m.key, m.after])) }))}>
                Replace all
              </button>
            </>
          )}
          {dictation.installed && dictation.microphones.length > 0 && (
            <label>
              Microphone{' '}
              <select className="microphone" value={dictation.microphones.some((d) => d.deviceId === dictation.microphone) ? dictation.microphone : ''} onChange={(e) => dictation.choose(e.target.value)}>
                <option value="">Automatic (the one used for calls)</option>
                {dictation.microphones.map((d) => (
                  <option key={d.deviceId} value={d.deviceId}>
                    {d.label}
                  </option>
                ))}
              </select>
            </label>
          )}
          {flaggedCount > 0 && (
            <>
              <label>
                <input type="checkbox" checked={onlyFlagged} onChange={(e) => setOnlyFlagged(e.target.checked)} /> Only passages to check
              </label>
              <button onClick={nextFlagged} title="Scroll to the next passage to check and play it">
                Next passage to check
              </button>
            </>
          )}
        </div>
        {find && matches.length > 0 && (
          <details className="details small">
            <summary>Preview of the replacements</summary>
            <ul className="replace-preview">
              {matches.slice(0, 50).map((m) => (
                <li key={m.key}>
                  <span className="before">{m.before}</span>
                  <span className="after">{m.after}</span>
                </li>
              ))}
              {matches.length > 50 && <li className="muted">… and {matches.length - 50} more</li>}
            </ul>
          </details>
        )}
      </section>

      {rows.length > 0 && (
        <section className="card speakers-card" aria-labelledby="speakers-title">
          <h2 id="speakers-title">Speakers</h2>
          <p className="muted small">
            Optional: listen to each voice and write who it is; the note then shows the names instead of "Speaker 1", "Speaker 2"… A field left empty keeps the current name. A turn whose speaker you chose yourself keeps it. An extract of someone else can be moved to the right person (drag it, or "Move to…").
          </p>
          {rows.map((r) => (
            <div
              className="speaker-row"
              key={r.voice ?? `name:${r.name}`}
              data-speaker={r.name}
              onDragOver={(e) => e.dataTransfer.types.includes(DRAG) && e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault()
                const key = e.dataTransfer.getData(DRAG)
                if (key) setSpeaker(key, r.name)
              }}
            >
              <div className="speaker-label">
                <strong>{r.name}</strong>
                <span className="muted small">
                  {' '}
                  · {r.count} paragraph{r.count === 1 ? '' : 's'}
                </span>
              </div>
              <div className="speaker-samples">
                {r.samples.map((x) => (
                  <span key={x.key} className="extract" draggable onDragStart={(e) => e.dataTransfer.setData(DRAG, x.key)}>
                    <button className="sample" onClick={() => play(x.start, x.end)} disabled={!data.media} title={x.text}>
                      ▶ {fmt(x.start)} <span className="muted">« {x.text.length > 50 ? `${x.text.slice(0, 50)}…` : x.text} »</span>
                    </button>
                    {participants.length > 1 && (
                      <select className="move-to" value="" aria-label={`Move the extract at ${fmt(x.start)} to another speaker`} onChange={(e) => setSpeaker(x.key, e.target.value)}>
                        <option value="" disabled>
                          Move to…
                        </option>
                        {participants
                          .filter((n) => n !== r.name)
                          .map((n) => (
                            <option key={n}>{n}</option>
                          ))}
                      </select>
                    )}
                    <button
                      className="link remove-extract"
                      aria-label={`Remove the extract at ${fmt(x.start)} from the list`}
                      title="Remove this extract and propose another"
                      onClick={() => {
                        setDismissed((d) => [...d, x.start])
                        setNoise({ key: x.key, start: x.start })
                      }}
                    >
                      ✕
                    </button>
                  </span>
                ))}
                {r.voice === null && <span className="muted small">Added by hand: no extracts.</span>}
              </div>
              {r.voice !== null && <input type="text" className="speaker-name" placeholder="Name (optional)" value={names[r.voice] ?? ''} maxLength={60} onChange={(e) => setNames((n) => ({ ...n, [r.voice!]: e.target.value }))} aria-label={`Name of ${r.name}`} />}
            </div>
          ))}
          {noise && (
            <p className="noise small" role="status">
              Extract at {fmt(noise.start)} removed from the list. If it was only noise, its turn can be removed from the note too.{' '}
              <button
                onClick={() => {
                  remove(noise.key)
                  setNoise(null)
                }}
              >
                Remove that turn
              </button>{' '}
              <button className="link" onClick={() => setNoise(null)}>
                Keep it
              </button>
            </p>
          )}
          <div className="actions">
            {changeCount > 0 && <span className="muted small">Save your corrections first.</span>}
            <button className="primary" disabled={!named || changeCount > 0} onClick={applyNames}>
              Apply the names
            </button>
          </div>
        </section>
      )}

      {data.deleted.length > 0 && (
        <details className="card removed-turns">
          <summary>Removed turns ({data.deleted.length})</summary>
          <ul>
            {data.deleted.map((d) => {
              const restoring = restores.includes(d.n)
              return (
                <li key={d.n}>
                  <span className="small">
                    {d.clock && <span className="muted">{d.clock} </span>}
                    {d.speaker && <strong>{d.speaker} </strong>}
                    {d.text}
                  </span>
                  <button onClick={() => setRestores((b) =>(restoring ? b.filter((n) => n !== d.n) : [...b, d.n]))}>{restoring ? 'Undo' : 'Restore'}</button>
                  {restoring && <span className="pill paused">Restored on Save</span>}
                </li>
              )
            })}
          </ul>
        </details>
      )}
      <ol className="paragraphs">
        {shown.map((p) => {
          const value = draft[p.key] ?? p.text
          const changed = changes[p.key] !== undefined || who[p.key] !== undefined
          const stored = data.edits[p.key]
          const turn = turns[p.key]
          const speaker = turn ? shownName(turn, data.voices) : null
          const byHand = data.turns[p.key]?.name !== undefined
          const where = p.clock ? ` at ${p.clock}` : ''
          if (gone.includes(p.key))
            return (
              <li key={p.key} data-key={p.key} className="paragraph removed">
                <span className="muted small">
                  The turn{where}
                  {speaker ? ` by ${speaker}` : ''} will be removed when you save.
                </span>
                <button onClick={() => setGone((g) => g.filter((k) => k !== p.key))}>Undo</button>
              </li>
            )
          return (
            <li key={p.key} data-key={p.key} className={`paragraph ${p.flags.length ? 'flagged' : ''} ${changed ? 'changed' : ''}`}>
              <div className="para-head">
                {speaker &&
                  (other?.key === p.key ? (
                    <input className="speaker-other" autoFocus placeholder="Name" maxLength={60} value={other.name} aria-label={`Name of the speaker of the turn${where}`} onChange={(e) => setOther({ key: p.key, name: e.target.value })} onBlur={commitOther} onKeyDown={(e) => (e.key === 'Enter' ? commitOther() : e.key === 'Escape' && setOther(null))} />
                  ) : (
                    // The name itself is the list: click, Enter or Space opens it.
                    <select
                      className="speaker"
                      value={speaker}
                      aria-label={`Speaker of the turn${where}`}
                      onChange={(e) => (e.target.value === OTHER ? setOther({ key: p.key, name: '' }) : setSpeaker(p.key, e.target.value))}
                      onKeyDown={(e) => {
                        if (e.key !== 'Enter') return
                        e.preventDefault()
                        e.currentTarget.showPicker()
                      }}
                    >
                      {participants.map((n) => (
                        <option key={n}>{n}</option>
                      ))}
                      <option value={OTHER}>Other…</option>
                    </select>
                  ))}
                {p.clock && (
                  <button className="clock" onClick={() => play(p.start)} disabled={!data.media} title={data.media ? 'Play from here' : undefined}>
                    ▶ {p.clock}
                  </button>
                )}
                {changed && <span className="pill paused">Changed</span>}
                {!changed && (stored || byHand) && <span className="pill done">Edited</span>}
                {(stored || byHand) && (
                  <button
                    className="link small"
                    onClick={() => {
                      if (stored) setDraft((d) => ({ ...d, [p.key]: stored.original }))
                      if (byHand) setSpeaker(p.key, data.voices[data.turns[p.key].voice] ?? data.turns[p.key].voice)
                    }}
                    title={stored?.original}
                  >
                    Revert to the original
                  </button>
                )}
                {changed && (
                  <button className="link small" onClick={() => undo(p.key)}>
                    Undo
                  </button>
                )}
                {(() => {
                  const mine = dictation.mic?.key === p.key ? dictation.mic : null
                  const label = mine ? (mine.busy ? 'Transcribing…' : 'Stop') : 'Dictate'
                  return (
                    <button
                      className={`mic ${mine && !mine.busy ? 'recording' : ''}`}
                      disabled={!!dictation.unavailable || (!!dictation.mic && (!mine || mine.busy))}
                      title={dictation.unavailable || (mine ? 'Click when you have finished (Esc cancels)' : 'Say this turn again into the microphone')}
                      aria-label={`${label} the turn${where}`}
                      onClick={() => {
                        audio.current?.pause() // the speakers must not be recorded
                        dictation.toggle(p.key)
                      }}
                    >
                      <Icon name="mic" size={14} /> {label}
                    </button>
                  )
                })()}
                <button className="link small delete-turn" onClick={() => remove(p.key)} aria-label={`Delete the turn${where}${speaker ? ` by ${speaker}` : ''}`}>
                  Delete
                </button>
              </div>
              <textarea
                value={value}
                spellCheck
                aria-label={`${speaker ? `${speaker}, ` : ''}${p.clock ? `paragraph at ${p.clock}` : 'paragraph'}`}
                onChange={(e) => setDraft((d) => ({ ...d, [p.key]: e.target.value }))}
                onKeyDown={(e: ReactKeyboardEvent) => {
                  if (e.key === 'Escape') setDraft(({ [p.key]: _, ...rest }) => rest)
                  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                    e.preventDefault() // Ctrl+Enter: hear this paragraph again
                    play(p.start)
                  }
                }}
              />
              {p.flags.map((f, i) => (
                <div key={i} className="flag small">
                  {f.split('\n').map((line, j) => (
                    <div key={j}>{line.replace(/^\[!note\]\s*/, '')}</div>
                  ))}
                </div>
              ))}
            </li>
          )
        })}
      </ol>

      <div className={`save-bar ${changeCount || status || micNote || leaving ? 'visible' : ''}`} role="status">
        <span className="grow small">{leaving ? `${changeCount} unsaved change${changeCount > 1 ? 's' : ''}: save them before leaving?` : [changeCount ? `${changeCount} paragraph${changeCount > 1 ? 's' : ''} changed` : status, micNote].filter(Boolean).join(' · ')}</span>
        {leaving ? (
          <>
            <button className="primary" onClick={() => save().then((ok) => ok && leaving.go())}>
              Save and leave
            </button>
            <button
              onClick={() => {
                window.markmill.noteDirty(false) // or closing the window would ask again
                leaving.go()
              }}
            >
              Leave without saving
            </button>
            <button className="link" onClick={() => setLeaving(null)}>
              Stay
            </button>
          </>
        ) : (
          changeCount > 0 && (
            <>
              <button className="primary" onClick={save} disabled={saving || !!dictation.mic} title="Ctrl+S">
                {saving ? 'Saving…' : 'Save'}
              </button>
              <button onClick={discard}>Discard</button>
            </>
          )
        )}
      </div>
    </div>
  )
}
