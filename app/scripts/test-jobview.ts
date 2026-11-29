// Unit tests of the taskbar state and finished-job detection (no Electron needed).
// Run: node --test scripts/test-jobview.ts   (from app/)
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Job } from '../src/shared/types.ts'
import { batchNotice, newlyFinished, taskbarState } from '../src/main/jobview.ts'

const job = (id: string, status: Job['status'], done = 0, total = 0): Job => ({ id, tool: 'pdf', input: `C:/x/${id}.pdf`, outputDir: 'C:/o', status, done, total, message: '', createdAt: 0 })

test('taskbar shows the running job, waiting work, or nothing', () => {
  assert.deepEqual(taskbarState([job('a', 'done'), job('b', 'running', 3, 12)]), { progress: 0.25, mode: 'normal' })
  assert.deepEqual(taskbarState([job('b', 'running')]), { progress: 2, mode: 'indeterminate' })
  assert.deepEqual(taskbarState([job('c', 'queued')]), { progress: 2, mode: 'indeterminate' })
  assert.deepEqual(taskbarState([job('d', 'done'), job('e', 'paused')]), { progress: -1, mode: 'none' })
  // Waiting for Start: no bar.
  assert.deepEqual(taskbarState([job('c', 'queued')], false), { progress: -1, mode: 'none' })
})

test('only jobs that changed to done or failed are reported, once', () => {
  const before = new Map<string, Job['status']>([['a', 'running'], ['b', 'done'], ['c', 'running']])
  const now = [job('a', 'done'), job('b', 'done'), job('c', 'failed'), job('new', 'done')]
  assert.deepEqual(newlyFinished(before, now).map((j) => j.id), ['a', 'c'])
})

import { limiter } from '../src/main/jobview.ts'

test('the limiter never runs more than n tasks at once, and runs them all in order', async () => {
  const limit = limiter(2)
  let active = 0
  let peak = 0
  const order: number[] = []
  const task = (i: number) => async () => {
    active++
    peak = Math.max(peak, active)
    await new Promise((r) => setTimeout(r, 5))
    order.push(i)
    active--
    return i
  }
  const results = await Promise.all([0, 1, 2, 3, 4, 5].map((i) => limit(task(i))))
  assert.deepEqual(results, [0, 1, 2, 3, 4, 5])
  assert.equal(peak, 2)
  assert.equal(order.length, 6)
})

test('a failing task frees its slot', async () => {
  const limit = limiter(1)
  await assert.rejects(limit(async () => { throw new Error('x') }))
  assert.equal(await limit(async () => 7), 7)
})

import { restartStreak } from '../src/main/jobview.ts'

test('restarts are counted in a row only while nothing moves', () => {
  assert.deepEqual(restartStreak({ done: 8 }), { streak: 1, done: 8 })
  assert.deepEqual(restartStreak({ done: 8, restartStreak: 1, restartDone: 8 }), { streak: 2, done: 8 })
  assert.deepEqual(restartStreak({ done: 16, restartStreak: 2, restartDone: 8 }), { streak: 1, done: 16 })
})

test('one notification per batch, when the queue is empty', () => {
  const j = (id: string, status: Job['status'], error?: string): Job => ({ id, tool: 'pdf', input: `C:/x/${id}.pdf`, outputDir: '', status, done: 0, total: 0, message: '', createdAt: 0, error })
  assert.equal(batchNotice([j('a', 'done')], [j('a', 'done'), j('b', 'queued')]), null)
  assert.deepEqual(batchNotice([j('a', 'done')], [j('a', 'done')]), { title: 'Conversion finished', body: 'a.pdf', silent: true })
  const n = batchNotice([j('a', 'done'), j('b', 'failed', 'x'), j('c', 'done')], [j('a', 'done'), j('b', 'failed'), j('c', 'done')])
  assert.equal(n?.title, '2 of 3 files converted')
  assert.equal(n?.body, 'Failed: b.pdf')
  assert.equal(n?.silent, false)
})
