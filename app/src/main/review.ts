// Review mode of a finished transcript (docs/design/audio-editing.md, step 4):
// load the note and its stored edits, save changes without ever overwriting a
// note changed elsewhere, and serve the job's audio to the player.
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { basename, dirname, extname, join } from 'node:path'
import type { Job } from '../shared/types'
import { writeAtomic } from './files.ts'
import { parseTranscript, resolveTurns, reviseTranscript, shownName } from '../shared/transcript.ts'
import type { EditsFile, ReviewData, SaveResult, Transcript, TurnChanges } from '../shared/transcript.ts'

// Formats Chromium plays; others (mkv, avi, wma) would need an audio copy (planned).
const MEDIA_TYPES: Record<string, string> = { '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.wav': 'audio/wav', '.flac': 'audio/flac', '.ogg': 'audio/ogg', '.opus': 'audio/ogg', '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/mp4' }

export const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex')

function editsPath(note: string): string {
  // A dot folder: Obsidian does not show it.
  return join(dirname(note), '.markmill', `${basename(note, '.md')}.edits.json`)
}

function readEdits(note: string): EditsFile {
  try {
    const f = JSON.parse(readFileSync(editsPath(note), 'utf-8')) as EditsFile
    if (f && f.version === 1 && typeof f.edits === 'object') return f
  } catch {
    // none yet, or damaged: start again (the note itself holds the text)
  }
  return { version: 1, edits: {} }
}

export function reviewable(job: Job | undefined): job is Job & { output: string } {
  return !!job && job.tool === 'audio' && job.status === 'done' && typeof job.output === 'string' && job.output.toLowerCase().endsWith('.md') && existsSync(job.output)
}

// The note and its subtitles as they are now, with the review data.
function readTranscript(note: string): Transcript {
  const read = (ext: string): string | null => {
    const path = note.replace(/\.md$/i, ext)
    return existsSync(path) ? readFileSync(path, 'utf-8') : null
  }
  return { note: readFileSync(note, 'utf-8'), srt: read('.srt'), vtt: read('.vtt'), state: readEdits(note) }
}

// The review data first: a removed turn must never be only in a note that no
// longer has it. If the note cannot be written, the data goes back as it was.
function writeTranscript(path: string, before: Transcript, after: Transcript): string {
  const sha = sha256(after.note)
  const data = (state: EditsFile): string => JSON.stringify(state, null, 1)
  writeAtomic(editsPath(path), data({ ...after.state, note_sha256: sha }))
  try {
    if (after.note !== before.note) writeAtomic(path, after.note)
  } catch (err) {
    writeAtomic(editsPath(path), data(before.state))
    throw err
  }
  for (const [ext, text, old] of [['.srt', after.srt, before.srt], ['.vtt', after.vtt, before.vtt]] as const) {
    if (text !== null && text !== old) writeAtomic(path.replace(/\.md$/i, ext), text)
  }
  return sha
}

export function loadReview(job: Job & { output: string }, mediaUrl: (jobId: string) => string = (id) => `media://${id}`): ReviewData {
  const text = readFileSync(job.output, 'utf-8')
  const stored = readEdits(job.output)
  const paragraphs = parseTranscript(text)
  return {
    note: job.output,
    name: basename(job.input),
    sha: sha256(text),
    paragraphs,
    // Only edits that still describe their paragraph (the note may have changed elsewhere).
    edits: Object.fromEntries(paragraphs.filter((p) => stored.edits[p.key]?.text === p.text).map((p) => [p.key, stored.edits[p.key]])),
    turns: resolveTurns(paragraphs, stored),
    voices: stored.voices ?? {},
    deleted: (stored.deleted ?? []).map((d) => {
      const p = parseTranscript(d.lines.join('\n'))[0]
      return { n: d.n, speaker: d.turn ? shownName(d.turn, stored.voices ?? {}) : p.speaker, clock: p.clock, text: p.text }
    }),
    media: mediaFor(job) ? mediaUrl(job.id) : null
  }
}

// changes: paragraph key -> new text (the note's text when the review was loaded is the "original").
// turnChanges: speaker of one turn, turns removed or restored.
export function saveReview(job: Job & { output: string }, loadedSha: string, changes: Record<string, string>, turnChanges: TurnChanges = {}): SaveResult {
  const before = readTranscript(job.output)
  const byKey = new Map(parseTranscript(before.note).map((p) => [p.key, p]))
  const now = new Date().toISOString()
  const edits: EditsFile['edits'] = {}
  for (const [key, text] of Object.entries(changes)) {
    const p = byKey.get(key)
    if (p) edits[key] = { text, original: p.text, at: now }
  }
  if (sha256(before.note) !== loadedSha) {
    // Changed in Obsidian (or elsewhere) since it was opened: never overwrite it, nor its subtitles.
    const { note, skipped } = reviseTranscript({ ...before, srt: null, vtt: null }, { ...turnChanges, edits })
    let n = 1
    let target: string
    do target = join(dirname(job.output), `${basename(job.output, '.md')} (edited in Markmill${n > 1 ? ` ${n}` : ''}).md`)
    while (existsSync(target) && ++n)
    writeAtomic(target, note)
    return { path: target, sha: loadedSha, conflict: true, skipped: skipped.length, unmatched: 0 }
  }
  const after = reviseTranscript(before, { ...turnChanges, edits })
  const sha = writeTranscript(job.output, before, after)
  return { path: job.output, sha, conflict: false, skipped: after.skipped.length, unmatched: after.unmatched }
}

// Voices named by the user ("Speaker 1" -> a name), in the note and its
// subtitles; turns corrected by hand keep their name. A note changed elsewhere
// since it was opened is not touched: the review page reloads it first.
export function renameReview(job: Job & { output: string }, loadedSha: string, names: Record<string, string>): { sha: string; renamed: number; unmatched: number } {
  const before = readTranscript(job.output)
  if (sha256(before.note) !== loadedSha) throw new Error('The note was changed in another program since it was opened: reopen the review, then name the speakers again.')
  const after = reviseTranscript(before, { names })
  const sha = writeTranscript(job.output, before, after)
  return { sha, renamed: after.renamed, unmatched: after.unmatched }
}
// The file the review player may read for a job, with its MIME type: the input
// of a finished audio job, in a format Chromium plays; else null (mediaServer.ts).
export function mediaFor(job: Job | undefined): { path: string; type: string } | null {
  const type = job ? MEDIA_TYPES[extname(job.input).toLowerCase()] : undefined
  return job && job.tool === 'audio' && type && existsSync(job.input) ? { path: job.input, type } : null
}