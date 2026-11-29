// One tool's page: folders, choices, the drop zone and its files.
import { DragEvent, useEffect, useRef, useState } from 'react'
import { parseRange, RangeDraft } from '../../shared/pageRange'
import type { ComponentStatus, Job, ResourceProfile, Settings, ToolInfo } from '../../shared/types'
import { AudioOptions, SpeakersDraft, speakersOf } from './AudioOptions'
import { FileList } from './FileList'
import { FrontmatterChoice } from './FrontmatterProfiles'
import { errorText } from './hooks'
import { Icon } from './Icon'
import { PdfOptions } from './PdfOptions'
import { Timer } from './Timer'

const NOUN: Record<ToolInfo['id'], string> = { pdf: 'PDF or EPUB files', audio: 'audio or video files' }

export function ToolPanel({ tool, settings, onSettings, jobs, extensions, engine, onReview, onOpenNote, onOpenSettings }: { tool: ToolInfo; settings: Settings; onSettings: (p: Partial<Settings>) => Promise<void> | void; jobs: Job[]; extensions: ComponentStatus[]; engine?: ComponentStatus; onReview?: (jobId: string) => void; onOpenNote?: (jobId: string) => void; onOpenSettings?: () => void }) {
  const [over, setOver] = useState(false)
  const [error, setError] = useState('')
  const [range, setRange] = useState<RangeDraft>({ first: '', last: '' })
  const speakers: SpeakersDraft = settings.speakers ?? { several: false, count: '' }
  const setSpeakers = (d: SpeakersDraft): void => void onSettings({ speakers: d })
  const out = settings.outputDirs[tool.id]
  // No output folder yet: ask for it first, rather than refusing the files after they were picked.
  const chosenOut = useRef<string | null>(null)
  // The add was refused for lack of a folder: say so, highlight the row for a few seconds.
  const [noFolder, setNoFolder] = useState(false)
  const [attention, setAttention] = useState(false)
  const outputRow = useRef<HTMLElement>(null)
  const warnOutput = (): void => {
    setNoFolder(true)
    setAttention(true)
    setTimeout(() => setAttention(false), 3000)
    outputRow.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }
  const ensureOutput = async (): Promise<boolean> => {
    if (out || chosenOut.current) return true
    const dir = await window.markmill.pickFolder('output')
    if (!dir) {
      warnOutput()
      return false
    }
    chosenOut.current = dir // this render's `out` is still empty
    await onSettings({ outputDirs: { [tool.id]: dir } })
    return true
  }

  const add = async (files: string[]): Promise<void> => {
    setError('')
    const r = tool.id === 'pdf' ? parseRange(range) : { pages: null }
    const sp = tool.id === 'audio' ? speakersOf(speakers) : {}
    const diarization = extensions.find((x) => x.id === 'audio-diarization')
    const why = r.error ?? sp.error ?? (sp.speakers && !diarization?.installed ? 'Several speakers need the speakers extension: install it first (below the Speakers choice).' : undefined)
    if (why) {
      setError(why)
      return
    }
    if (!files.length || !(await ensureOutput())) return
    try {
      await window.markmill.addJobs(tool.id, files, r.pages ?? undefined, sp.speakers)
      if (r.pages) setRange({ first: '', last: '' }) // a range is for these files only
    } catch (err) {
      setError(errorText(err))
    }
  }
  const pick = async (): Promise<void> => {
    if (await ensureOutput()) await add(await window.markmill.pickFiles(tool.id))
  }

  // Ctrl+O: add files, as in most desktop apps.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'o') {
        e.preventDefault()
        pick()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const onDrop = (e: DragEvent): void => {
    e.preventDefault()
    setOver(false)
    add(Array.from(e.dataTransfer.files).map((f) => window.markmill.pathForFile(f)))
  }

  const chooseOutput = async (): Promise<void> => {
    const dir = await window.markmill.pickFolder('output')
    if (dir) onSettings({ outputDirs: { [tool.id]: dir } })
  }

  return (
    <>
      <section ref={outputRow} className={`card row output-line ${out ? '' : 'needed'} ${attention && !out ? 'attention' : ''}`} aria-label="Output folder">
        <div className="grow">
          <span className="label">Notes go to</span> <span className={out ? 'path' : 'muted'}>{out ?? 'no folder chosen yet (an Obsidian vault folder, for example)'}</span>
        </div>
        <div className="actions">
          <button className={out ? '' : 'primary'} onClick={chooseOutput}>{out ? 'Change…' : 'Choose a folder…'}</button>
          {out && <button onClick={() => window.markmill.openPath(out)}>Open</button>}
        </div>
      </section>
      {noFolder && !out && (
        <p className="error small" role="alert">
          Choose an output folder before adding files.
        </p>
      )}

      {tool.id === 'pdf' && (
        <section className="card row output-line" aria-label="Pictures folder">
          <div className="grow">
            <span className="label">Images go to</span> <span className={settings.imagesDir ? 'path' : 'muted'}>{settings.imagesDir || 'the "<note> images" folder next to each note'}</span>
          </div>
          <div className="actions">
            <button
              onClick={async () => {
                const dir = await window.markmill.pickFolder('images')
                if (dir) onSettings({ imagesDir: dir })
              }}
            >
              Choose…
            </button>
            {settings.imagesDir && <button onClick={() => onSettings({ imagesDir: '' })}>Next to notes</button>}
          </div>
        </section>
      )}

      <div className="settings-grid">
      <section className="card">
        <div className="label">Conversion</div>
        <div className="options">
          <FrontmatterChoice tool={tool.id} settings={settings} onSettings={onSettings} />
          {tool.id === 'pdf' ? <PdfOptions settings={settings} onSettings={onSettings} extensions={extensions} range={range} onRange={setRange} /> : <AudioOptions tool={tool} settings={settings} onSettings={onSettings} extensions={extensions} engine={engine} speakers={speakers} onSpeakers={setSpeakers} onOpenSettings={onOpenSettings} />}
        </div>
      </section>

      <section className="card">
        <div className="label">While converting</div>
        <div className="options">
          <label title="How much of the computer a conversion may use. Full speed: fastest. Balanced: leaves some room. Background: the computer stays responsive, about half as fast. Applies at once, also to a running conversion.">
            Resources{' '}
            <select value={settings.profiles?.[tool.id] ?? settings.defaultProfile ?? 'balanced'} onChange={(e) => onSettings({ profiles: { ...settings.profiles, [tool.id]: e.target.value as ResourceProfile } })}>
              <option value="full">Full speed</option>
              <option value="balanced">Balanced</option>
              <option value="background">Background</option>
            </select>
          </label>
          <Timer settings={settings} onSettings={onSettings} />
        </div>
      </section>
      </div>

      <div
        className={`dropzone ${over ? 'over' : ''} ${jobs.length ? 'compact' : ''}`}
        onDragOver={(e) => {
          e.preventDefault()
          setOver(true)
        }}
        onDragLeave={() => setOver(false)}
        onDrop={onDrop}
      >
        <div className="drop-icon" aria-hidden>
          <Icon name="upload" size={jobs.length ? 18 : 26} />
        </div>
        <p>
          Drop {NOUN[tool.id]} here, or
        </p>
        <div className="actions center">
          <button className="primary" onClick={pick}>
            Add {NOUN[tool.id]}…
          </button>
          <button
            onClick={async () => {
              if (!(await ensureOutput())) return
              const dir = await window.markmill.pickFolder('input')
              if (dir) add([dir])
            }}
            title="Add every file of this type in a folder and its sub-folders"
          >
            Add a folder…
          </button>
        </div>
        <p className="muted small hint">Ctrl+O · added files wait until you press Start · one file at a time, in order</p>
        {error && <p className="error">{error}</p>}
      </div>

      <FileList jobs={jobs} settings={settings} onReview={onReview} onOpenNote={onOpenNote} />
    </>
  )
}
