// Tests of the page range typed in the PDF panel (src/shared/pageRange.ts).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseRange } from '../src/shared/pageRange.ts'

test('empty: all pages; one side: to the end or from the start', () => {
  assert.deepEqual(parseRange({ first: '', last: '' }), { pages: null })
  assert.deepEqual(parseRange({ first: '120', last: '' }), { pages: { first: 120, last: 100_000 } })
  assert.deepEqual(parseRange({ first: '', last: '30' }), { pages: { first: 1, last: 30 } })
  assert.deepEqual(parseRange({ first: ' 5 ', last: '5' }), { pages: { first: 5, last: 5 } })
})

test('nonsense is refused with a message', () => {
  for (const [first, last] of [['0', '3'], ['9', '3'], ['2.5', '4'], ['a', '4'], ['1', '200000']]) {
    assert.ok(parseRange({ first, last }).error, `${first}-${last}`)
  }
})
