// Unit tests of the input expansion (dropped files and folders).
// Run: node --test scripts/test-inputs.ts   (from app/)
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { test } from 'node:test'
import { expandInputs } from '../src/main/inputs.ts'

const root = mkdtempSync(join(tmpdir(), 'markmill-inputs-'))
mkdirSync(join(root, 'sub', 'deeper'), { recursive: true })
mkdirSync(join(root, '.hidden'))
for (const f of ['b 10.pdf', 'b 2.pdf', 'A.PDF', 'notes.txt', 'sub/c.pdf', 'sub/deeper/d.pdf', '.hidden/e.pdf']) writeFileSync(join(root, f), '')

test('a folder brings its fitting files, natural order, sub-folders, no hidden folders', () => {
  const got = expandInputs([root], ['pdf']).map((p) => basename(p))
  assert.deepEqual(got, ['A.PDF', 'b 2.pdf', 'b 10.pdf', 'c.pdf', 'd.pdf'])
})

test('files are filtered by extension, duplicates and missing paths dropped', () => {
  const a = join(root, 'A.PDF')
  assert.deepEqual(expandInputs([a, a, join(root, 'notes.txt'), join(root, 'missing.pdf')], ['pdf']), [a])
  assert.deepEqual(expandInputs([root, a], ['pdf']).length, 5)
})

test('one addition is sorted by name, whatever order the files were picked or dropped in', () => {
  const got = expandInputs([join(root, 'b 10.pdf'), join(root, 'sub'), join(root, 'A.PDF'), join(root, 'b 2.pdf')], ['pdf']).map((p) => basename(p))
  assert.deepEqual(got, ['A.PDF', 'b 2.pdf', 'b 10.pdf', 'c.pdf', 'd.pdf'])
})
