// Unit tests of the activity orb's colour (shared/orbTone.ts).
// Run: node --test scripts/test-orb-tone.ts   (from app/)
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { initialTone, rawTone, stepTone } from '../src/shared/orbTone.ts'

const base = { loading: false, now: 100_000, lastProgressAt: 95_000, recentUnitS: [4, 5, 6], expectedUnitS: 5 }

test('loading is neutral, never red', () => {
  assert.equal(rawTone({ ...base, loading: true, lastProgressAt: 0 }).tone, 'neutral')
})

test('expected speed is green, much slower is yellow', () => {
  assert.equal(rawTone(base).tone, 'green')
  assert.equal(rawTone({ ...base, recentUnitS: [9, 10, 11] }).tone, 'yellow')
})

test('red after 5 x the median unit, but never before 60 s', () => {
  assert.equal(rawTone({ ...base, lastProgressAt: base.now - 50_000 }).tone, 'green') // 50 s > 5 x 5 s, but < 60 s
  assert.equal(rawTone({ ...base, lastProgressAt: base.now - 61_000 }).tone, 'red')
  assert.equal(rawTone({ ...base, recentUnitS: [40, 40, 40], expectedUnitS: 40, lastProgressAt: base.now - 150_000 }).tone, 'green') // < 200 s
})

test('before the first unit: red only after 5 x the expected unit', () => {
  const first = { ...base, recentUnitS: [], expectedUnitS: 30 }
  assert.equal(rawTone({ ...first, lastProgressAt: base.now - 140_000 }).tone, 'green')
  assert.equal(rawTone({ ...first, lastProgressAt: base.now - 160_000 }).tone, 'red')
})

test('low memory is yellow with advice', () => {
  const r = rawTone({ ...base, lowMemory: true })
  assert.equal(r.tone, 'yellow')
  assert.match(r.reason, /Background profile/)
})

test('hysteresis: 3 observations in a row and 10 s minimum', () => {
  let s = initialTone(0)
  s = stepTone(s, { tone: 'green', reason: '' }, 11_000)
  s = stepTone(s, { tone: 'green', reason: '' }, 12_000)
  assert.equal(s.tone, 'neutral')
  s = stepTone(s, { tone: 'green', reason: '' }, 13_000)
  assert.equal(s.tone, 'green')
  // A single yellow between greens does nothing.
  s = stepTone(s, { tone: 'yellow', reason: '' }, 30_000)
  s = stepTone(s, { tone: 'green', reason: '' }, 31_000)
  assert.equal(s.tone, 'green')
  // Three yellows, but within 10 s of the last change: wait.
  let t = stepTone(s, { tone: 'yellow', reason: '' }, 14_000)
  t = stepTone(t, { tone: 'yellow', reason: '' }, 15_000)
  t = stepTone(t, { tone: 'yellow', reason: '' }, 16_000)
  assert.equal(t.tone, 'green')
  t = stepTone(t, { tone: 'yellow', reason: '' }, 24_000)
  assert.equal(t.tone, 'yellow')
})

test('back to neutral at once (a new stage loading)', () => {
  let s = { ...initialTone(0), tone: 'green' as const }
  s = stepTone(s, { tone: 'neutral', reason: '' }, 1_000)
  assert.equal(s.tone, 'neutral')
})
