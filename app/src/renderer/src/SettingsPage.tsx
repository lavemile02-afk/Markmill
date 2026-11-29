// Settings page: what applies by default to every file of a tool (Tools),
// and to the whole app (General). Choices for one file stay in the tool's
// panel. Values are saved at once (main process, settings.json).
import { KeyboardEvent, useEffect, useState } from 'react'
import type { AppInfo, ComponentStatus, Hardware, ResourceProfile, Settings, Theme, ToolInfo } from '../../shared/types'
import { limitsFor, machineOf, MIN_MEMORY_GB, MIN_VRAM_GB, PROFILES, suggestedLimits } from '../../shared/resources'
import { UI_SCALE_MAX, UI_SCALE_MIN, UI_SCALE_STEP } from '../../shared/uiScale'
import { COHERE, PARAKEET, toolEngines } from '../../shared/engines'
import { FrontmatterProfiles } from './FrontmatterProfiles'
import { refreshStatus, saveSettings, useStore } from './store'
import { useHardware } from './hooks'

type Tab = 'general' | 'tools'

// A folder setting; without onPick, a fixed folder that can only be opened.
function Folder({ label, hint, value, empty, onPick, onClear }: { label: string; hint?: string; value?: string; empty: string; onPick?: () => void; onClear?: () => void }) {
  return (
    <div className="setting-row">
      <div className="grow">
        <div className="setting-name">{label}</div>
        {hint && <div className="muted small">{hint}</div>}
        <div className={value ? 'path' : 'muted small'}>{value ?? empty}</div>
      </div>
      <div className="actions">
        {onPick && <button onClick={onPick}>{value ? 'Change…' : 'Choose…'}</button>}
        {value && <button onClick={() => window.markmill.openPath(value)}>Open</button>}
        {value && onClear && <button onClick={onClear}>Turn off</button>}
      </div>
    </div>
  )
}

function Extension({ ext }: { ext?: ComponentStatus }) {
  if (!ext) return null
  const p = ext.progress
  return (
    <div className="setting-row">
      <div className="grow">
        <div className="setting-name">{ext.name}</div>
        <div className="muted small">{ext.description}</div>
        {!ext.installing && p?.message?.startsWith('Installation failed') && <div className="error small">{p.message}</div>}
      </div>
      <div className="actions small">
        {ext.installed ? (
          <span className="pill done">Installed</span>
        ) : !ext.supported ? (
          <span className="muted">Needs an NVIDIA graphics card</span>
        ) : ext.installing ? (
          <span className="muted">{p?.message ?? 'Installing…'}</span>
        ) : (
          <button onClick={() => window.markmill.installComponent(ext.id)}>Install ({(ext.sizeMb / 1000).toFixed(1)} GB)</button>
        )}
      </div>
    </div>
  )
}

function Toggle({ label, hint, checked, onChange }: { label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="setting-row">
      <span className="grow">
        <span className="setting-name">{label}</span>
        {hint && <span className="muted small block">{hint}</span>}
      </span>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
    </label>
  )
}

function Choice<T extends string>({ label, hint, value, options, onChange }: { label: string; hint?: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <label className="setting-row">
      <span className="grow">
        <span className="setting-name">{label}</span>
        {hint && <span className="muted small block">{hint}</span>}
      </span>
      <select value={value} onChange={(e) => onChange(e.target.value as T)}>
        {options.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
    </label>
  )
}

const PROFILE_NAME: Record<ResourceProfile, string> = { full: 'Full speed', balanced: 'Balanced', background: 'Background' }
const gb = (v: number): string => `${Number.isInteger(v) ? v : v.toFixed(1)} GB`

// A figure of the computer the user may correct (empty: the detected value).
function MachineField({ label, value, detected, onChange }: { label: string; value?: number; detected: number | null; onChange: (v?: number) => void }) {
  const [text, setText] = useState(value ? String(value) : '')
  useEffect(() => setText(value ? String(value) : ''), [value])
  const commit = (): void => {
    const v = Number.parseFloat(text.replace(',', '.'))
    onChange(Number.isFinite(v) && v > 0 && v <= 1024 ? Math.round(v * 2) / 2 : undefined)
  }
  return (
    <label className="machine-field">
      <span className="small">{label}</span>
      <span>
        <input type="text" inputMode="decimal" className="page-input" value={text} placeholder={detected ? String(Math.round(detected)) : '?'} onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && commit()} /> GB
      </span>
    </label>
  )
}

