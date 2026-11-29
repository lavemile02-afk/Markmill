import type { ReviewData, SaveResult, TurnChanges } from './transcript'
import type { EquationMode } from './equations'
import type { ImageLinkFormat } from './imageLinks'
import type { Profile } from './frontmatter'
import type { BiblioResult } from './biblio'
// Types shared by the main process, the preload bridge and the renderer.

export type ToolId = 'pdf' | 'audio'

export interface ToolInfo {
  id: ToolId
  name: string
  description: string
  inputExtensions: string[]
  component: string
  // Other engines that can run this tool instead of `component` (installed apart; shared/engines.ts).
  engines?: string[]
  // Optional engine components that improve this tool (installed apart).
  extensions?: string[]
}

// Time estimate shown when a file is added (seconds).
export interface Estimate {
  fast: number
  high?: number
  // High quality per OCR engine (seconds), when several are installed.
  highBy?: Record<string, number>
  detail: string
  unreadable?: boolean
}

export type JobStatus = 'queued' | 'running' | 'stopping' | 'paused' | 'done' | 'failed' | 'cancelled'

export interface Job {
  id: string
  tool: ToolId
  input: string
  outputDir: string
  status: JobStatus
  done: number
  total: number
  message: string
  output?: string
  error?: string
  report?: Record<string, unknown>
  createdAt: number
  estimate?: Estimate
  // Times the engine stopped without a message and was restarted (no silent failure).
  autoRestarts?: number
  // Restarts in a row without progress, and the progress at the last one.
  restartStreak?: number
  restartDone?: number
  // End of the latest Markdown produced (engine 'preview' message).
  preview?: string
  // Live speed of the current stage, for the time left: when and at which
  // count this stage was first seen in the current run.
  stage?: string
  stageStart?: { at: number; done: number }
  // PDF: only these pages (1-based, inclusive), chosen when the file was added.
  pages?: PageRange
  // The engine that started this job: it keeps it until the end (its checkpoint is that engine's).
  component?: string
  // Audio: several speakers (meeting, interview): their number, or "auto" to guess (speakers extension).
  speakers?: number | 'auto'
}

// The whole queue (shared/queueState.ts): files added wait for Start.
export interface QueueState {
  mode: 'idle' | 'playing' | 'paused'
  // Paused by the timer rather than by the user.
  reason?: 'timer'
  // Paused: the timer's time left, frozen until the queue plays again (ms).
  timerLeftMs?: number
}

export interface PageRange {
  first: number
  last: number
}

export interface ComponentStatus {
  id: string
  name: string
  installed: boolean
  installing: boolean
  progress: { done: number; total: number; message: string } | null
  sizeMb: number
  description: string
  // False when this computer lacks what the component needs (e.g. an NVIDIA GPU).
  supported: boolean
  // Installed by an earlier version: its environment must be updated.
  outdated: boolean
  // Free space on the data disk and the space an install needs (GB); null if unknown.
  freeGb?: number | null
  needGb?: number
}

// A Cohere language code (shared/engines.ts, COHERE_LANGUAGES), or "auto": the system's language.
export type AudioLanguage = string

// Resource profiles (engines/sdk/markmill_engine/resources.py).
export type ResourceProfile = 'full' | 'balanced' | 'background'

export type Theme = 'system' | 'light' | 'dark'

export interface Settings {
  outputDirs: Partial<Record<ToolId, string>>
  imagesDir?: string // PDF pictures folder; '' or absent: next to the note
  // Where the file picker opens, per tool (the last folder files were added from).
  inputDirs?: Partial<Record<ToolId, string>>
  // After a successful conversion, the source file is moved here (unset: not moved).
  moveDone?: Partial<Record<ToolId, string>>
  // General (Settings page): appearance, notifications, default resources.
  theme?: Theme
  // Interface size, 0.8 to 2.0 (shared/uiScale.ts); unset: 1.
  uiScale?: number
  notify?: boolean
  defaultProfile?: ResourceProfile
  // Audio: re-read flagged passages with the second-opinion extension when installed (default on; Parakeet only).
  secondOpinion?: boolean
  // Audio engine when both are installed; unset: Cohere (shared/engines.ts).
  audioEngine?: 'audio-cohere' | 'audio-parakeet'
  preventSleep: boolean
  // Bibliographic data: a DOI may be sent to Crossref / OpenAlex; unset: off, no request.
  onlineLookup?: boolean
  // The welcome card was dismissed (first launch).
  welcomed?: boolean
  // Per tool; "balanced" when unset.
  profiles?: Partial<Record<ToolId, ResourceProfile>>
  // The computer's memory as the user wrote it (GB); unset: detected. The
  // queue hands the engine the resolved figures (shared/resources.ts).
  machine?: { ramGb?: number; vramGb?: number }
  // Memory budgets set by hand per profile (GB); unset: suggested from `machine`.
  limits?: Partial<Record<ResourceProfile, { memoryGb?: number; vramGb?: number }>>
  // The user's own frontmatter profiles (the built-in ones live in code).
  frontmatterProfiles?: Profile[]
  // Profile id per tool ("none" = no frontmatter); unset: Minimal.
  frontmatterProfile?: Partial<Record<ToolId, string>>
  // Timer: at this time (epoch ms), stop at the next checkpoint
  // and start nothing new; files that would not finish before it wait.
  stopAt?: number | null
  // What the timer does then, once the file in progress has stopped; unset: nothing.
  timerAction?: 'none' | 'sleep'
  // PDF
  quality: 'fast' | 'high'
  // Advanced: each follows `quality` when unset.
  formulasQuality?: 'fast' | 'high'
  scansQuality?: 'fast' | 'high'
  // Which installed extension reads scanned pages in high quality.
  hqEngine?: 'pdf-paddleocr-vl' | 'pdf-unlimited-ocr'
  // Unset or null: automatic (shared/equations.ts).
  equations?: EquationMode | null
  images: boolean
  // How the note links its pictures (shared/imageLinks.ts); unset: Obsidian's ![[name]].
  imageLinks?: ImageLinkFormat
  // The custom format's template ({name} {folder} {alt} {path} {page}), checked when saved.
  imageLinkTemplate?: string
  // Remove lines repeated on many pages (publisher footers); unset: on (repeated.py).
  removeRepeated?: boolean
  // One note per chapter, from the PDF's bookmarks (output only).
  splitChapters?: boolean
  // Audio
  language: AudioLanguage
  timestamps: boolean
  srt: boolean
  // One or several speakers for the next files; count "" = guessed. Unset: one.
  speakers?: { several: boolean; count: string }
  // WebVTT subtitles next to the note (web players); unset: off.
  vtt?: boolean
}

