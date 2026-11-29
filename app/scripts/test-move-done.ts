// Tests of "Move converted files to…" (src/main/moveDone.ts), on a temporary folder.
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { moveDone } from '../src/main/moveDone.ts'

test('moves the file, never overwrites, leaves a missing file alone', async () => {
  const root = mkdtempSync(join(tmpdir(), 'mm-move-'))
  try {
    const src = join(root, 'in')
    const done = join(root, 'done')
    mkdirSync(src)
    writeFileSync(join(src, 'a.pdf'), 'first')
    assert.equal(await moveDone(join(src, 'a.pdf'), done), join(done, 'a.pdf'))
    assert.ok(!existsSync(join(src, 'a.pdf')))
    writeFileSync(join(src, 'a.pdf'), 'second')
    assert.equal(await moveDone(join(src, 'a.pdf'), done), join(done, 'a (2).pdf'))
    assert.equal(readFileSync(join(done, 'a.pdf'), 'utf-8'), 'first')
    assert.equal(await moveDone(join(src, 'missing.pdf'), done), null)
    assert.equal(await moveDone(join(done, 'a.pdf'), done), null) // already there
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
