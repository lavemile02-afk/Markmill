// Unit tests of the timer's final action (main/sleep.ts). Run: node --test scripts/test-sleep.ts (from app/)
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readyToSleep, sleepCommand } from '../src/main/sleep.ts'
import type { Job } from '../src/shared/types.ts'

const job = (status: Job['status']): Job => ({ id: status, tool: 'pdf', input: 'a.pdf', outputDir: 'o', status, done: 0, total: 0, message: '', createdAt: 0 })

test('sleep waits for the file in progress to stop at its checkpoint', () => {
  assert.equal(readyToSleep(true, [job('stopping'), job('queued')]), false)
  assert.equal(readyToSleep(true, [job('paused'), job('queued')]), true)
  assert.equal(readyToSleep(false, [job('done')]), false)
})

test('Windows asks for sleep, not hibernation', () => {
  const [cmd, args] = sleepCommand('win32')!
  assert.equal(cmd, 'powershell.exe')
  assert.match(args.join(' '), /SetSuspendState\('Suspend'/)
  assert.equal(sleepCommand('aix'), null)
})
