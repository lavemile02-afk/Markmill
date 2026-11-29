// The PDF choices of the next files added (tool panel, "Conversion").
import { useState } from 'react'
import { EQUATION_MODES, EQUATION_READER, EquationMode, equationMode } from '../../shared/equations'
import { IMAGE_LINK_FORMATS, ImageLinkFormat, linkPreview, templateError } from '../../shared/imageLinks'
import type { RangeDraft } from '../../shared/pageRange'
import type { ComponentStatus, Settings } from '../../shared/types'
import { ExtensionNote } from './ExtensionNote'
import { useHardware } from './hooks'

// The high-quality OCR engine a job will use: the chosen one if installed,
// otherwise the first installed (PaddleOCR-VL first), as the engine decides.
function chosenHq(settings: Settings, extensions: ComponentStatus[]): string | undefined {
  const installed = extensions.filter((x) => x.installed).map((x) => x.id)
  return [settings.hqEngine, 'pdf-paddleocr-vl', 'pdf-unlimited-ocr'].find((id) => id && installed.includes(id))
}

const EQUATION_LABEL: Record<EquationMode, string> = {
  image: 'Picture',
  'image+latex': 'Picture + LaTeX (verify)',
  latex: 'LaTeX + picture (folded)'
}

// How equations are written: a picture cut from the page is always right; the
// LaTeX read by a model can be wrong (shared/equations.ts).
function EquationSetting({ settings, onSettings, nvidia, reader }: { settings: Settings; onSettings: (p: Partial<Settings>) => void; nvidia: boolean; reader: boolean }) {
  const chosen = settings.equations ?? ''
  const auto = equationMode({ ...settings, equations: undefined }, nvidia, reader)
  const mode = equationMode(settings, nvidia, reader)
  return (
    <label title="Picture: the equation cut from the page, exact and fast. LaTeX: editable and searchable, read by a model that sometimes gets a subscript wrong; the picture stays in the note to check it.">
      Equations{' '}
      <select value={chosen} onChange={(e) => onSettings({ equations: (e.target.value || null) as EquationMode | null })}>
        <option value="">Automatic ({EQUATION_LABEL[auto].replace(' (verify)', '')})</option>
        {EQUATION_MODES.map((m) => (
          <option key={m} value={m}>
            {EQUATION_LABEL[m]}
          </option>
        ))}
      </select>
      {!nvidia && !reader && mode !== 'image' && <span className="warning-text"> (no NVIDIA graphics card: about 30 s per equation for the LaTeX)</span>}
    </label>
  )
}

// How notes link their pictures: Obsidian's ![[name]] by default; Markdown for
// other applications; or a template, checked before it is saved.
function ImageLinkSetting({ settings, onSettings }: { settings: Settings; onSettings: (p: Partial<Settings>) => void }) {
  const format = settings.imageLinks ?? 'obsidian'
  const [draft, setDraft] = useState(settings.imageLinkTemplate || '![{alt}]({folder}/{name})')
  const error = format === 'custom' ? templateError(draft) : null
  const saved = settings.imageLinkTemplate ?? ''
  return (
    <>
      <label title="Obsidian finds a picture by its name anywhere in the vault. Other applications need standard Markdown, with the path if they do not search by name.">
        Picture links{' '}
        <select value={format} onChange={(e) => onSettings({ imageLinks: e.target.value as ImageLinkFormat, ...(e.target.value === 'custom' && !templateError(draft) ? { imageLinkTemplate: draft } : {}) })}>
          {IMAGE_LINK_FORMATS.map((f) => (
            <option key={f.id} value={f.id}>
              {f.label}
            </option>
          ))}
        </select>
      </label>
      {format === 'custom' && (
        <label title="Variables: {name} picture file, {folder} pictures folder, {alt} alternative text, {path} path from the note to the picture, {page} page number.">
          Template{' '}
          <input className="template-input" value={draft} onChange={(e) => setDraft(e.target.value)} aria-invalid={!!error} aria-label="Picture link template" spellCheck={false} />{' '}
          <button disabled={!!error || draft === saved} onClick={() => onSettings({ imageLinkTemplate: draft })}>
            Save
          </button>
        </label>
      )}
      {error ? (
        <span className="error small">{error}</span>
      ) : (
        <span className="muted small">
          Preview: <code>{linkPreview(format, format === 'custom' ? draft : undefined, !!settings.imagesDir)}</code>
          {format === 'custom' && draft !== saved && ' (not saved yet)'}
          {format === 'custom' && /\]\(\{(name|path|folder)\}/.test(draft) && ' · names have spaces: wrap the link in <…>'}
        </span>
      )}
    </>
  )
}

