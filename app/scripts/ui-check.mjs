// Visual check of the interface (no GPU): screenshots of every screen at
// several window sizes and display scales, in both themes, plus a list of
// screens that scroll sideways. Launches the built app itself
// (npx electron-vite build first; the installed Markmill must be closed:
// single instance). Usage, from app/: node scripts/ui-check.mjs OUT_DIR
import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const out = process.argv[2] ?? 'ui-check'
mkdirSync(out, { recursive: true })
// An app already listening on the debugging port would be photographed instead.
try {
  await fetch('http://127.0.0.1:9222/json')
  throw new Error('Something already listens on port 9222 (a Markmill left running?): close it first.')
} catch (err) {
  if (String(err.message).startsWith('Something')) throw err
}
const build = spawn(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['electron-vite', 'build'], { stdio: 'inherit', shell: true })
await new Promise((r) => build.on('exit', r))
const app = spawn(join('node_modules', '.bin', process.platform === 'win32' ? 'electron.cmd' : 'electron'), ['.', '--remote-debugging-port=9222'], { stdio: 'ignore', shell: true })

let page
for (let i = 0; i < 60 && !page; i++) {
  await new Promise((r) => setTimeout(r, 1000))
  try {
    page = (await (await fetch('http://127.0.0.1:9222/json')).json()).find((t) => t.type === 'page')
  } catch {
    // not up yet
  }
}
if (!page) throw new Error('The app did not start')
const ws = new WebSocket(page.webSocketDebuggerUrl)
await new Promise((r) => ws.addEventListener('open', r, { once: true }))
let seq = 0
function call(method, params = {}) {
  const id = ++seq
  ws.send(JSON.stringify({ id, method, params }))
  return new Promise((resolve) => {
    const on = (e) => {
      const msg = JSON.parse(e.data)
      if (msg.id === id) {
        ws.removeEventListener('message', on)
        resolve(msg.result)
      }
    }
    ws.addEventListener('message', on)
  })
}
const js = async (expression) => (await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }))?.result?.value
const wait = (ms) => new Promise((r) => setTimeout(r, ms))

// Window size in device pixels and display scale: the CSS width is size / scale.
const SIZES = [
  ['800x600', 1], // near the minimum window (720 x 500)
  ['1280x720', 1],
  ['1366x768', 1.25],
  ['1920x1080', 1],
  ['1920x1080', 1.5],
  ['2560x1440', 1],
  ['2560x1440', 2]
]
const VIEWS = {
  pdf: `document.querySelector('nav .tool')?.click()`,
  audio: `document.querySelectorAll('nav .tool')[1]?.click()`,
  'settings-general': `document.querySelector('.settings-button')?.click(); setTimeout(() => document.getElementById('tab-general')?.click(), 50)`,
  'settings-tools': `document.querySelector('.settings-button')?.click(); setTimeout(() => document.getElementById('tab-tools')?.click(), 50)`
}
const report = []
await js(`location.hash = '#demo-activity'`)
await wait(2500)
for (const theme of ['light', 'dark']) {
  await call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] })
  for (const [size, scale] of SIZES) {
    const [w, h] = size.split('x').map(Number)
    await call('Emulation.setDeviceMetricsOverride', { width: Math.round(w / scale), height: Math.round(h / scale), deviceScaleFactor: scale, mobile: false })
    for (const [view, click] of Object.entries(VIEWS)) {
      await js(click)
      await wait(500)
      const overflow = await js(`[...document.querySelectorAll('.content, body')].some((e) => e.scrollWidth > e.clientWidth + 1)`)
      const { data } = await call('Page.captureScreenshot', { format: 'png' })
      const name = `${view}-${size}@${scale}-${theme}.png`
      writeFileSync(join(out, name), Buffer.from(data, 'base64'))
      report.push({ view, size, scale, theme, overflow })
      if (overflow) console.log(`horizontal scroll: ${name}`)
    }
  }
}
writeFileSync(join(out, 'report.json'), JSON.stringify(report, null, 1))
console.log(`${report.length} screenshots in ${out}; sideways scroll on ${report.filter((r) => r.overflow).length}`)
// Quit the app itself (Browser.close), then the process tree: killing only the
// shell left Electron running (2026-10-07), and the next run, single instance,
// photographed that old build.
call('Browser.close').catch(() => {})
await new Promise((r) => setTimeout(r, 1500))
ws.close()
if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(app.pid), '/t', '/f'], { stdio: 'ignore' })
else app.kill()
process.exit(0)
