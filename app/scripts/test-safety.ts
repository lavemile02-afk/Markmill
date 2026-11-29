// Unit tests of the main process's renderer-input checks (no Electron needed).
// Run: node --test scripts/test-safety.ts   (from app/, Node 22.18+ strips the types)
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { isOpenable, isTurnChanges } from '../src/main/safety.ts'

const dir = mkdtempSync(join(tmpdir(), 'markmill-safety-'))
for (const name of ['note.md', 'note é’ (2).md', 'run.exe', 'run.bat', 'subs.SRT']) writeFileSync(join(dir, name), '')

test('folders and Markmill outputs can be opened', () => {
  assert.ok(isOpenable(dir))
  assert.ok(isOpenable(join(dir, 'note.md')))
  assert.ok(isOpenable(join(dir, 'note é’ (2).md')))
  assert.ok(isOpenable(join(dir, 'subs.SRT')))
})

test('turn changes from the review page: paragraph keys, names, removed turn numbers only', () => {
  assert.ok(isTurnChanges({}))
  assert.ok(isTurnChanges({ speakers: { '7@00:05': 'Ana', '9@': 'Bo' }, remove: ['7@00:05'], restore: [0, 3] }))
  for (const bad of [null, [], { other: 1 }, { speakers: { x: 'Ana' } }, { speakers: { '7@': 3 } }, { remove: ['__proto__'] }, { restore: [-1] }, { restore: ['1'] }]) assert.ok(!isTurnChanges(bad))
})

test('programs, missing files, relative and odd values are refused', () => {
  assert.equal(isOpenable(join(dir, 'run.exe')), false)
  assert.equal(isOpenable(join(dir, 'run.bat')), false)
  assert.equal(isOpenable(join(dir, 'missing.md')), false)
  assert.equal(isOpenable('note.md'), false)
  assert.equal(isOpenable('\\\\server\\share\\note.md'), false)
  assert.equal(isOpenable(42), false)
  assert.equal(isOpenable(''), false)
})

import { cleanSettingsPatch, isOneOf, isPageRange, isStringArray } from '../src/main/safety.ts'

test('only known values pass', () => {
  assert.ok(isOneOf('pdf-docling', ['pdf-docling', 'audio-parakeet']))
  assert.equal(isOneOf('../../evil', ['pdf-docling']), false)
  assert.equal(isOneOf(3, ['pdf-docling']), false)
  assert.ok(isStringArray(['a', 'b']))
  assert.equal(isStringArray(['a', 1]), false)
})

test('uiScale: in bounds and on a step only', () => {
  assert.deepEqual(cleanSettingsPatch({ uiScale: 1.5 }), { uiScale: 1.5 })
  for (const bad of [0.5, 2.5, 1.25, '1.5', null]) assert.deepEqual(cleanSettingsPatch({ uiScale: bad }), {})
})

test('settings patches keep only known, well-typed settings', () => {
  const p = cleanSettingsPatch({ quality: 'high', equations: 'yes', evil: 1, profiles: { pdf: 'background' }, outputDirs: { pdf: dir, audio: 'relative', x: dir } })
  assert.deepEqual(p, { quality: 'high', profiles: { pdf: 'background' }, outputDirs: { pdf: dir } })
  assert.deepEqual(cleanSettingsPatch({ profiles: { pdf: 'turbo' } }), {})
  assert.deepEqual(cleanSettingsPatch(null), {})
  assert.deepEqual(cleanSettingsPatch({ stopAt: null }), { stopAt: null })
  // A folder not created yet is accepted (the engine creates it); a file or a network path is not.
  const later = join(dir, 'not yet', 'notes')
  assert.deepEqual(cleanSettingsPatch({ outputDirs: { audio: later } }), { outputDirs: { audio: later } })
  assert.deepEqual(cleanSettingsPatch({ outputDirs: { audio: join(dir, 'note.md') } }), { outputDirs: {} })
  assert.deepEqual(cleanSettingsPatch({ outputDirs: { audio: '\\\\server\\share' } }), { outputDirs: {} })
})

test('speakers setting: a boolean and a count of at most two digits, nothing else', () => {
  const ok = { several: true, count: '3' }
  assert.deepEqual(cleanSettingsPatch({ speakers: ok }), { speakers: ok })
  assert.deepEqual(cleanSettingsPatch({ speakers: { several: false, count: '' } }), { speakers: { several: false, count: '' } })
  for (const bad of [null, 'several', { several: 'yes', count: '' }, { several: true }, { several: true, count: 3 }, { several: true, count: '100' }, { several: true, count: 'ab' }])
    assert.deepEqual(cleanSettingsPatch({ speakers: bad }), {})
})

test('moveDone: an absolute folder, or "" to turn it off; never relative', () => {
  assert.deepEqual(cleanSettingsPatch({ moveDone: { pdf: '' } }), { moveDone: { pdf: '' } })
  assert.deepEqual(cleanSettingsPatch({ moveDone: { pdf: 'Did' } }), { moveDone: {} })
  assert.deepEqual(cleanSettingsPatch({ outputDirs: { pdf: '' } }), { outputDirs: {} }) // only moveDone can be emptied
})

test('page ranges from the renderer', () => {
  assert.ok(isPageRange({ first: 1, last: 1 }))
  assert.ok(isPageRange({ first: 120, last: 100_000 }))
  for (const bad of [null, 'x', { first: 0, last: 2 }, { first: 3, last: 2 }, { first: 1.5, last: 2 }, { first: 1, last: 100_001 }, { first: '1', last: 2 }]) assert.ok(!isPageRange(bad), JSON.stringify(bad))
})

import { isQueuePosition } from '../src/main/safety.ts'

test('a queue position is a whole number from 0', () => {
  assert.ok(isQueuePosition(0) && isQueuePosition(7))
  for (const bad of [-1, 1.5, '2', null, undefined, Number.NaN, 1e9]) assert.equal(isQueuePosition(bad), false)
})

import { isDictationAudio } from '../src/main/safety.ts'

test('a dictated clip is a non-empty byte array of limited size', () => {
  assert.ok(isDictationAudio(new Uint8Array(100)))
  for (const bad of [new Uint8Array(0), new Uint8Array(20_000_001), new ArrayBuffer(10), 'C:\\file.wav', null]) assert.equal(isDictationAudio(bad), false)
})