export function PdfOptions({ settings, onSettings, extensions, range, onRange }: { settings: Settings; onSettings: (p: Partial<Settings>) => void; extensions: ComponentStatus[]; range: RangeDraft; onRange: (r: RangeDraft) => void }) {
  const nvidia = useHardware()?.nvidia ?? true
  // Installed with the high-quality extension, the equation reader replaces Docling's formula model.
  const reader = extensions.some((x) => x.id === EQUATION_READER && x.installed)
  return (
    <>
      <label>
        <input type="checkbox" checked={settings.quality === 'high'} onChange={(e) => onSettings({ quality: e.target.checked ? 'high' : 'fast', formulasQuality: undefined, scansQuality: undefined })} /> High quality
        <span className="muted"> (slower: equations, scanned pages)</span>
      </label>
      {(settings.scansQuality ?? settings.quality) === 'high' &&
        (() => {
          // One quiet line once an engine is installed; the offer to install only when none is.
          const chosen = extensions.find((x) => x.id === chosenHq(settings, extensions))
          if (chosen) return <div className="extension-line muted small">Scanned pages read by {chosen.name.replace(/^High-quality OCR extension \((.*)\)$/, '$1')} · change in Settings › Tools</div>
          return extensions.map((ext) => <ExtensionNote key={ext.id} ext={ext} />)
        })()}
      <details className="advanced small">
        <summary>Advanced</summary>
        <label hidden={reader || equationMode(settings, nvidia) === 'image'}>
          LaTeX of equations{' '}
          <select value={settings.formulasQuality ?? settings.quality} onChange={(e) => onSettings({ formulasQuality: e.target.value as Settings['quality'] })}>
            <option value="fast">Fast (float16)</option>
            <option value="high">Precise (bfloat16, slower)</option>
          </select>
        </label>
        <label>
          Scanned pages{' '}
          <select value={settings.scansQuality ?? settings.quality} onChange={(e) => onSettings({ scansQuality: e.target.value as Settings['quality'] })}>
            <option value="fast">Built-in OCR (fast)</option>
            <option value="high">High-quality OCR extension (slow)</option>
          </select>
        </label>
        <label title="For the files you add next; empty: all pages. A book's chapter, or pages to convert again.">
          Only pages{' '}
          <input className="page-input" type="number" min={1} inputMode="numeric" placeholder="first" value={range.first} onChange={(e) => onRange({ ...range, first: e.target.value })} aria-label="First page" /> to{' '}
          <input className="page-input" type="number" min={1} inputMode="numeric" placeholder="last" value={range.last} onChange={(e) => onRange({ ...range, last: e.target.value })} aria-label="Last page" />
        </label>
        <label title="Footers and notices a publisher prints on every page (“Downloaded from … on [date]”), read as text. Page numbers, running titles and short lines are kept; the lines removed are listed in the file's Details.">
          <input type="checkbox" checked={settings.removeRepeated !== false} onChange={(e) => onSettings({ removeRepeated: e.target.checked })} /> Remove lines repeated on every page
        </label>
        <span className="muted small">High-quality OCR engine: see Settings › Tools.</span>
      </details>
      {(range.first || range.last) && <div className="extension-line warning-text">Only pages {range.first || '1'} to {range.last || 'the end'} of the next files added.</div>}
      <EquationSetting settings={settings} onSettings={onSettings} nvidia={nvidia} reader={reader} />
      <label>
        <input type="checkbox" checked={settings.images} onChange={(e) => onSettings({ images: e.target.checked })} /> Save the pictures
      </label>
      {settings.images && <ImageLinkSetting settings={settings} onSettings={onSettings} />}
      <label title="Books and long reports: one note per chapter, cut at the PDF's top-level bookmarks, plus an index note. Without bookmarks, one note as usual.">
        <input type="checkbox" checked={settings.splitChapters ?? false} onChange={(e) => onSettings({ splitChapters: e.target.checked })} /> One note per chapter
      </label>
    </>
  )
}
