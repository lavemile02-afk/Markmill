// Unit tests of the memory limits of the resource profiles (shared/resources.ts).
// Run: node --test scripts/test-resources.ts   (from app/)
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { limitsFor, machineOf, resourcesFor, resourcesMessage, suggestedLimits } from '../src/shared/resources.ts'
import { cleanSettingsPatch } from '../src/main/safety.ts'
import type { Settings } from '../src/shared/types.ts'

test('suggestions: the budgets of 0.1.0 on 16 GB, twice as much on 32 GB (same figures as resources.py)', () => {
  const at = (ramGb: number, vramGb: number | null) => (['full', 'balanced', 'background'] as const).map((p) => suggestedLimits(p, { ramGb, vramGb }))
  assert.deepEqual(at(16, 8).map((l) => l.memoryGb), [7, 5, 3.5])
  assert.deepEqual(at(32, 24).map((l) => l.memoryGb), [14.5, 10, 7])
  assert.deepEqual(at(16, 8).map((l) => l.vramGb), [6.5, 6, 3])
  assert.deepEqual(at(32, 24).map((l) => l.vramGb), [22.5, 22, 9])
  assert.deepEqual(at(8, null).map((l) => l.vramGb), [null, null, null])
  assert.equal(suggestedLimits('background', { ramGb: 4, vramGb: null }).memoryGb, 2) // floor
})

test('the user may correct the computer figures; empty means detected', () => {
  const detected = { ramGb: 31.9, vramGb: 24 }
  assert.deepEqual(machineOf({}, detected), detected)
  assert.deepEqual(machineOf({ machine: { ramGb: 64 } }, detected), { ramGb: 64, vramGb: 24 })
  assert.deepEqual(machineOf({ machine: { vramGb: 12 } }, { ramGb: 16, vramGb: null }), { ramGb: 16, vramGb: 12 })
})

test('slider values win, bounded by the floors and the computer', () => {
  const m = { ramGb: 32, vramGb: 24 }
  assert.deepEqual(limitsFor('balanced', {}, m), { memoryGb: 10, vramGb: 22 })
  assert.deepEqual(limitsFor('balanced', { limits: { balanced: { memoryGb: 20 } } }, m), { memoryGb: 20, vramGb: 22 })
  assert.deepEqual(limitsFor('balanced', { limits: { balanced: { memoryGb: 99, vramGb: 0.2 } } }, m), { memoryGb: 32, vramGb: 1 })
  assert.equal(limitsFor('full', { limits: { full: { vramGb: 8 } } }, { ramGb: 16, vramGb: null }).vramGb, null)
})

test('the job carries the profile and its budgets', () => {
  const s = { profiles: { pdf: 'background' }, machine: { ramGb: 32, vramGb: 24 } } as unknown as Settings
  assert.deepEqual(resourcesFor('pdf', s), { profile: 'background', memory_gb: 7, vram_gb: 9 })
  assert.deepEqual(resourcesFor('audio', { ...s, machine: undefined }), { profile: 'balanced' })
  assert.deepEqual(resourcesMessage('full', { memoryGb: 4, vramGb: null }), { profile: 'full', memory_gb: 4 })
})

test('settings patches: only GB figures under the known keys', () => {
  assert.deepEqual(cleanSettingsPatch({ machine: { ramGb: 32, vramGb: 24 } }), { machine: { ramGb: 32, vramGb: 24 } })
  assert.deepEqual(cleanSettingsPatch({ limits: { full: { memoryGb: 12 }, background: {} } }), { limits: { full: { memoryGb: 12 }, background: {} } })
  assert.deepEqual(cleanSettingsPatch({ machine: { ramGb: -1 } }), {})
  assert.deepEqual(cleanSettingsPatch({ machine: { cpu: 12 } }), {})
  assert.deepEqual(cleanSettingsPatch({ limits: { turbo: { memoryGb: 4 } } }), {})
  assert.deepEqual(cleanSettingsPatch({ limits: { full: { memoryGb: 'lots' } } }), {})
})
