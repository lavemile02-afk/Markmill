// "Find bibliographic data" on a finished PDF or EPUB note: look up a DOI,
// show what was found, and write it into the frontmatter of the text in the
// editor (unsaved: the user reviews and presses Save). Nothing is sent before
// "Look up", and nothing at all while online lookup is off in Settings.
import { FormEvent, useMemo, useState } from 'react'
import { BIBLIO_KEYS, findDois, mergeFrontmatter, normalizeDoi } from '../../shared/biblio'
import type { BiblioResult, Merge } from '../../shared/biblio'
import { useStore } from './store'
import { errorText } from './hooks'

export function BiblioPanel({ jobId, text, onApply, onClose, onOpenSettings }: { jobId: string; text: string; onApply: (text: string) => void; onClose: () => void; onOpenSettings: () => void }) {
  const on = useStore((s) => s.settings?.onlineLookup === true)
  const [candidates] = useState(() => findDois(text))
  // Several different DOIs: none is chosen for the user.
  const [doi, setDoi] = useState(candidates.length === 1 ? candidates[0] : '')
  const [result, setResult] = useState<BiblioResult>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  // Against the text as it is now: what Apply would do.
  const preview = useMemo((): { merge?: Merge; error?: string } => {
    if (!result) return {}
    try {
      return { merge: mergeFrontmatter(text, result.fields) }
    } catch (err) {
      return { error: (err as Error).message }
    }
  }, [result, text])

  const type = (value: string): void => {
    setDoi(value)
    setResult(undefined)
    setError('')
  }
  const lookUp = async (e: FormEvent): Promise<void> => {
    e.preventDefault()
    const valid = normalizeDoi(doi)
    if (!valid) return setError('This is not a DOI: it looks like 10.1234/abcd.')
    setBusy(true)
    setResult(undefined)
    setError('')
    try {
      setResult(await window.markmill.biblioLookup(jobId, valid))
    } catch (err) {
      setError(errorText(err))
    } finally {
      setBusy(false)
    }
  }
  const { merge } = preview

  return (
    <section className="biblio card" aria-label="Bibliographic data">
      <div className="biblio-head">
        <h3>Bibliographic data</h3>
        <button className="link" onClick={onClose}>
          Close
        </button>
      </div>
      {!on ? (
        <>
          <p>Online lookup is off, so nothing is sent. When on, Markmill sends only the DOI of this document to Crossref or OpenAlex, when you ask.</p>
          <button onClick={onOpenSettings}>Open Settings</button>
        </>
      ) : (
        <>
          <p className="muted small">
            {candidates.length === 0 && 'No DOI found near the start of the note: type or paste it.'}
            {candidates.length === 1 && 'DOI found in the note. Check that it is this document’s.'}
            {candidates.length > 1 && 'Several different DOIs near the start of the note: choose this document’s.'}
            {' Only the DOI is sent, to Crossref or OpenAlex.'}
          </p>
          {candidates.length > 1 && (
            <div className="biblio-candidates">
              {candidates.map((c) => (
                <button key={c} aria-pressed={doi === c} disabled={busy} onClick={() => type(c)}>
                  {c}
                </button>
              ))}
            </div>
          )}
          <form className="biblio-form" onSubmit={lookUp}>
            <input type="text" aria-label="DOI" placeholder="10.1234/abcd" value={doi} disabled={busy} spellCheck={false} onChange={(e) => type(e.target.value)} />
            <button type="submit" className="primary" disabled={busy || !doi.trim()}>
              {busy ? 'Looking up…' : 'Look up'}
            </button>
          </form>
          {(error || preview.error) && (
            <p className="error" role="alert">
              {error || preview.error}
            </p>
          )}
          {result && (
            <div role="status">
              <p className="small">
                Found by <strong>{result.source}</strong>:
              </p>
              {result.warnings.map((w) => (
                <p className="warning-text" role="alert" key={w}>
                  {w}
                </p>
              ))}
              <dl className="biblio-fields">
                {BIBLIO_KEYS.map((k) => (
                  <div key={k}>
                    <dt>{k}</dt>
                    <dd>{[result.fields[k] ?? []].flat().join('; ') || <span className="muted">unknown (left empty)</span>}</dd>
                  </div>
                ))}
              </dl>
              {merge && merge.kept.length > 0 && (
                <div className="small">
                  <p className="warning-text">Your note already says otherwise; its values are kept:</p>
                  <ul>
                    {merge.kept.map((d) => (
                      <li key={d.key}>
                        <strong>{d.key}</strong>: note has {d.current}, record has {d.found}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {merge && (
                <div className="actions">
                  <button className="primary" disabled={!merge.written.length} onClick={() => onApply(merge.text)}>
                    Apply
                  </button>
                  <span className="muted small">{merge.written.length ? `Writes ${merge.written.join(', ')} in the frontmatter; then review and Save.` : 'Nothing to add: the note already has these properties.'}</span>
                </div>
              )}
            </div>
          )}
        </>
      )}
    </section>
  )
}
