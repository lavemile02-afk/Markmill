// End-to-end test of the PDF tool, through the running app (DevTools).
// Start the app with: npx electron-vite dev -- --remote-debugging-port=9222
// Usage: node scripts/e2e-pdf.mjs OUTPUT_DIR SHORT_PDF LONG_PDF
// Checks: a short PDF converts to a non-empty Markdown file; a long PDF can
// be stopped after its first chunk ("paused"), then resumed to the end.
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { basename, join } from 'node:path'

const [outDir, shortPdf, longPdf] = process.argv.slice(2)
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
async function waitJob(file, statuses, timeoutS) {
  const t0 = Date.now()
  for (;;) {
    const jobs = await js('window.markmill.jobs()')
    const job = [...jobs].reverse().find((j) => j.input === file)
    if (job && statuses.includes(job.status)) return job
    if ((Date.now() - t0) / 1000 > timeoutS) throw new Error(`Timeout waiting for ${statuses} on ${basename(file)} (last: ${job?.status} ${job?.message})`)
    await sleep(2000)
  }
}
const check = (ok, label) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}`)
  if (!ok) process.exitCode = 1
}

await js(`window.markmill.saveSettings({ outputDirs: { pdf: ${JSON.stringify(outDir)} }, imagesDir: '', quality: 'fast', equations: null })`)
for (const f of [shortPdf, longPdf]) rmSync(join(outDir, basename(f).replace(/\.pdf$/i, '.md')), { force: true })

// 1. Short PDF
let t0 = Date.now()
await js(`window.markmill.addJobs('pdf', [${JSON.stringify(shortPdf)}])`)
await js("window.markmill.playQueue()") // added files wait for Start
let job = await waitJob(shortPdf, ['done', 'failed'], 900)
const shortMd = join(outDir, basename(shortPdf).replace(/\.pdf$/i, '.md'))
check(job.status === 'done', `short PDF converted (${((Date.now() - t0) / 1000).toFixed(0)} s, report ${JSON.stringify(job.report)})`)
check(existsSync(shortMd) && readFileSync(shortMd, 'utf-8').trim().length > 200, 'short PDF Markdown file exists and is not empty')

// 2. Long PDF: stop after the first chunk, then resume
await js(`window.markmill.addJobs('pdf', [${JSON.stringify(longPdf)}])`)
await js("window.markmill.playQueue()") // added files wait for Start
for (;;) {
  const jobs = await js('window.markmill.jobs()')
  const j = [...jobs].reverse().find((x) => x.input === longPdf)
  if (j && j.status === 'running' && j.done > 0) break
  if (j && ['done', 'failed'].includes(j.status)) break
  await sleep(1000)
}
job = [...(await js('window.markmill.jobs()'))].reverse().find((x) => x.input === longPdf)
await js(`window.markmill.stopJob(${JSON.stringify(job.id)}, 'after_unit')`)
job = await waitJob(longPdf, ['paused', 'done', 'failed'], 600)
check(job.status === 'paused', `long PDF paused after stop (at ${job.done}/${job.total} pages)`)
const pausedAt = job.done
await js(`window.markmill.resumeJob(${JSON.stringify(job.id)})`)
job = await waitJob(longPdf, ['done', 'failed'], 1800)
check(job.status === 'done', `long PDF resumed and finished (${job.total} pages, report ${JSON.stringify(job.report)})`)
check(pausedAt > 0 && pausedAt < job.total, 'it really stopped in the middle')
ws.close()
