// Serves the audio of finished jobs to the review mode's player.
//
// A custom protocol (protocol.handle) could not do it: Chromium's player lost
// the file size of partial (206) answers and failed on seeks ("FFmpegDemuxer:
// data source error", 2026-10-13, Electron 44). Plain HTTP ranges work, so a
// tiny server answers on 127.0.0.1 only, on a random port, and every URL holds
// a random token drawn at start: nothing but the input of an
// audio job in the list can be read, and only from this computer.
import { randomBytes } from 'node:crypto'
import { createReadStream, statSync } from 'node:fs'
import { createServer } from 'node:http'
import type { IncomingMessage, Server, ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'

export type FileFor = (jobId: string) => { path: string; type: string } | null

export interface MediaServer {
  url(jobId: string): string
  close(): void
}

// One range header ("bytes=a-b", "bytes=a-", "bytes=-n") against a size: [start, end] or null (unsatisfiable).
export function parseRange(header: string | undefined, size: number): [number, number] | null | undefined {
  if (!header) return undefined
  const m = /^bytes=(\d*)-(\d*)$/.exec(header)
  if (!m || (!m[1] && !m[2])) return undefined
  let start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]))
  let end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1
  if (!m[1]) end = size - 1
  if (start > end || start >= size) return null
  return [start, end]
}

export function handle(req: IncomingMessage, res: ServerResponse, token: string, fileFor: FileFor): void {
  const parts = (req.url ?? '').split('?')[0].split('/') // "", token, "job", id
  const file = req.method === 'GET' || req.method === 'HEAD' ? (parts[1] === token && parts[2] === 'job' && parts.length === 4 ? fileFor(decodeURIComponent(parts[3])) : null) : null
  if (!file) {
    res.writeHead(404).end()
    return
  }
  let size: number
  try {
    size = statSync(file.path).size
  } catch {
    res.writeHead(404).end()
    return
  }
  const range = parseRange(req.headers.range, size)
  if (range === null) {
    res.writeHead(416, { 'Content-Range': `bytes */${size}` }).end()
    return
  }
  const [start, end] = range ?? [0, size - 1]
  res.writeHead(range ? 206 : 200, {
    'Content-Type': file.type,
    'Content-Length': String(end - start + 1),
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'no-store',
    ...(range ? { 'Content-Range': `bytes ${start}-${end}/${size}` } : {})
  })
  if (req.method === 'HEAD') {
    res.end()
    return
  }
  const stream = createReadStream(file.path, { start, end })
  stream.on('error', () => res.destroy())
  res.on('close', () => stream.destroy()) // the player cancels requests when it seeks
  stream.pipe(res)
}

export async function startMediaServer(fileFor: FileFor): Promise<MediaServer> {
  const token = randomBytes(24).toString('hex')
  const server: Server = createServer((req, res) => handle(req, res, token, fileFor))
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => resolve())
  })
  const { port } = server.address() as AddressInfo
  return {
    url: (jobId) => `http://127.0.0.1:${port}/${token}/job/${encodeURIComponent(jobId)}`,
    close: () => server.close()
  }
}