function Slider({ label, value, min, max, suggested, onChange }: { label: string; value: number; min: number; max: number; suggested: number; onChange: (v: number) => void }) {
  return (
    <label className="limit-slider">
      <span className="small">{label}</span>
      <input type="range" min={min} max={Math.max(min, max)} step={0.5} value={value} onChange={(e) => onChange(Number(e.target.value))} />
      <span className="small limit-value">
        {gb(value)}
        {value !== suggested && <span className="muted"> (suggested {gb(suggested)})</span>}
      </span>
    </label>
  )
}

// Memory budgets of the resource profiles (shared/resources.ts): suggested
// from the computer's memory, which the user may correct, or set by hand.
function MemoryLimits({ settings, hw }: { settings: Settings; hw?: Hardware }) {
  if (!hw) return null
  const m = machineOf(settings, hw)
  const custom = !!settings.limits && Object.keys(settings.limits).length > 0
  const setMachine = (patch: { ramGb?: number; vramGb?: number }): void => {
    saveSettings({ machine: { ...settings.machine, ...patch } })
  }
  const setLimit = (p: ResourceProfile, patch: { memoryGb?: number; vramGb?: number }): void => {
    saveSettings({ limits: { ...settings.limits, [p]: { ...settings.limits?.[p], ...patch } } })
  }
  return (
    <div className="memory-limits">
      <div className="setting-row">
        <div className="grow">
          <div className="setting-name">Memory limits</div>
          <div className="muted small">
            How much memory each profile may use. The suggestions follow your computer's memory: if a figure is wrong, write the right one (Task Manager &gt; Performance shows both). Over its memory limit, a conversion restarts itself from its last checkpoint to give the memory back.
          </div>
        </div>
      </div>
      <div className="machine-row">
        <MachineField label="Memory (RAM)" value={settings.machine?.ramGb} detected={hw.ramGb} onChange={(ramGb) => setMachine({ ramGb })} />
        <MachineField label="Graphics card memory" value={settings.machine?.vramGb} detected={hw.vramGb} onChange={(vramGb) => setMachine({ vramGb })} />
      </div>
      {PROFILES.map((p) => {
        const s = suggestedLimits(p, m)
        const l = limitsFor(p, settings, m)
        return (
          <div className="limit-row" key={p}>
            <div className="setting-name">{PROFILE_NAME[p]}</div>
            <Slider label="Memory" min={MIN_MEMORY_GB} value={l.memoryGb} max={m.ramGb} suggested={s.memoryGb} onChange={(memoryGb) => setLimit(p, { memoryGb })} />
            {m.vramGb !== null && l.vramGb !== null && s.vramGb !== null && <Slider label="Graphics memory" min={MIN_VRAM_GB} value={l.vramGb} max={m.vramGb} suggested={s.vramGb} onChange={(vramGb) => setLimit(p, { vramGb })} />}
          </div>
        )
      })}
      {m.vramGb === null && <p className="muted small">No graphics card memory known: conversions run on the processor, or write the card's memory above.</p>}
      {custom && (
        <div className="actions">
          <button onClick={() => saveSettings({ limits: {} })}>Use the suggested limits</button>
        </div>
      )}
    </div>
  )
}

// For bug reports: versions, hardware and the end of the log, without
// personal paths or file names (built and copied by the main process).
function DiagnosticButton() {
  const [copied, setCopied] = useState(false)
  return (
    <button
      title="Copies versions, hardware, installed engines and the end of the log, without your folders or file names, for a bug report."
      onClick={async () => {
        await window.markmill.copyDiagnostic()
        setCopied(true)
        setTimeout(() => setCopied(false), 2500)
      }}
    >
      {copied ? 'Copied' : 'Copy diagnostic info'}
    </button>
  )
}

function General({ settings, info }: { settings: Settings; info?: AppInfo }) {
  const hw = useHardware()
  return (
    <>
      <section className="card" aria-labelledby="s-appearance">
        <h2 id="s-appearance">Appearance</h2>
        <Choice<Theme> label="Theme" value={settings.theme ?? 'system'} options={[['system', 'Same as Windows'], ['light', 'Light'], ['dark', 'Dark']]} onChange={(theme) => saveSettings({ theme })} />
        <div className="setting-row">
          <div className="grow">
            <div className="setting-name">Interface size</div>
            <div className="muted small">Also Ctrl + plus, Ctrl + minus and Ctrl + 0.</div>
          </div>
          <div className="actions">
            <input type="range" aria-label="Interface size" min={UI_SCALE_MIN} max={UI_SCALE_MAX} step={UI_SCALE_STEP} value={settings.uiScale ?? 1} onChange={(e) => saveSettings({ uiScale: Number(e.target.value) })} />
            <span className="small">{Math.round((settings.uiScale ?? 1) * 100)} %</span>
            <button disabled={(settings.uiScale ?? 1) === 1} onClick={() => saveSettings({ uiScale: 1 })}>Reset</button>
          </div>
        </div>
      </section>
      <section className="card" aria-labelledby="s-running">
        <h2 id="s-running">While converting</h2>
        <Choice<ResourceProfile>
          label="Default resources"
          hint="For tools where you have not chosen. Full speed: fastest. Balanced: leaves some room. Background: the computer stays responsive, about half as fast."
          value={settings.defaultProfile ?? 'balanced'}
          options={[['full', 'Full speed'], ['balanced', 'Balanced'], ['background', 'Background']]}
          onChange={(defaultProfile) => saveSettings({ defaultProfile })}
        />
        <MemoryLimits settings={settings} hw={hw} />
        <Toggle label="Keep the computer awake" hint="While a file is converted; the screen may still turn off." checked={settings.preventSleep} onChange={(preventSleep) => saveSettings({ preventSleep })} />
        <Toggle label="Notifications" hint="When a file is done or fails while Markmill is in the background." checked={settings.notify !== false} onChange={(notify) => saveSettings({ notify })} />
      </section>
      <section className="card" aria-labelledby="s-biblio">
        <h2 id="s-biblio">Bibliographic data</h2>
        <Toggle label="Online lookup" hint="Off: no request is ever made. On: “Find bibliographic data” in a PDF or EPUB note sends the DOI, and only the DOI, to Crossref (or OpenAlex) when you ask." checked={settings.onlineLookup === true} onChange={(onlineLookup) => saveSettings({ onlineLookup })} />
      </section>
      <section className="card" aria-labelledby="s-storage">
        <h2 id="s-storage">Storage</h2>
        <p className="muted small">Engines and models (several GB) are kept here. Moving them elsewhere is planned; for now, this folder is fixed.</p>
        {info && (
          <>
            <Folder label="Markmill data" value={info.dataDir} empty="" />
            <Folder label="Models" value={info.modelsDir} empty="" />
          </>
        )}
      </section>
      <section className="card" aria-labelledby="s-help">
        <h2 id="s-help">Help and diagnostic</h2>
        <div className="setting-row">
          <span className="grow muted small">For a bug report: versions, hardware and the end of the log, without your folders or file names.</span>
          <DiagnosticButton />
        </div>
        {info && <Folder label="Log files" value={info.logsDir} empty="" />}
      </section>
      <section className="card" aria-labelledby="s-about">
        <h2 id="s-about">About</h2>
        <p>
          Markmill {info?.version} (preview). Everything runs on this computer: no file leaves it. Only if you turn on the online lookup of bibliographic data is a DOI sent.
        </p>
        <p className="muted small">Speech models: Cohere Transcribe by Cohere (Apache-2.0); optional Parakeet TDT 0.6B v3 by NVIDIA, licensed CC-BY-4.0; speakers: pyannote Community-1 by pyannote, licensed CC-BY-4.0. PDF engine: Docling (IBM, MIT). Progress animations: thinking-orbs (MIT).</p>
        <button onClick={() => window.markmill.openLicenses()}>Licenses and credits</button>
      </section>
    </>
  )
}

function Tools({ settings, tools, statuses }: { settings: Settings; tools: ToolInfo[]; statuses: Record<string, ComponentStatus> }) {
  const pick = async (key: 'outputDirs' | 'inputDirs' | 'moveDone', tool: ToolInfo['id']): Promise<void> => {
    const dir = await window.markmill.pickFolder(key === 'outputDirs' ? 'output' : 'other')
    if (dir) saveSettings({ [key]: { [tool]: dir } })
  }
  const installed = (id: string): boolean => !!statuses[id]?.installed
  return (
    <>
      <section className="card" aria-labelledby="s-all">
        <h2 id="s-all">All tools</h2>
        <FrontmatterProfiles settings={settings} />
      </section>
      {tools.map((t) => (
          <section className="card" key={t.id} aria-labelledby={`s-${t.id}`}>
            <h2 id={`s-${t.id}`}>{t.name}</h2>
            <Folder label="Notes are written to" value={settings.outputDirs[t.id]} empty="Not chosen yet (an Obsidian vault folder, for example)" onPick={() => pick('outputDirs', t.id)} />
            <Folder label="Add files from" value={settings.inputDirs?.[t.id]} empty="The last folder used" onPick={() => pick('inputDirs', t.id)} />
            <Folder
              label="Move converted files to"
              hint="After a successful conversion, the source file is moved there (never overwritten); a failed file stays where it is."
              value={settings.moveDone?.[t.id]}
              empty="Off: source files stay where they are"
              onPick={() => pick('moveDone', t.id)}
              onClear={() => saveSettings({ moveDone: { [t.id]: '' } })}
            />
            {t.id === 'pdf' && (
              <>
                <Folder
                  label="Pictures are saved to"
                  hint="Inside your Obsidian vault, so that the notes show them. Each note gets a '<note> images' folder there; links in the notes use the picture name only."
                  value={settings.imagesDir || undefined}
                  empty="Next to each note"
                  onPick={async () => {
                    const dir = await window.markmill.pickFolder('images')
                    if (dir) saveSettings({ imagesDir: dir })
                  }}
                  onClear={() => saveSettings({ imagesDir: '' })}
                />
                <Choice
                  label="High-quality OCR engine"
                  hint="Reads scanned pages in High quality. PaddleOCR-VL was the most accurate in our tests."
                  value={settings.hqEngine ?? 'pdf-paddleocr-vl'}
                  options={[
                    ['pdf-paddleocr-vl', `PaddleOCR-VL${installed('pdf-paddleocr-vl') ? '' : ' (not installed)'}`],
                    ['pdf-unlimited-ocr', `Unlimited-OCR${installed('pdf-unlimited-ocr') ? '' : ' (not installed)'}`]
                  ]}
                  onChange={(hqEngine) => saveSettings({ hqEngine })}
                />
                {(t.extensions ?? []).map((id) => (
                  <Extension key={id} ext={statuses[id]} />
                ))}
              </>
            )}
            {t.id === 'audio' && (
              <>
                {installed(COHERE) && installed(PARAKEET) && (
                  <Choice<NonNullable<Settings['audioEngine']>>
                    label="Speech engine"
                    hint="Cohere Transcribe: the most accurate in our tests; you choose the language of each recording. Parakeet: lighter, detects the language itself, works on any graphics card."
                    value={settings.audioEngine ?? COHERE}
                    options={[
                      [COHERE, 'Cohere Transcribe'],
                      [PARAKEET, 'Parakeet']
                    ]}
                    onChange={(audioEngine) => saveSettings({ audioEngine })}
                  />
                )}
                {toolEngines(t).map((id) => (
                  <Extension key={id} ext={statuses[id]} />
                ))}
                <Toggle
                  label="Second opinion on doubtful passages (Parakeet)"
                  hint="With Parakeet, passages that may be in another language are transcribed again by a second model, and both versions are shown. Needs the extension below."
                  checked={settings.secondOpinion !== false}
                  onChange={(secondOpinion) => saveSettings({ secondOpinion })}
                />
                {(t.extensions ?? []).map((id) => (
                  <Extension key={id} ext={statuses[id]} />
                ))}
              </>
            )}
          </section>
        ))}
    </>
  )
}

export function SettingsPage({ tools, onClose }: { tools: ToolInfo[]; onClose: () => void }) {
  const settings = useStore((s) => s.settings)
  const statuses = useStore((s) => s.statuses)
  const [tab, setTab] = useState<Tab>(() => {
    try {
      return localStorage.getItem('settings-tab') === 'tools' ? 'tools' : 'general'
    } catch {
      return 'general'
    }
  })
  const [info, setInfo] = useState<AppInfo>()
  useEffect(() => {
    window.markmill.appInfo().then(setInfo)
    for (const id of tools.flatMap((t) => [...toolEngines(t), ...(t.extensions ?? [])])) refreshStatus(id)
  }, [tools])
  useEffect(() => {
    try {
      localStorage.setItem('settings-tab', tab)
    } catch {
      // per-viewer convenience only
    }
  }, [tab])
  // Arrow keys move between tabs (WAI-ARIA tabs pattern).
  const onKey = (e: KeyboardEvent): void => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      const next: Tab = tab === 'general' ? 'tools' : 'general'
      setTab(next)
      document.getElementById(`tab-${next}`)?.focus()
    }
  }
  if (!settings) return null
  return (
    <div className="settings-page">
      <div className="settings-head">
        <h1>Settings</h1>
        <button className="link" onClick={onClose}>
          Back
        </button>
      </div>
      <div className="tabs" role="tablist" aria-label="Settings" onKeyDown={onKey}>
        {(['general', 'tools'] as Tab[]).map((t) => (
          <button key={t} id={`tab-${t}`} role="tab" aria-selected={tab === t} aria-controls={`panel-${t}`} tabIndex={tab === t ? 0 : -1} className={tab === t ? 'active' : ''} onClick={() => setTab(t)}>
            {t === 'general' ? 'General' : 'Tools'}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`} className="settings-panel">
        {tab === 'general' ? <General settings={settings} info={info} /> : <Tools settings={settings} tools={tools} statuses={statuses} />}
      </div>
    </div>
  )
}
