// End-to-end test of "High quality" PDF conversion with the PaddleOCR-VL
// extension, through the running app (DevTools). NVIDIA GPU needed.
// Start the app with: npx electron-vite dev -- --remote-debugging-port=9222
// Usage: node scripts/e2e-hq.mjs OUTPUT_DIR SCANNED_PDF
// Checks: the extension is reported as supported and installs; a scanned PDF
// converted in "High quality" mode has its pages read by the extension.
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { basename, join } from 'node:path'

const [outDir, pdf] = process.argv.slice(2)
const targets = await (await fetch('http://127.0.0.1:9222/json')).json()
const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl)
await new Promise((r) => ws.addEventListener('open', r, { once: true }))
let seq = 0
async function js(expr) {
  const id = ++seq
  ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression: expr, awaitPromise: true, returnByValue: true } }))
  for (;;) {
    const msg = await new Promise((r) => ws.addEventListener('message', (e) => r(JSON.parse(e.data)), { once: true }))
    if (msg.id === id) {
      if (msg.result?.exceptionDetails) throw new Error(msg.result.exceptionDetails.exception?.description ?? 'evaluation failed')
      return msg.result?.result?.value
    }
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const check = (ok, label) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}`)
  if (!ok) process.exitCode = 1
}

const tools = await js('window.markmill.tools()')
check((tools.find((t) => t.id === 'pdf')?.extensions ?? []).includes('pdf-paddleocr-vl'), 'PDF tool lists the extension')
let status = await js(`window.markmill.componentStatus('pdf-paddleocr-vl')`)
check(status.supported, 'extension supported on this computer (NVIDIA GPU)')
let t0 = Date.now()
await js(`window.markmill.installComponent('pdf-paddleocr-vl')`)
status = await js(`window.markmill.componentStatus('pdf-paddleocr-vl')`)
check(status.installed, `extension installed (${((Date.now() - t0) / 1000).toFixed(0)} s)`)

await js(`window.markmill.saveSettings({ outputDirs: { pdf: ${JSON.stringify(outDir)} }, imagesDir: '', quality: 'high', equations: null, images: true })`)
const md = join(outDir, basename(pdf).replace(/\.pdf$/i, '.md'))
rmSync(md, { force: true })
t0 = Date.now()
await js(`window.markmill.addJobs('pdf', [${JSON.stringify(pdf)}])`)
await js("window.markmill.playQueue()") // added files wait for Start
let job
for (;;) {
  job = [...(await js('window.markmill.jobs()'))].reverse().find((j) => j.input === pdf)
  if (job && ['done', 'failed'].includes(job.status)) break
  if (Date.now() - t0 > 1_800_000) break
  await sleep(3000)
}
check(job?.status === 'done', `converted in High quality in ${((Date.now() - t0) / 1000).toFixed(0)} s (${job?.error ?? ''})`)
check(Number(job?.report?.hq_pages) > 0, `pages read by the extension: ${job?.report?.hq_pages}`)
check(existsSync(md) && readFileSync(md, 'utf-8').trim().length > 200, 'Markdown written')
await js(`window.markmill.saveSettings({ quality: 'fast' })`)
ws.close()
