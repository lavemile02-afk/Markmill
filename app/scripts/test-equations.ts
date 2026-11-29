// Unit tests of the equation mode chosen for a job (shared/equations.ts).
// Run: node --test scripts/test-equations.ts   (from app/)
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { equationMode } from '../src/shared/equations.ts'
import { cleanSettingsPatch } from '../src/main/safety.ts'

test('automatic: picture, plus LaTeX only in High quality with an NVIDIA card', () => {
  assert.equal(equationMode({ quality: 'fast' }, true), 'image')
  assert.equal(equationMode({ quality: 'high' }, true), 'image+latex')
  assert.equal(equationMode({ quality: 'high' }, false), 'image')
})

test('automatic with the equation reader installed: LaTeX with the picture folded, whatever the quality', () => {
  assert.equal(equationMode({ quality: 'fast' }, true, true), 'latex')
  assert.equal(equationMode({ quality: 'high' }, true, true), 'latex')
  assert.equal(equationMode({ quality: 'fast', equations: 'image' }, true, true), 'image') // a chosen mode still wins
})

test('a chosen mode wins', () => {
  assert.equal(equationMode({ quality: 'fast', equations: 'latex' }, false), 'latex')
})

test('only known modes, or null (automatic), are accepted from the renderer', () => {
  assert.deepEqual(cleanSettingsPatch({ equations: 'image+latex' }), { equations: 'image+latex' })
  assert.deepEqual(cleanSettingsPatch({ equations: null }), { equations: null })
  assert.deepEqual(cleanSettingsPatch({ equations: true }), {})
})
