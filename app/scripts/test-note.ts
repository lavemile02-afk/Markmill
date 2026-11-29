// Tests of the Note view: which path may be saved, the stale-file refusal,
// line endings, the live text, and the untrusted-text rendering.
// Run: node --test scripts/test-note.ts   (from app/)
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { loadNote, saveNote } from '../src/main/note.ts'
import { isNoteText, isSavableNote } from '../src/main/safety.ts'
import { renderNote } from '../src/shared/noteMarkdown.ts'
import type { Job } from '../src/shared/types.ts'

const dir = mkdtempSync(join(tmpdir(), 'markmill-note-'))
const job = (output: string, status: Job['status'] = 'done'): Job => ({ id: 'j1', tool: 'pdf', input: 'a.pdf', outputDir: dir, status, done: 0, total: 0, message: '', output, createdAt: 0 })

test('only the .md output of a finished job may be saved', () => {
  assert.ok(isSavableNote({ status: 'done', output: join(dir, 'n.md') }))
  assert.equal(isSavableNote({ status: 'running', output: join(dir, 'n.md') }), false)
  assert.equal(isSavableNote({ status: 'done', output: join(dir, 'n.exe') }), false)
  assert.equal(isSavableNote({ status: 'done', output: 'n.md' }), false)
  assert.equal(isSavableNote({ status: 'done', output: '\\\\server\\share\\n.md' }), false)
  assert.equal(isSavableNote({ status: 'done' }), false)
  assert.equal(isSavableNote(undefined), false)
  assert.ok(isNoteText('text'))
  assert.equal(isNoteText(42), false)
})

test('save writes the note; a file changed meanwhile is refused unless overwritten', () => {
  const p = join(dir, 'a.md')
  writeFileSync(p, 'one\n')
  const j = job(p)
  const { text, sha } = loadNote(j, dir)
  assert.equal(text, 'one\n')
  const r = saveNote(j, 'two\n', sha!, false)
  assert.ok(r.ok)
  assert.equal(readFileSync(p, 'utf-8'), 'two\n')
  writeFileSync(p, 'changed in Obsidian\n')
  assert.deepEqual(saveNote(j, 'three\n', r.ok ? r.sha : '', false), { ok: false, stale: true })
  assert.equal(readFileSync(p, 'utf-8'), 'changed in Obsidian\n')
  assert.ok(saveNote(j, 'three\n', r.ok ? r.sha : '', true).ok)
  assert.equal(readFileSync(p, 'utf-8'), 'three\n')
})

test('a CRLF file stays CRLF, an LF file stays LF, UTF-8 is kept', () => {
  const crlf = join(dir, 'crlf.md')
  writeFileSync(crlf, 'é\r\nb\r\n')
  const loaded = loadNote(job(crlf), dir)
  assert.equal(loaded.text, 'é\nb\n')
  saveNote(job(crlf), 'é\nc\n', loaded.sha!, false)
  assert.equal(readFileSync(crlf, 'utf-8'), 'é\r\nc\r\n')
  const lf = join(dir, 'lf.md')
  writeFileSync(lf, 'a\n')
  saveNote(job(lf), 'a\r\nb\n', loadNote(job(lf), dir).sha!, false)
  assert.equal(readFileSync(lf, 'utf-8'), 'a\nb\n')
})

test('a moved note is refused, not recreated', () => {
  assert.throws(() => saveNote(job(join(dir, 'gone.md')), 'x', 'sha', true))
  assert.throws(() => loadNote(job(join(dir, 'gone.md')), dir))
})

test('while running: all the pages so far, else the preview', () => {
  const pages = join(dir, 'j1', 'pages')
  mkdirSync(pages, { recursive: true })
  writeFileSync(join(pages, '0002.md'), 'page two\n')
  writeFileSync(join(pages, '0001.md'), 'page one\n')
  writeFileSync(join(pages, '0003.md.tmp'), 'half')
  const running = { ...job('', 'running'), output: undefined, preview: 'tail' }
  assert.deepEqual(loadNote(running, dir), { text: 'page one\n\npage two', sha: null, live: true })
  assert.equal(loadNote({ ...running, id: 'other' }, dir).text, 'tail')
})

test('rendering: no raw HTML, inert links, pictures and embeds as placeholders', () => {
  const html = renderNote('# Title\n\n- a\n- b\n\n<script>alert(1)</script> <img src=x onerror=alert(1)>\n\n[go](https://example.com) ![fig](pic.png) ![[scan p3.png]]')
  assert.match(html, /<h1>Title<\/h1>/)
  assert.match(html, /<li>a<\/li>/)
  assert.doesNotMatch(html, /<script|<img/)
  assert.match(html, /&lt;script&gt;/)
  assert.doesNotMatch(html, /href=/)
  assert.match(html, /\[image: fig\]/)
  assert.match(html, /\[image: scan p3\.png\]/)
  assert.match(renderNote('---\ntitle: X\n---\n\nBody'), /<pre class="md-front">---\ntitle: X\n---<\/pre>\s*<p>Body<\/p>/)
})
