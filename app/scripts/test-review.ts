// Tests of the review mode's media scheme and saves (src/main/review.ts), on temporary files.
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { loadReview, mediaFor, renameReview, saveReview } from '../src/main/review.ts'
import type { Job } from '../src/shared/types.ts'

function setup(): { root: string; job: Job & { output: string } } {
  const root = mkdtempSync(join(tmpdir(), 'mm-review-'))
  const input = join(root, 'talk.mp3')
  writeFileSync(input, Buffer.from('0123456789'))
  const output = join(root, 'talk.md')
  writeFileSync(output, '---\ntitle: talk\n---\n\n# talk\n\n`00:00` Hello there.\n\n`00:05` Second part.\n')
  return { root, job: { id: 'j1', tool: 'audio', input, outputDir: root, status: 'done', done: 1, total: 1, message: '', createdAt: 0, output } }
}

test('media: only the input of an audio job, in a format the player reads', () => {
  const { root, job } = setup()
  try {
    assert.deepEqual(mediaFor(job), { path: job.input, type: 'audio/mpeg' })
    assert.equal(mediaFor(undefined), null)
    assert.equal(mediaFor({ ...job, tool: 'pdf' }), null)
    assert.equal(mediaFor({ ...job, input: join(root, 'talk.mkv') }), null)
    assert.equal(mediaFor({ ...job, input: join(root, 'missing.mp3') }), null)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
test('naming the speakers: note and subtitles, never a note changed elsewhere', () => {
  const { root, job } = setup()
  try {
    writeFileSync(job.output, '---\nspeakers: 2\n---\n\n# talk\n\n**Speaker 1** `00:00` Hello there.\n\n**Speaker 2** `00:05` Second part.\n')
    writeFileSync(job.output.replace(/\.md$/, '.srt'), '1\n00:00:00,000 --> 00:00:01,000\nSpeaker 1: Hello there.\n')
    writeFileSync(job.output.replace(/\.md$/, '.vtt'), 'WEBVTT\n\n00:00:00.000 --> 00:00:01.000\nSpeaker 1: Hello there.\n')
    const data = loadReview(job)
    const r = renameReview(job, data.sha, { 'Speaker 1': 'Ana & Bo', 'Speaker 2': '' })
    assert.equal(r.renamed, 1)
    assert.ok(readFileSync(job.output, 'utf-8').includes('**Ana & Bo** `00:00` Hello there.'))
    assert.ok(readFileSync(job.output, 'utf-8').includes('**Speaker 2** `00:05`'))
    assert.ok(readFileSync(job.output.replace(/\.md$/, '.srt'), 'utf-8').includes('Ana & Bo: Hello there.'))
    assert.ok(readFileSync(job.output.replace(/\.md$/, '.vtt'), 'utf-8').includes('Ana &amp; Bo: Hello there.'))
    assert.throws(() => renameReview(job, data.sha, { Ana: 'Bea' }), /changed in another program/) // the old sha: refused
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
test('turns: speaker and removal saved with the subtitles, listed, restored; rename keeps manual names', () => {
  const { root, job } = setup()
  const note = '---\nspeakers: 2\n---\n\n# talk\n\n**Speaker 1** `00:00` Hello there.\n\n**Speaker 2** `00:05` Second part.\n'
  const srt = '1\n00:00:00,000 --> 00:00:01,000\nSpeaker 1: Hello there.\n\n2\n00:00:05,000 --> 00:00:06,000\nSpeaker 2: Second part.\n'
  const read = (ext: string): string => readFileSync(job.output.replace(/\.md$/, ext), 'utf-8')
  const data_ = (): string => readFileSync(join(root, '.markmill', 'talk.edits.json'), 'utf-8')
  try {
    writeFileSync(job.output, note)
    writeFileSync(job.output.replace(/\.md$/, '.srt'), srt)
    let data = loadReview(job)
    const [a, b] = data.paragraphs
    const saved = saveReview(job, data.sha, {}, { speakers: { [a.key]: 'Zoé' }, remove: [b.key] })
    assert.deepEqual([saved.conflict, saved.skipped, saved.unmatched], [false, 0, 0])
    assert.equal(read('.md'), '---\nspeakers: 2\n---\n\n# talk\n\n**Zoé** `00:00` Hello there.\n')
    assert.equal(read('.srt'), '1\n00:00:00,000 --> 00:00:01,000\nZoé: Hello there.\n')
    data = loadReview(job)
    assert.deepEqual(data.deleted, [{ n: 1, speaker: 'Speaker 2', clock: '00:05', text: 'Second part.' }])
    assert.deepEqual(data.turns[a.key], { voice: 'Speaker 1', name: 'Zoé' })
    renameReview(job, data.sha, { 'Speaker 1': 'Ana', 'Speaker 2': 'Bo' })
    data = loadReview(job)
    assert.equal(data.paragraphs[0].speaker, 'Zoé')
    assert.equal(data.deleted[0].speaker, 'Bo')
    saveReview(job, data.sha, {}, { restore: [1], speakers: { [a.key]: 'Ana' } })
    assert.equal(read('.md'), note.replace('Speaker 1', 'Ana').replace('Speaker 2', 'Bo'))
    assert.equal(read('.srt'), srt.replace('Speaker 1', 'Ana').replace('Speaker 2', 'Bo'))
    // Changed elsewhere: the changes go to a copy; note, subtitles and review data stay.
    data = loadReview(job)
    writeFileSync(job.output, read('.md') + '\nAdded in Obsidian.\n')
    const before = [read('.md'), read('.srt'), data_()]
    const copy = saveReview(job, data.sha, {}, { remove: [data.paragraphs[0].key] })
    assert.equal(copy.conflict, true)
    assert.ok(!readFileSync(copy.path, 'utf-8').includes('Hello there.'))
    assert.deepEqual([read('.md'), read('.srt'), data_()], before)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
test('save: corrections kept beside the note, never over a note changed elsewhere', () => {
  const { root, job } = setup()
  try {
    const data = loadReview(job)
    const first = data.paragraphs[0]
    const r = saveReview(job, data.sha, { [first.key]: 'Hello everyone.' })
    assert.equal(r.conflict, false)
    assert.ok(readFileSync(job.output, 'utf-8').includes('`00:00` Hello everyone.'))
    const again = loadReview(job)
    assert.equal(again.edits[first.key].original, 'Hello there.')
    writeFileSync(job.output, readFileSync(job.output, 'utf-8') + '\nAdded in Obsidian.\n')
    const c = saveReview(job, again.sha, { [first.key]: 'Hi.' })
    assert.equal(c.conflict, true)
    assert.ok(existsSync(c.path) && c.path.endsWith('talk (edited in Markmill).md'))
    assert.ok(readFileSync(job.output, 'utf-8').endsWith('Added in Obsidian.\n'))
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