export interface AppInfo {
  version: string
  dataDir: string
  modelsDir: string
  logsDir: string
}

export interface Hardware {
  nvidia: boolean
  gpu: boolean
  // Detected memory (GB); vramGb is null without an NVIDIA card or when unreadable.
  ramGb: number
  vramGb: number | null
}

// live: the job still runs, the text is what exists so far (read-only, no sha).
export interface NoteData {
  text: string
  sha: string | null
  live: boolean
}

export type NoteSaveResult = { ok: true; sha: string } | { ok: false; stale: true }

export interface MarkmillApi {
  hardware(): Promise<Hardware>
  tools(): Promise<ToolInfo[]>
  componentStatus(id: string): Promise<ComponentStatus>
  installComponent(id: string): Promise<void>
  settings(): Promise<Settings>
  saveSettings(settings: Partial<Settings>): Promise<Settings>
  pickFiles(tool: ToolId): Promise<string[]>
  pickFolder(purpose: 'output' | 'input' | 'other' | 'images'): Promise<string | null>
  addJobs(tool: ToolId, files: string[], pages?: PageRange, speakers?: number | 'auto'): Promise<number>
  jobs(): Promise<Job[]>
  stopJob(id: string, mode: 'after_unit' | 'now'): Promise<void>
  resumeJob(id: string): Promise<void>
  removeJob(id: string): Promise<void>
  // Move a waiting file to this place among the waiting files (0: runs next).
  moveJob(id: string, position: number): Promise<void>
  // Play / pause of the whole queue (shared/queueState.ts).
  queueState(): Promise<QueueState>
  playQueue(): Promise<void>
  pauseQueue(): Promise<void>
  // The timer's sleep countdown (sleep.ts): cancel it.
  cancelSleep(): Promise<void>
  openPath(path: string): Promise<void>
  // Versions, hardware, installed engines and the end of the log, without
  // personal paths or file names; copied to the clipboard.
  copyDiagnostic(): Promise<string>
  appInfo(): Promise<AppInfo>
  // Free and total memory of the computer (GB), for the activity bar.
  memory(): Promise<{ freeGb: number; totalGb: number }>
  openLicenses(): Promise<string>
  pathForFile(file: File): string
  // Review mode of a finished transcript (main/review.ts).
  reviewLoad(id: string): Promise<ReviewData>
  reviewSave(id: string, sha: string, changes: Record<string, string>, turns: TurnChanges): Promise<SaveResult>
  // Voices -> names, in the note and its subtitles (empty names: kept; turns corrected by hand: kept).
  reviewRenameSpeakers(id: string, sha: string, names: Record<string, string>): Promise<{ sha: string; renamed: number; unmatched: number }>
  // Dictation in the review mode (main/dictation.ts): the words of one recorded clip.
  dictate(id: string, audio: Uint8Array): Promise<string>
  // Frees the dictation model's memory (leaving the review).
  dictationRelease(): void
  // The Note view (main/note.ts): the text so far while the job runs, the whole note once done.
  noteLoad(id: string): Promise<NoteData>
  // overwrite: save even though the file changed on disk since it was loaded.
  noteSave(id: string, text: string, sha: string, overwrite: boolean): Promise<NoteSaveResult>
  // The record of a DOI (main/biblio.ts), for a finished PDF or EPUB note; refused while online lookup is off.
  biblioLookup(id: string, doi: string): Promise<BiblioResult>
  // Unsaved changes in the Note view: the window asks before it closes.
  noteDirty(dirty: boolean): void
  closeWindow(): void
  onCloseRequested(listener: () => void): () => void
  onJobs(listener: (jobs: Job[]) => void): () => void
  onComponent(listener: (status: ComponentStatus) => void): () => void
  onLog(listener: (line: string) => void): () => void
  onSettings(listener: (settings: Settings) => void): () => void
  onQueue(listener: (state: QueueState) => void): () => void
  // When the computer will sleep (epoch ms), or null when cancelled or done.
  onSleep(listener: (at: number | null) => void): () => void
}
