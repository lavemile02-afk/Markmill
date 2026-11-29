// The window reopens where it was, at the same size (not off-screen if a
// monitor was unplugged since).
import { BrowserWindow, screen } from 'electron'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { dataDir } from './paths'

interface State {
  x?: number
  y?: number
  width: number
  height: number
  maximized?: boolean
}

const FILE = join(dataDir, 'window.json')
const DEFAULT: State = { width: 1100, height: 760 }

export function loadWindowState(): State {
  try {
    const s = JSON.parse(readFileSync(FILE, 'utf-8')) as State
    if (!(s.width >= 400 && s.height >= 300)) return DEFAULT
    if (s.x !== undefined && s.y !== undefined) {
      const area = screen.getDisplayMatching({ x: s.x, y: s.y, width: s.width, height: s.height }).workArea
      const visible = s.x < area.x + area.width - 80 && s.x + s.width > area.x + 80 && s.y >= area.y - 20 && s.y < area.y + area.height - 80
      if (!visible) return { width: Math.min(s.width, area.width), height: Math.min(s.height, area.height) }
    }
    return s
  } catch {
    return DEFAULT
  }
}

export function trackWindowState(win: BrowserWindow): void {
  win.on('close', () => {
    try {
      const b = win.getNormalBounds()
      writeFileSync(FILE, JSON.stringify({ ...b, maximized: win.isMaximized() }))
    } catch {
      // never block closing
    }
  })
}
