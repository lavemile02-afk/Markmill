// Technical log on disk (one file per day in %LOCALAPPDATA%\Markmill\logs),
// so that the diagnostic of an engine that stopped is kept after the app closes.
import { appendFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { logsDir } from './paths'

export function appendLog(line: string): void {
  try {
    mkdirSync(logsDir, { recursive: true })
    const day = new Date().toISOString().slice(0, 10)
    appendFileSync(join(logsDir, `markmill-${day}.log`), `${new Date().toISOString()} ${line}\n`)
  } catch {
    // the log must never break the app
  }
}
