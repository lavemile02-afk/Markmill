// Files to convert from what the user dropped or picked: files are kept if
// their extension fits the tool; a folder brings every fitting file inside it
// (sub-folders included, a few levels deep), in natural name order. The order
// is alphabetical within one addition only: the
// files of each addition go to the end of the queue, after an order chosen by hand.
import { existsSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

const MAX_DEPTH = 4
const MAX_FILES = 5000

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

function fits(path: string, exts: string[]): boolean {
  const lower = path.toLowerCase()
  return exts.some((x) => lower.endsWith(`.${x}`))
}

export function expandInputs(paths: string[], exts: string[]): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  const push = (p: string): void => {
    const key = p.toLowerCase()
    if (!seen.has(key) && out.length < MAX_FILES) {
      seen.add(key)
      out.push(p)
    }
  }
  const walk = (dir: string, depth: number): void => {
    let names: string[]
    try {
      names = readdirSync(dir).sort(collator.compare)
    } catch {
      return // unreadable folder: skipped
    }
    for (const name of names) {
      if (name.startsWith('.')) continue // hidden folders (".EnPause", ".git"…)
      const full = join(dir, name)
      let st
      try {
        st = statSync(full)
      } catch {
        continue
      }
      if (st.isDirectory()) {
        if (depth < MAX_DEPTH) walk(full, depth + 1)
      } else if (fits(full, exts)) push(full)
    }
  }
  for (const p of [...paths].sort(collator.compare)) {
    if (!existsSync(p)) continue
    const st = statSync(p)
    if (st.isDirectory()) walk(p, 1)
    else if (fits(p, exts)) push(p)
  }
  return out
}
