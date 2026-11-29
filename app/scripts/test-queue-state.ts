// Unit tests of the queue's play / pause.
// Run: node --test scripts/test-queue-state.ts (from app/)
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { heldByTimer, IDLE, loadQueueState, pause, play, queueBanner, settle, stoppedStatus, timerChanged } from '../src/shared/queueState.ts'
import type { Job } from '../src/shared/types.ts'

const job = (id: string, status: Job['status']): Job => ({ id, tool: 'pdf', input: id, outputDir: 'o', status, done: 0, total: 0, message: '', createdAt: 0 })

test('files added to an idle queue wait for Start', () => {
  assert.deepEqual(queueBanner(IDLE, [job('a', 'queued'), job('b', 'queued')]), { button: 'start', text: '2 files waiting: press Start to begin' })
  assert.deepEqual(queueBanner(IDLE, [job('a', 'done')]), { button: null, text: '' })
})

test('a playing queue shows Pause; a paused one shows Resume', () => {
  assert.equal(queueBanner({ mode: 'playing' }, [job('a', 'running')]).button, 'pause')
  assert.deepEqual(queueBanner(pause(null, 0), [job('a', 'queued')]), { button: 'resume', text: 'Paused: 1 file waiting. Press Resume to go on' })
  assert.match(queueBanner(heldByTimer(), [job('a', 'queued')]).text, /^Stopped by the timer/)
  // The current file still stopping after a pause: Resume already offered.
  assert.equal(queueBanner(pause(null, 0), [job('a', 'stopping')]).button, 'resume')
})

test('a pause freezes the timer and Resume starts it again with the time it had left', () => {
  const paused = pause(10_000, 4_000)
  assert.deepEqual(paused, { mode: 'paused', timerLeftMs: 6_000 })
  // Resumed an hour later: the deadline moves by the same hour.
  assert.deepEqual(play(paused, 3_604_000), { state: { mode: 'playing' }, stopAt: 3_610_000 })
  // No timer, or one already past: nothing to freeze, nothing to move.
  assert.deepEqual(pause(null, 4_000), { mode: 'paused' })
  assert.deepEqual(pause(1_000, 4_000), { mode: 'paused' })
  assert.deepEqual(play(IDLE, 5), { state: { mode: 'playing' } })
})

test('a timer set or cancelled while paused is frozen from then', () => {
  assert.deepEqual(timerChanged(pause(null, 0), 9_000, 1_000), { mode: 'paused', timerLeftMs: 8_000 })
  assert.deepEqual(timerChanged({ mode: 'paused', timerLeftMs: 5 }, null, 1_000), { mode: 'paused' })
  // Playing or idle: the timer runs on the clock.
  const playing = { mode: 'playing' } as const
  assert.equal(timerChanged(playing, 9_000, 1_000), playing)
})

test('a playing queue with nothing left goes back to idle', () => {
  const playing = { mode: 'playing' } as const
  assert.equal(settle(playing, [job('a', 'queued')]), playing)
  assert.equal(settle(playing, [job('a', 'stopping')]), playing)
  assert.deepEqual(settle(playing, [job('a', 'done'), job('b', 'paused')]), IDLE)
  const paused = pause(null, 0)
  assert.equal(settle(paused, []), paused)
})

test('a file stopped by the queue pause waits again; one stopped alone is paused', () => {
  assert.equal(stoppedStatus('a', 'a'), 'queued')
  assert.equal(stoppedStatus('a', null), 'paused')
  assert.equal(stoppedStatus('a', 'b'), 'paused')
})

test('the saved state is read back, and anything odd is idle', () => {
  assert.deepEqual(loadQueueState({ mode: 'paused', timerLeftMs: 42, reason: 'timer' }), { mode: 'paused', reason: 'timer', timerLeftMs: 42 })
  assert.deepEqual(loadQueueState({ mode: 'playing', timerLeftMs: 42 }), { mode: 'playing' })
  assert.deepEqual(loadQueueState({ mode: 'run' }), IDLE)
  assert.deepEqual(loadQueueState(null), IDLE)
  assert.deepEqual(loadQueueState({ mode: 'paused', timerLeftMs: -3 }), { mode: 'paused' })
})
