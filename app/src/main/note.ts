// The Note view: the note being written (read-only) or the finished note
// (editable), saved without ever overwriting a change made elsewhere.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Job, NoteData, NoteSaveResult } from '../shared/types'
import { isSavableNote } from './safety.ts'
import { writeAtomic } from './files.ts'
import { sha256 } from './review.ts'

// The engines keep one Markdown file per page while converting (work_dir/pages):
// all of them is the whole text so far. The audio engines write none: their
// "preview" (the last paragraphs) is all there is until the note is finished.
function livePages(dir: string): string {
  if (!existsSync(dir)) return ''
  return readdirSync(dir)
    .filter((f) => /^\d+\.md$/.test(f))
    .sort()
    .map((f) => readFileSync(join(dir, f), 'utf-8').trim())
    .filter(Boolean)
    .join('\n\n')
}

export function loadNote(job: Job, workRoot: string): NoteData {
  if (job.status !== 'done') return { text: livePages(join(workRoot, job.id, 'pages')) || job.preview || '', sha: null, live: true }
  if (!isSavableNote(job) || !existsSync(job.output)) throw new Error('The note was moved or deleted: open it from its folder.')
  const raw = readFileSync(job.output, 'utf-8')
  // The editor works in LF; save() puts back the file's own line endings.
  return { text: raw.replace(/\r\n/g, '\n'), sha: sha256(raw), live: false }
}

export function saveNote(job: Job, text: string, sha: string, overwrite: boolean): NoteSaveResult {
  if (!isSavableNote(job) || !existsSync(job.output)) throw new Error('The note was moved or deleted: it was not saved.')
  const current = readFileSync(job.output, 'utf-8')
  // Changed in Obsidian (or elsewhere) since it was opened: the user chooses.
  if (!overwrite && sha256(current) !== sha) return { ok: false, stale: true }
  const out = current.includes('\r\n') ? text.replace(/\r?\n/g, '\r\n') : text.replace(/\r\n/g, '\n')
  writeAtomic(job.output, out)
  return { ok: true, sha: sha256(out) }
}
