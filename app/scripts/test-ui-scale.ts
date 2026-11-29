// Run: node --test scripts/test-ui-scale.ts   (from app/)
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { clampUiScale, isUiScale } from '../src/shared/uiScale.ts'

test('clamp rounds to one decimal and keeps 0.8 to 2.0', () => {
  assert.equal(clampUiScale(1 + 0.1 + 0.1), 1.2)
  assert.equal(clampUiScale(0.1), 0.8)
  assert.equal(clampUiScale(5), 2)
  assert.equal(clampUiScale(1.04), 1)
})

test('only bounded numbers on a step are valid', () => {
  for (const ok of [0.8, 1, 1.5, 2, 0.1 + 0.7, 1.1 + 0.1]) assert.ok(isUiScale(ok), String(ok))
  for (const bad of [0.7, 2.1, 1.25, NaN, Infinity, '1', null, undefined]) assert.equal(isUiScale(bad), false, String(bad))
})
