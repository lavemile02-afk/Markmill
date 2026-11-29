// Unit test of the on-screen queue order. Run: node --test scripts/test-queue-order.ts (from app/)
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { estimateSeconds, orderJobs } from '../src/shared/queueOrder.ts'
import type { Job } from '../src/shared/types.ts'

const job = (id: string, status: Job['status']): Job => ({ id, tool: 'pdf', input: id, outputDir: 'o', status, done: 0, total: 0, message: '', createdAt: 0 })

test('running first, then waiting in run order, then attention, then finished latest first', () => {
  const jobs = [job('d1', 'done'), job('q1', 'queued'), job('d2', 'done'), job('r', 'running'), job('q2', 'queued'), job('f', 'failed')]
  assert.deepEqual(orderJobs(jobs).map((j) => j.id), ['r', 'q1', 'q2', 'f', 'd2', 'd1'])
})

import { queueSecondsLeft } from '../src/shared/queueOrder.ts'

test('time left sums the waiting files and the rest of the running one', () => {
  const a = { ...job('a', 'running'), done: 1, total: 4, estimate: { fast: 100, high: 200, detail: '' } }
  const b = { ...job('b', 'queued'), estimate: { fast: 50, high: 80, highBy: { 'pdf-paddleocr-vl': 90 }, detail: '' } }
  const c = job('c', 'queued')
  const d = { ...job('d', 'done'), estimate: { fast: 999, detail: '' } }
  assert.deepEqual(queueSecondsLeft([a, b, c, d], 'fast'), { seconds: 75 + 50, unknown: 1 })
  assert.deepEqual(queueSecondsLeft([a, b], 'high', 'pdf-paddleocr-vl'), { seconds: 150 + 90, unknown: 0 })
})

test('the running file counts at its measured speed', () => {
  const now = 1_000_000
  const run = { id: 'r', tool: 'pdf', input: 'r.pdf', outputDir: '', status: 'running', done: 30, total: 120, message: '', createdAt: 0, stage: 'convert', stageStart: { at: now - 300_000, done: 0 }, estimate: { fast: 60, detail: '' } } as Job
  // 10 s per page measured, 90 pages left; the estimate (60 s) is ignored.
  assert.equal(Math.round(queueSecondsLeft([run], 'fast', undefined, now).seconds), 900)
})

import { moveWaiting } from '../src/shared/queueOrder.ts'

test('a waiting file moves among the waiting files only; the others keep their place', () => {
  const jobs = [job('d', 'done'), job('a', 'queued'), job('r', 'running'), job('b', 'queued'), job('p', 'paused'), job('c', 'queued')]
  const ids = (list: Job[]): string[] => list.map((j) => j.id)
  assert.deepEqual(ids(moveWaiting(jobs, 'c', 0)), ['d', 'c', 'r', 'a', 'p', 'b'])
  assert.deepEqual(ids(moveWaiting(jobs, 'a', 1)), ['d', 'b', 'r', 'a', 'p', 'c'])
  // Past the end: last. The order on screen follows.
  assert.deepEqual(ids(moveWaiting(jobs, 'a', 99)), ['d', 'b', 'r', 'c', 'p', 'a'])
  assert.deepEqual(ids(orderJobs(moveWaiting(jobs, 'c', 0))).slice(0, 4), ['r', 'c', 'a', 'b'])
})

test('running, finished and unknown files do not move; a move to the same place changes nothing', () => {
  const jobs = [job('a', 'queued'), job('r', 'running'), job('d', 'done')]
  assert.equal(moveWaiting(jobs, 'r', 0), jobs)
  assert.equal(moveWaiting(jobs, 'd', 0), jobs)
  assert.equal(moveWaiting(jobs, 'x', 0), jobs)
  assert.equal(moveWaiting(jobs, 'a', 0), jobs)
})

test('files added later go after an order chosen by hand', () => {
  // The queue appends each addition (jobs.ts add): a hand-made order stays first.
  const chosen = moveWaiting([job('a', 'queued'), job('b', 'queued')], 'b', 0)
  const later = [...chosen, job('c', 'queued')]
  assert.deepEqual(orderJobs(later).map((j) => j.id), ['b', 'a', 'c'])
})

test('the estimate follows the quality and the chosen high-quality engine', () => {
  const j = { ...job('a', 'queued'), estimate: { fast: 10, high: 50, highBy: { 'pdf-paddleocr-vl': 50, 'pdf-unlimited-ocr': 30 }, detail: '' } }
  assert.equal(estimateSeconds(j, { quality: 'fast' }), 10)
  assert.equal(estimateSeconds(j, { quality: 'high' }), 50)
  assert.equal(estimateSeconds(j, { quality: 'high', hqEngine: 'pdf-unlimited-ocr' }), 30)
  assert.equal(estimateSeconds({ ...j, tool: 'audio' }, { quality: 'high' }), 10)
  assert.equal(estimateSeconds(job('b', 'queued'), { quality: 'high' }), undefined)
})
