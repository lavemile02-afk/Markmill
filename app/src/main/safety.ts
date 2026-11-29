// Checks on values that come from the renderer (never trusted: a compromised
// page must not be able to run a program or read arbitrary files).
import { existsSync, statSync } from 'node:fs'
import { extname, isAbsolute } from 'node:path'
import { profilesError } from '../shared/frontmatter.ts'
import { templateError } from '../shared/imageLinks.ts'
import { isUiScale } from '../shared/uiScale.ts'

// Files Markmill writes and may open in the user's default application.
const OPENABLE_FILES = new Set(['.md', '.srt', '.vtt', '.txt', '.log', '.png'])

export function isOpenable(p: unknown): p is string {
  if (typeof p !== 'string' || p.length === 0 || !isAbsolute(p) || p.startsWith('\\\\')) return false // no UNC paths
  if (!existsSync(p)) return false
  if (statSync(p).isDirectory()) return true
  return OPENABLE_FILES.has(extname(p).toLowerCase())
}

// The Note view saves only the .md note a finished job produced (its own `output`,
// known to the main process), never a path sent by the renderer.
export function isSavableNote(job: { status: string; output?: unknown } | undefined): job is { status: 'done'; output: string } {
  const p = job?.output
  return job?.status === 'done' && typeof p === 'string' && isAbsolute(p) && !p.startsWith('\\\\') && extname(p).toLowerCase() === '.md'
}

// Text from the note editor: a string of reasonable size (a 1,300-page book is about 4 MB).
export const NOTE_MAX_CHARS = 20_000_000
export function isNoteText(value: unknown): value is string {
  return typeof value === 'string' && value.length <= NOTE_MAX_CHARS
}

export function isOneOf<T extends string>(value: unknown, allowed: readonly T[]): value is T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value)
}

// A page range from the renderer: whole numbers, 1 <= first <= last <= 100,000.
export function isPageRange(value: unknown): value is { first: number; last: number } {
  if (typeof value !== 'object' || value === null) return false
  const { first, last } = value as Record<string, unknown>
  return Number.isInteger(first) && Number.isInteger(last) && (first as number) >= 1 && (first as number) <= (last as number) && (last as number) <= 100_000
}

// Several speakers: "auto" (guessed) or their number, 2 to 20 (engines/audio-diarization).
export function isSpeakers(value: unknown): value is number | 'auto' {
  return value === 'auto' || (Number.isInteger(value) && (value as number) >= 2 && (value as number) <= 20)
}

// Speaker corrections and removed turns from the review mode (main/review.ts).
export function isTurnChanges(value: unknown): value is { speakers?: Record<string, string>; remove?: string[]; restore?: number[] } {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const { speakers = {}, remove = [], restore = [], ...rest } = value as Record<string, unknown>
  const key = (k: unknown): boolean => typeof k === 'string' && /^\d{1,7}@[\d:]{0,10}$/.test(k)
  return (
    Object.keys(rest).length === 0 &&
    typeof speakers === 'object' && speakers !== null && !Array.isArray(speakers) &&
    Object.entries(speakers).every(([k, v]) => key(k) && typeof v === 'string' && v.length <= 200) &&
    Array.isArray(remove) && remove.every(key) &&
    Array.isArray(restore) && restore.every((n) => Number.isInteger(n) && (n as number) >= 0)
  )
}

// A dictated clip from the review page: at most 2 minutes of compressed audio.
export const DICTATION_MAX_BYTES = 20_000_000
export function isDictationAudio(value: unknown): value is Uint8Array {
  return value instanceof Uint8Array && value.byteLength > 0 && value.byteLength <= DICTATION_MAX_BYTES
}

// A place in the waiting files (queue.move): a whole number, 0 = runs next.
export function isQueuePosition(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) >= 0 && (value as number) <= 100_000
}

export function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((v) => typeof v === 'string')
}

