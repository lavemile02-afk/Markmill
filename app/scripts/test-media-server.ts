// Tests of the review player's local media server (src/main/mediaServer.ts), on a temporary file.
// Run: node --test scripts/test-media-server.ts   (from app/)
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { parseRange, startMediaServer } from '../src/main/mediaServer.ts'

test('ranges: open, closed, suffix, unsatisfiable', () => {
  assert.deepEqual(parseRange('bytes=0-', 10), [0, 9])
  assert.deepEqual(parseRange('bytes=2-4', 10), [2, 4])
  assert.deepEqual(parseRange('bytes=8-99', 10), [8, 9])
  assert.deepEqual(parseRange('bytes=-3', 10), [7, 9])
  assert.equal(parseRange('bytes=20-', 10), null)
  assert.equal(parseRange(undefined, 10), undefined)
  assert.equal(parseRange('items=0-1', 10), undefined)
})

test('server: token and job required, partial answers with the full size, 127.0.0.1 only', async () => {
  const root = mkdtempSync(join(tmpdir(), 'mm-media-'))
  const path = join(root, 'talk.mp3')
  writeFileSync(path, Buffer.from('0123456789'))
  const server = await startMediaServer((id) => (id === 'j1' ? { path, type: 'audio/mpeg' } : null))
  try {
    const url = server.url('j1')
    assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/[0-9a-f]{48}\/job\/j1$/)
    const whole = await fetch(url)
    assert.equal(whole.status, 200)
    assert.equal(await whole.text(), '0123456789')
    const part = await fetch(url, { headers: { range: 'bytes=2-4' } })
    assert.equal(part.status, 206)
    assert.equal(part.headers.get('content-range'), 'bytes 2-4/10')
    assert.equal(await part.text(), '234')
    assert.equal((await fetch(url, { headers: { range: 'bytes=20-' } })).status, 416)
    assert.equal((await fetch(server.url('other'))).status, 404)
    assert.equal((await fetch(url.replace(/\/[0-9a-f]{48}\//, '/' + '0'.repeat(48) + '/'))).status, 404) // wrong token
    assert.equal((await fetch(url, { method: 'POST' })).status, 404)
  } finally {
    server.close()
    rmSync(root, { recursive: true, force: true })
  }
})