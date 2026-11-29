// End-to-end check of the queue's play / pause
// on the GPU, without touching the user's state (saved first, put back at the
// end; notes and pictures go to OUT_DIR). Builds and starts the app itself,
// twice (Markmill must be closed: single instance). Usage, from app/:
//   node scripts/e2e-queue.mjs OUT_DIR LONG_PDF SHORT_PDF EPUB
// LONG_PDF: 40 pages or more, so that the pause lands in the middle.
// Checks: files added wait for Start, sorted by name; "Convert next" moves a
// file first; the EPUB converts; the queue's pause stops the long PDF at a
// checkpoint and it waits first; after a restart the queue is still paused
// and nothing starts; Resume goes on from the checkpoint to the end; the
// queue then goes back to idle.
import { spawn, spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { basename, join } from 'node:path'

const [outDir, longPdf, shortPdf, epub] = process.argv.slice(2)
const data = join(process.env.LOCALAPPDATA, 'Markmill')
const STATE = ['settings.json', 'jobs.json', 'queue.json']
const saved = {}
for (const f of STATE) {
  if (existsSync(join(data, f))) {
    copyFileSync(join(data, f), join(data, `${f}.e2e-backup`))
    saved[f] = true
  }
}
// An empty list: a file of the user's waiting in it would start with the queue.
for (const f of ['jobs.json', 'queue.json']) rmSync(join(data, f), { force: true })
rmSync(outDir, { recursive: true, force: true })
mkdirSync(outDir, { recursive: true })

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
let failed = 0
const check = (ok, label) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}`)
  if (!ok) failed++
}

const build = spawn(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['electron-vite', 'build'], { stdio: 'ignore', shell: true })
await new Promise((r) => build.on('exit', r))

// One run of the app, driven through DevTools.
async function start() {
  const app = spawn(join('node_modules', '.bin', process.platform === 'win32' ? 'electron.cmd' : 'electron'), ['.', '--remote-debugging-port=9222'], { stdio: 'ignore', shell: true })
  let page
  for (let i = 0; i < 60 && !page; i++) {
    await sleep(1000)
    try {
      page = (await (await fetch('http://127.0.0.1:9222/json')).json()).find((t) => t.type === 'page')
    } catch {
      // not up yet
    }
  }
  const ws = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((r) => ws.addEventListener('open', r, { once: true }))
  let seq = 0
  const call = (method, params = {}) =>
    new Promise((resolve) => {
      const id = ++seq
      ws.send(JSON.stringify({ id, method, params }))
      const on = (e) => {
        const m = JSON.parse(e.data)
        if (m.id === id) {
          ws.removeEventListener('message', on)
          resolve(m.result)
        }
      }
      ws.addEventListener('message', on)
    })
  const js = async (expression) => {
    const r = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
    if (r?.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? 'evaluation failed')
    return r?.result?.value
  }
  const stop = async () => {
    call('Browser.close').catch(() => {})
    await sleep(3000)
    ws.close()
    if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(app.pid), '/t', '/f'], { stdio: 'ignore' })
    else app.kill()
    await sleep(3000)
  }
  await sleep(1500)
  return { js, stop }
}

const jobOf = async (js, file) => [...(await js('window.markmill.jobs()'))].reverse().find((j) => j.input === file)
async function waitFor(js, file, pred, timeoutS, what) {
  const t0 = Date.now()
  for (;;) {
    const job = await jobOf(js, file)
    if (job && pred(job)) return job
    if ((Date.now() - t0) / 1000 > timeoutS) throw new Error(`timeout waiting for ${what} (${job?.status} ${job?.message})`)
    await sleep(1000)
  }
}

let run
try {
  // 1. Added files wait for Start, sorted by name; "Convert next"
  run = await start()
  let { js } = run
  await js(`window.markmill.saveSettings({ outputDirs: { pdf: ${JSON.stringify(outDir)} }, imagesDir: '', quality: 'fast', equations: null, stopAt: null })`)
  await js(`window.markmill.addJobs('pdf', ${JSON.stringify([shortPdf, longPdf, epub])})`)
  await sleep(4000)
  let jobs = (await js('window.markmill.jobs()')).filter((j) => [shortPdf, longPdf, epub].includes(j.input))
  check(jobs.length === 3 && jobs.every((j) => j.status === 'queued'), `added files wait (${jobs.map((j) => j.status)})`)
  check((await js('window.markmill.queueState()')).mode === 'idle', 'the queue waits for Start')
  // By path: folder, then name (inputs.ts)
  const paths = jobs.map((j) => j.input)
  check(JSON.stringify(paths) === JSON.stringify([...paths].sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }))), `sorted by path: ${paths.map((p) => basename(p)).join(' | ')}`)
  const short = jobs.find((j) => j.input === shortPdf)
  await js(`window.markmill.moveJob(${JSON.stringify(short.id)}, 0)`)
  jobs = (await js('window.markmill.jobs()')).filter((j) => j.status === 'queued')
  check(jobs[0]?.input === shortPdf, `"Convert next" puts it first (${basename(jobs[0]?.input ?? '')})`)

  // 2. Start: the short PDF, then the queue goes on in order
  await js('window.markmill.playQueue()')
  check((await js('window.markmill.queueState()')).mode === 'playing', 'Start: the queue plays')
  let job = await waitFor(js, shortPdf, (j) => ['done', 'failed'].includes(j.status), 600, 'the short PDF')
  check(job.status === 'done', `short PDF converted first (${job.error ?? job.message})`)
  const order = jobs.slice(1).map((j) => j.input) // the epub and the long PDF, by name
  const firstLong = order.indexOf(longPdf) === 0
  if (!firstLong) {
    job = await waitFor(js, epub, (j) => ['done', 'failed'].includes(j.status), 600, 'the EPUB')
    check(job.status === 'done' && job.report?.format === 'epub', `EPUB converted (${job.report?.chapters_in} chapters, ${job.report?.pictures} pictures, ${job.error ?? job.message})`)
  }

  // 3. Pause the whole queue in the middle of the long PDF
  job = await waitFor(js, longPdf, (j) => j.status === 'running' && j.done >= 8, 900, 'the long PDF to pass its first pages')
  await js('window.markmill.pauseQueue()')
  check((await js('window.markmill.queueState()')).mode === 'paused', 'Pause: the queue is paused')
  job = await waitFor(js, longPdf, (j) => j.status !== 'running' && j.status !== 'stopping', 600, 'the long PDF to stop')
  const pausedAt = job.done
  check(job.status === 'queued' && pausedAt > 0 && pausedAt < job.total, `long PDF stopped at a checkpoint and waits first (${job.status}, ${pausedAt}/${job.total}: ${job.message})`)
  await sleep(8000)
  job = await jobOf(js, longPdf)
  check(job.status === 'queued', 'nothing starts while paused')
  await run.stop()

  // 4. Restart: still paused
  run = await start()
  js = run.js
  await sleep(6000)
  check((await js('window.markmill.queueState()')).mode === 'paused', 'after a restart the queue is still paused')
  job = await jobOf(js, longPdf)
  check(job.status === 'queued', `the long PDF still waits (${job.status})`)

  // 5. Resume: from the checkpoint to the end
  await js('window.markmill.playQueue()')
  job = await waitFor(js, longPdf, (j) => j.status === 'running' && j.done > 0, 300, 'the long PDF to resume')
  check(job.done >= pausedAt - 8, `resumed from its checkpoint (${job.done}/${job.total}, paused at ${pausedAt})`)
  job = await waitFor(js, longPdf, (j) => ['done', 'failed'].includes(j.status), 1800, 'the long PDF to finish')
  // Not job.total: after the pages, it counts the equations being read.
  check(job.status === 'done' && job.report?.pages_out === job.report?.pages_in, `long PDF finished (${job.report?.pages_out}/${job.report?.pages_in} pages, ${job.error ?? job.message})`)
  if (firstLong) {
    job = await waitFor(js, epub, (j) => ['done', 'failed'].includes(j.status), 600, 'the EPUB')
    check(job.status === 'done' && job.report?.format === 'epub', `EPUB converted (${job.report?.chapters_in} chapters, ${job.report?.pictures} pictures, ${job.error ?? job.message})`)
  }
  await sleep(2000)
  check((await js('window.markmill.queueState()')).mode === 'idle', 'nothing left: the queue is idle again')
} catch (err) {
  check(false, String(err))
} finally {
  if (run) await run.stop()
  for (const f of Object.keys(saved)) copyFileSync(join(data, `${f}.e2e-backup`), join(data, f)) // the user's state, as it was
  for (const f of Object.keys(saved)) rmSync(join(data, `${f}.e2e-backup`), { force: true })
  for (const f of STATE) if (!saved[f]) rmSync(join(data, f), { force: true }) // created by the test
}
console.log(failed ? `${failed} check(s) failed` : 'all checks passed')
process.exit(failed ? 1 : 0)
