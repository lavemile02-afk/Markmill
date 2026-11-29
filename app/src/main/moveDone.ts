// "Move converted files to…" (off by default):
// after a successful conversion only, the source file goes to the chosen
// folder. Never overwrites ("name (2).pdf"); across disks, a copy checked by
// size before the original is removed. A failure leaves the file where it was.
// Asynchronous: a video copied to another disk must not freeze the window.
// Tested by scripts/test-move-done.ts.
import { existsSync } from 'node:fs'
import { copyFile, mkdir, rename, stat, unlink } from 'node:fs/promises'
import { basename, extname, join, resolve } from 'node:path'

export function freeName(dir: string, name: string): string {
  const ext = extname(name)
  const stem = basename(name, ext)
  for (let n = 1; ; n++) {
    const candidate = join(dir, n === 1 ? name : `${stem} (${n})${ext}`)
    if (!existsSync(candidate)) return candidate
  }
}

// The new path, or null when nothing was moved (already there, missing, or an error).
export async function moveDone(input: string, dir: string): Promise<string | null> {
  try {
    if (!existsSync(input)) return null
    if (resolve(input, '..').toLowerCase() === resolve(dir).toLowerCase()) return null // already in that folder
    await mkdir(dir, { recursive: true })
    const target = freeName(dir, basename(input))
    try {
      await rename(input, target)
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EXDEV') throw err
      await copyFile(input, target) // another disk
      if ((await stat(target)).size !== (await stat(input)).size) {
        await unlink(target)
        return null
      }
      await unlink(input)
    }
    return target
  } catch {
    return null
  }
}
