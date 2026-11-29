// The audio choices of the next files added (tool panel, "Conversion").
import { COHERE_LANGUAGES, cohereLanguage, PARAKEET, toolEngines } from '../../shared/engines'
import type { AudioLanguage, ComponentStatus, Settings, ToolInfo } from '../../shared/types'
import { ExtensionNote } from './ExtensionNote'
import { useHardware } from './hooks'
import { useStore } from './store'

// Audio options depend on the engine (shared/engines.ts): Cohere needs the
// language of the recording; Parakeet detects it (no choice shown) and is the
// only one with the second opinion.
// Speakers of the next files added (kept on each job): one, or several (meeting, interview) with their number if known.
export interface SpeakersDraft {
  several: boolean
  count: string // "" = guessed
}

export function speakersOf(d: SpeakersDraft): { speakers?: number | 'auto'; error?: string } {
  if (!d.several) return {}
  if (!d.count.trim()) return { speakers: 'auto' }
  const n = Number(d.count)
  return Number.isInteger(n) && n >= 2 && n <= 20 ? { speakers: n } : { error: 'Number of people: a whole number from 2 to 20, or empty to let Markmill guess.' }
}

function SpeakersOption({ draft, onDraft, ext }: { draft: SpeakersDraft; onDraft: (d: SpeakersDraft) => void; ext?: ComponentStatus }) {
  return (
    <>
      <label title="Several speakers: each paragraph of the note says who speaks (Speaker 1, Speaker 2…). Needs the speakers extension.">
        Speakers{' '}
        <select value={draft.several ? 'several' : 'one'} onChange={(e) => onDraft({ ...draft, several: e.target.value === 'several' })}>
          <option value="one">One (lecture, voice note)</option>
          <option value="several">Several (meeting, interview)</option>
        </select>
      </label>
      {draft.several && (
        <label title="Giving the number makes the speakers more accurate. Empty: guessed.">
          Number of people{' '}
          <input className="page-input" type="number" min={2} max={20} inputMode="numeric" placeholder="guess" value={draft.count} onChange={(e) => onDraft({ ...draft, count: e.target.value })} aria-label="Number of people" />
        </label>
      )}
      {draft.several && ext && <ExtensionNote ext={ext} />}
      {/* CC-BY-4.0 requires a visible attribution (THIRD_PARTY_LICENSES.md). */}
      {draft.several && ext?.installed && <small className="muted">Speakers: pyannote Community-1 by pyannote, licensed CC-BY-4.0.</small>}
    </>
  )
}

export function AudioOptions({ tool, settings, onSettings, extensions, engine, speakers, onSpeakers, onOpenSettings }: { tool: ToolInfo; settings: Settings; onSettings: (p: Partial<Settings>) => void; extensions: ComponentStatus[]; engine?: ComponentStatus; speakers: SpeakersDraft; onSpeakers: (d: SpeakersDraft) => void; onOpenSettings?: () => void }) {
  const parakeet = engine?.id === PARAKEET
  const diarization = extensions.find((x) => x.id === 'audio-diarization')
  return (
    <>
      <SpeakersOption draft={speakers} onDraft={onSpeakers} ext={diarization} />
      {parakeet ? (
        <span className="muted small">Language detected by Parakeet</span>
      ) : (
        <label title="The language spoken in the recording. Cohere Transcribe does not detect it: a wrong choice gives a wrong or translated text.">
          Language{' '}
          <select value={cohereLanguage(settings.language, navigator.language)} onChange={(e) => onSettings({ language: e.target.value as AudioLanguage })}>
            {COHERE_LANGUAGES.map(([v, label]) => (
              <option key={v} value={v}>
                {label}
              </option>
            ))}
          </select>
        </label>
      )}
      <label>
        <input type="checkbox" checked={settings.timestamps} onChange={(e) => onSettings({ timestamps: e.target.checked })} /> Timestamps
      </label>
      <label>
        <input type="checkbox" checked={settings.srt} onChange={(e) => onSettings({ srt: e.target.checked })} /> Subtitles (.srt)
      </label>
      <label title="WebVTT subtitles, for web players and video sites">
        <input type="checkbox" checked={settings.vtt ?? false} onChange={(e) => onSettings({ vtt: e.target.checked })} /> Subtitles (.vtt)
      </label>
      {parakeet &&
        extensions
          .filter((ext) => ext.id === 'audio-faster-whisper')
          .map((ext) => <ExtensionNote key={ext.id} ext={ext} used={settings.secondOpinion !== false} />)}
      {/* Parakeet: CC-BY-4.0 requires a visible attribution (THIRD_PARTY_LICENSES.md), so it stays outside the drawer. */}
      <small className="muted">Speech model: {modelLine(parakeet)}.</small>
      <AudioDetails tool={tool} settings={settings} onSettings={onSettings} extensions={extensions} engine={engine} onOpenSettings={onOpenSettings} />
    </>
  )
}

