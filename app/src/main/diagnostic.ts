// "Copy diagnostic info": what a bug report needs, and nothing personal.
// Versions, hardware, installed engines and the end of today's log, with every
// path and file name removed (errors.ts sanitize). Never document content: the
// log holds engine messages and errors, not the text of the documents.
import { app } from 'electron'
import { existsSync, readFileSync } from 'node:fs'
import { cpus, homedir, release, totalmem } from 'node:os'
import { join } from 'node:path'
import { sanitize } from './errors'
import { logsDir } from './paths'

const LOG_LINES = 60

export async function diagnostic(components: string[], installed: (id: string) => boolean): Promise<string> {
  const lines = [
    `Markmill ${app.getVersion()} (Electron ${process.versions.electron}, Chromium ${process.versions.chrome}, Node ${process.versions.node})`,
    `Windows ${release()}, ${cpus()[0]?.model ?? 'unknown CPU'} (${cpus().length} threads), ${(totalmem() / 2 ** 30).toFixed(1)} GB RAM`
  ]
  try {
    const info = (await app.getGPUInfo('basic')) as { gpuDevice?: { vendorId: number; deviceId: number; driverVersion?: string; active?: boolean }[] }
    for (const g of info.gpuDevice ?? []) {
      lines.push(`GPU vendor 0x${g.vendorId.toString(16)} device 0x${g.deviceId.toString(16)}, driver ${g.driverVersion ?? '?'}${g.active ? ' (active)' : ''}`)
    }
  } catch {
    lines.push('GPU: unknown')
  }
  lines.push(`Installed: ${components.filter((id) => installed(id)).join(', ') || 'none'}`)
  const log = join(logsDir, `markmill-${new Date().toISOString().slice(0, 10)}.log`)
  if (existsSync(log)) {
    const tail = readFileSync(log, 'utf-8').split('\n').slice(-LOG_LINES).join('\n')
    lines.push('', `Last ${LOG_LINES} log lines:`, tail)
  }
  return sanitize(lines.join('\n'), homedir())
}