// Settings the renderer may change, with the type each must have. Anything
// else in a patch is dropped; output folders must be absolute paths to a folder (created when
// the first note is written if it does not exist yet), never a file or a network path.
const SETTING_CHECKS: Record<string, (v: unknown) => boolean> = {
  preventSleep: (v) => typeof v === 'boolean',
  notify: (v) => typeof v === 'boolean',
  welcomed: (v) => v === true,
  onlineLookup: (v) => typeof v === 'boolean',
  secondOpinion: (v) => typeof v === 'boolean',
  theme: (v) => v === 'system' || v === 'light' || v === 'dark',
  uiScale: isUiScale,
  defaultProfile: (v) => v === 'full' || v === 'balanced' || v === 'background',
  frontmatterProfiles: (v) => profilesError(v) === null,
  // A profile id per tool; an id that no longer exists is read as Minimal (jobFrontmatter).
  frontmatterProfile: (v) => typeof v === 'object' && v !== null && !Array.isArray(v) && Object.entries(v).every(([k, id]) => (k === 'pdf' || k === 'audio') && typeof id === 'string' && /^[\w-]{1,64}$/.test(id)),
  equations: (v) => v === null || v === 'image' || v === 'image+latex' || v === 'latex',
  images: (v) => typeof v === 'boolean',
  imageLinks: (v) => v === 'obsidian' || v === 'markdown' || v === 'markdown-path' || v === 'custom',
  imageLinkTemplate: (v) => v === '' || templateError(v) === null,
  imagesDir: (v) => v === '' || (typeof v === 'string' && isAbsolute(v) && !v.startsWith('\\') && (!existsSync(v) || statSync(v).isDirectory())),
  splitChapters: (v) => typeof v === 'boolean',
  removeRepeated: (v) => typeof v === 'boolean',
  timestamps: (v) => typeof v === 'boolean',
  srt: (v) => typeof v === 'boolean',
  vtt: (v) => typeof v === 'boolean',
  speakers: (v) => {
    const s = v as { several?: unknown; count?: unknown } | null
    return typeof s === 'object' && s !== null && typeof s.several === 'boolean' && typeof s.count === 'string' && /^\d{0,2}$/.test(s.count)
  },
  timerAction: (v) => v === 'none' || v === 'sleep',
  stopAt: (v) => v === null || (typeof v === 'number' && Number.isFinite(v)),
  quality: (v) => v === 'fast' || v === 'high',
  formulasQuality: (v) => v === 'fast' || v === 'high',
  scansQuality: (v) => v === 'fast' || v === 'high',
  hqEngine: (v) => v === 'pdf-paddleocr-vl' || v === 'pdf-unlimited-ocr',
  audioEngine: (v) => v === 'audio-cohere' || v === 'audio-parakeet',
  language: (v) => typeof v === 'string' && /^[a-z]{2,8}$/.test(v),
  profiles: (v) => typeof v === 'object' && v !== null && !Array.isArray(v) && Object.entries(v).every(([k, p]) => (k === 'pdf' || k === 'audio') && (p === 'full' || p === 'balanced' || p === 'background')),
  machine: (v) => isGbRecord(v, ['ramGb', 'vramGb']),
  limits: (v) => typeof v === 'object' && v !== null && !Array.isArray(v) && Object.entries(v).every(([k, l]) => (k === 'full' || k === 'balanced' || k === 'background') && isGbRecord(l, ['memoryGb', 'vramGb']))
}

// { key: GB } with only the given keys; a value is a number of GB (0 to 1024) or absent.
function isGbRecord(v: unknown, keys: string[]): boolean {
  return typeof v === 'object' && v !== null && !Array.isArray(v) && Object.entries(v).every(([k, gb]) => keys.includes(k) && (gb === undefined || (typeof gb === 'number' && Number.isFinite(gb) && gb >= 0 && gb <= 1024)))
}

export function cleanSettingsPatch(patch: unknown): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  if (typeof patch !== 'object' || patch === null) return out
  for (const [key, value] of Object.entries(patch)) {
    if (key === 'outputDirs' || key === 'inputDirs' || key === 'moveDone') {
      if (typeof value !== 'object' || value === null) continue
      const dirs: Record<string, string> = {}
      for (const [tool, dir] of Object.entries(value)) {
        // "": stop moving converted files (moveDone only).
        if (key === 'moveDone' && (tool === 'pdf' || tool === 'audio') && dir === '') dirs[tool] = ''
        else if ((tool === 'pdf' || tool === 'audio') && typeof dir === 'string' && isAbsolute(dir) && !dir.startsWith('\\') && (!existsSync(dir) || statSync(dir).isDirectory())) dirs[tool] = dir
      }
      out[key] = dirs
    } else if (SETTING_CHECKS[key]?.(value)) {
      out[key] = value
    }
  }
  return out
}
