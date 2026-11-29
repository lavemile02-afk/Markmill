// Unit tests of the plain-English errors and the diagnostic sanitizer.
// Run: node --test scripts/test-errors.ts   (from app/)
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { explain, sanitize } from '../src/main/errors.ts'

test('known errors get what happened and what to try', () => {
  assert.match(explain('OSError: [Errno 28] No space left on device'), /^The disk is full\. /)
  assert.match(explain('torch.OutOfMemoryError: CUDA out of memory. Tried to allocate 2 GiB'), /graphics card ran out of memory/)
  assert.match(explain('PdfiumError: Failed to load document (PDFium: Incorrect password error).'), /password/)
  assert.match(explain('PdfiumError: Failed to load document (PDFium: Data format error).'), /damaged/)
  assert.match(explain('requests.exceptions.ConnectionError: HTTPSConnectionPool'), /download was interrupted/)
  assert.match(explain("PermissionError: [WinError 5] Access is denied: 'C:\\\\x'"), /not allowed to write/)
  assert.match(explain('[WinError 206] The filename or extension is too long'), /too long/)
  assert.match(explain('The engine stopped unexpectedly 3 times (exit code 1); see the log.'), /Resume the job/)
})

test('unknown errors are kept as they are', () => {
  assert.equal(explain('Something new'), 'Something new')
})

test('diagnostic text loses paths and file names', () => {
  const home = 'C:\\Users\\alice'
  const s = sanitize(`converting C:\\Users\\alice\\Documents\\Thèse finale.pdf\nerror in "D:\\Notes\\x.md" and note.md, cours d'été.m4a\nengine pdf-docling 2.133.0 ok`, home)
  assert.ok(!s.includes('alice'))
  assert.ok(!s.includes('Thèse'))
  assert.ok(!s.includes('Notes'))
  assert.ok(!s.includes('note.md'))
  assert.ok(!s.includes('été'))
  assert.ok(s.includes('pdf-docling 2.133.0 ok'))
})
