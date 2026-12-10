// Clean-machine test driver (docs/testing/clean-machine.md). It runs inside the
// test VM with the installed app's own Node runtime, so the guest needs nothing:
//   set ELECTRON_RUN_AS_NODE=1
//   "%LOCALAPPDATA%\Programs\Markmill\Markmill.exe" vm-test.mjs PHASE OUT_DIR SHORT_PDF LONG_PDF
// Markmill itself must be running with --remote-debugging-port=9222.
// Phases (the app is closed and reopened by the caller between them):
//   install  install the PDF component through the app, timed
//   convert  convert SHORT_PDF; start LONG_PDF and stop it after its first chunk
//   resume   after a restart: LONG_PDF is still listed as paused; resume it to the end
//   busy     start LONG_PDF again and return as soon as it is converting
//   quit     close the window, like the user clicking its close button
// Prints PASS/FAIL lines and a JSON summary; exit code 1 if a check failed.
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { basename, join } from 'node:path'

const [phase, outDir, shortPdf, longPdf] = process.argv.slice(2)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const summary = { phase }

let targets
for (let i = 0; ; i++) {
  try {
    targets = await (await fetch('http://127.0.0.1:9222/json')).json()
    if (targets.some((t) => t.type === 'page')) break
  } catch {
    // app still starting
  }
  if (i > 120) throw new Error('Markmill DevTools endpoint not reachable')
  await sleep(1000)
}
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
const check = (ok, label) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}`)
  if (!ok) process.exitCode = 1
}
const findJob = async (file) => [...(await js('window.markmill.jobs()'))].reverse().find((j) => j.input === file)
async function waitJob(file, statuses, timeoutS) {
  const t0 = Date.now()
  for (;;) {
    const job = await findJob(file)
    if (job && statuses.includes(job.status)) return job
    if ((Date.now() - t0) / 1000 > timeoutS) throw new Error(`Timeout waiting for ${statuses} on ${basename(file)} (last: ${job?.status} ${job?.message})`)
    await sleep(3000)
  }
}
async function waitConverting(file) {
  for (;;) {
    const j = await findJob(file)
    if (!j || (j.status === 'running' && j.done > 0) || ['done', 'failed'].includes(j.status)) return j
    await sleep(1000)
  }
}
await js('window.__logs ??= (window.markmill.onLog((l) => window.__logs.push(l)), [])')

if (phase === 'install') {
  const t0 = Date.now()
  await js(`window.markmill.installComponent('pdf-docling')`)
  const status = await js(`window.markmill.componentStatus('pdf-docling')`)
  summary.install_s = Math.round((Date.now() - t0) / 1000)
  check(status.installed, `PDF component installed in ${summary.install_s} s`)
  if (!status.installed) summary.logs = (await js('window.__logs')).slice(-40)
} else if (phase === 'convert') {
  await js(`window.markmill.saveSettings({ outputDirs: { pdf: ${JSON.stringify(outDir)} }, quality: 'fast', equations: true })`)
  for (const f of [shortPdf, longPdf]) rmSync(join(outDir, basename(f).replace(/\.pdf$/i, '.md')), { force: true })
  const t0 = Date.now()
  await js(`window.markmill.addJobs('pdf', [${JSON.stringify(shortPdf)}])`)
  await js('window.markmill.playQueue()') // added files wait for Start
  const job = await waitJob(shortPdf, ['done', 'failed'], 3600)
  summary.short_s = Math.round((Date.now() - t0) / 1000)
  summary.short_report = job.report
  const md = join(outDir, basename(shortPdf).replace(/\.pdf$/i, '.md'))
  check(job.status === 'done', `short PDF converted in ${summary.short_s} s (${job.message ?? ''})`)
  check(existsSync(md) && readFileSync(md, 'utf-8').trim().length > 200, 'Markdown file written and not empty')
  check(!(job.report?.warnings ?? []).length, `report without warnings ${JSON.stringify(job.report?.warnings ?? [])}`)
  await js(`window.markmill.addJobs('pdf', [${JSON.stringify(longPdf)}])`)
  await js('window.markmill.playQueue()') // added files wait for Start
  const running = await waitConverting(longPdf)
  await js(`window.markmill.stopJob(${JSON.stringify(running.id)}, 'after_unit')`)
  const paused = await waitJob(longPdf, ['paused', 'done', 'failed'], 3600)
  summary.paused_at = `${paused.done}/${paused.total}`
  check(paused.status === 'paused', `long PDF paused after stop (at ${summary.paused_at})`)
} else if (phase === 'resume') {
  let job = await findJob(longPdf)
  check(job?.status === 'paused', `after restart, long PDF still listed as paused (${job?.status} ${job?.done}/${job?.total})`)
  const t0 = Date.now()
  await js(`window.markmill.resumeJob(${JSON.stringify(job.id)})`)
  await js('window.markmill.playQueue()') // added files wait for Start
  job = await waitJob(longPdf, ['done', 'failed'], 7200)
  summary.resume_s = Math.round((Date.now() - t0) / 1000)
  summary.long_report = job.report
  check(job.status === 'done', `long PDF resumed and finished in ${summary.resume_s} s`)
} else if (phase === 'busy') {
  await js(`window.markmill.addJobs('pdf', [${JSON.stringify(longPdf)}])`)
  await js('window.markmill.playQueue()') // added files wait for Start
  const j = await waitConverting(longPdf)
  check(j?.status === 'running', `long PDF converting (${j?.done}/${j?.total})`)
} else if (phase === 'audio') {
  // OUT_DIR and SHORT_PDF stand for the output folder and the audio file here.
  const audio = shortPdf
  let t0 = Date.now()
  await js(`window.markmill.installComponent('audio-cohere')`)
  const status = await js(`window.markmill.componentStatus('audio-cohere')`)
  summary.audio_install_s = Math.round((Date.now() - t0) / 1000)
  check(status.installed, `speech component installed in ${summary.audio_install_s} s`)
  if (!status.installed) summary.logs = (await js('window.__logs')).slice(-40)
  await js(`window.markmill.saveSettings({ outputDirs: { audio: ${JSON.stringify(outDir)} }, language: 'en', timestamps: true, srt: true })`)
  t0 = Date.now()
  await js(`window.markmill.addJobs('audio', [${JSON.stringify(audio)}])`)
  await js('window.markmill.playQueue()') // added files wait for Start
  const job = await waitJob(audio, ['done', 'failed'], 3600)
  summary.audio_s = Math.round((Date.now() - t0) / 1000)
  summary.audio_report = job.report
  summary.audio_estimate = job.estimate
  check(job.status === 'done', `audio transcribed in ${summary.audio_s} s (${job.error ?? job.message})`)
  check(Number(job.report?.words) > 50, `transcript has ${job.report?.words} words`)
} else if (phase === 'quit') {
  ws.send(JSON.stringify({ id: ++seq, method: 'Runtime.evaluate', params: { expression: 'setTimeout(() => window.close(), 200)' } }))
  await sleep(1000)
  console.log('window closed')
} else {
  throw new Error(`Unknown phase ${phase}`)
}
console.log(JSON.stringify(summary))
ws.close()
