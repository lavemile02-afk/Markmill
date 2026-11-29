// Unit test of the first-launch welcome card. Run: node --test scripts/test-welcome.ts (from app/)
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { showWelcome } from '../src/shared/welcome.ts'
import type { Job, Settings } from '../src/shared/types.ts'

const base = { outputDirs: {}, preventSleep: true, quality: 'fast', images: true, language: 'auto', timestamps: true, srt: false } as Settings
const job = { id: 'a', tool: 'pdf', input: 'a.pdf', outputDir: 'o', status: 'done', done: 0, total: 0, message: '', createdAt: 0 } as Job

test('the welcome card shows at the first launch only', () => {
  assert.equal(showWelcome(base, []), true)
  assert.equal(showWelcome({ ...base, welcomed: true }, []), false)
  // Users of an earlier version: an output folder or files already.
  assert.equal(showWelcome({ ...base, outputDirs: { pdf: 'C:\\\\Notes' } }, []), false)
  assert.equal(showWelcome(base, [job]), false)
})