const modelLine = (parakeet: boolean): string => (parakeet ? 'Parakeet TDT 0.6B v3 by NVIDIA, licensed CC-BY-4.0' : 'Cohere Transcribe by Cohere, licensed Apache-2.0')

const ENGINE_NAME: Record<string, string> = { 'audio-cohere': 'Cohere Transcribe', 'audio-parakeet': 'Parakeet' }

// The collapsed "Details" drawer: the speech engine (the same setting as in Settings › Tools) and what will run.
function AudioDetails({ tool, settings, onSettings, extensions, engine, onOpenSettings }: { tool: ToolInfo; settings: Settings; onSettings: (p: Partial<Settings>) => void; extensions: ComponentStatus[]; engine?: ComponentStatus; onOpenSettings?: () => void }) {
  const statuses = useStore((s) => s.statuses)
  const nvidia = useHardware()?.nvidia ?? true
  const parakeet = engine?.id === PARAKEET
  const installedEngines = toolEngines(tool).filter((id) => statuses[id]?.installed)
  const ext = (id: string): ComponentStatus | undefined => extensions.find((x) => x.id === id)
  const secondOpinion = !parakeet ? 'only with Parakeet' : !ext('audio-faster-whisper')?.installed ? 'not installed' : settings.secondOpinion === false ? 'off' : 'on'
  const row = (label: string, value: string) => (
    <div className="small">
      <span className="muted">{label}:</span> {value}
    </div>
  )
  return (
    <details className="log">
      <summary>Details</summary>
      {installedEngines.length > 1 ? (
        <label>
          Speech engine{' '}
          <select value={engine?.id} onChange={(e) => onSettings({ audioEngine: e.target.value as NonNullable<Settings['audioEngine']> })}>
            {installedEngines.map((id) => (
              <option key={id} value={id}>
                {ENGINE_NAME[id] ?? id}
              </option>
            ))}
          </select>
        </label>
      ) : (
        row('Speech engine', ENGINE_NAME[engine?.id ?? ''] ?? '')
      )}
      {row('Model', modelLine(parakeet))}
      {row('Language', parakeet ? 'detected by the model' : (COHERE_LANGUAGES.find(([c]) => c === cohereLanguage(settings.language, navigator.language))?.[1] ?? ''))}
      {/* Cohere runs on the processor without an NVIDIA card; Parakeet works on any graphics card (Settings hint). */}
      {row('Runs on', parakeet ? 'the graphics card, or the processor' : nvidia ? 'NVIDIA graphics card' : 'processor (slower)')}
      {row('Several speakers extension', ext('audio-diarization')?.installed ? 'installed' : 'not installed')}
      {row('Second opinion (faster-whisper)', secondOpinion)}
      {onOpenSettings && installedEngines.length < toolEngines(tool).length && (
        <div className="small">
          <button onClick={onOpenSettings}>Install another engine in Settings › Tools</button>
        </div>
      )}
    </details>
  )
}
