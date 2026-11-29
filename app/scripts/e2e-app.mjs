// End-to-end check of the app on the GPU, without touching the user's state:
// settings.json and jobs.json are saved first and put back at the end; notes
// go to a temporary folder. Builds and starts the app itself (Markmill must
// be closed: single instance). Usage, from app/:
//   node scripts/e2e-app.mjs OUT_DIR PDF RANGE_PDF AUDIO
// Checks: a PDF converts and every picture link resolves; a page range gives
// "<name> (pages 5-12)" with its range in the report; an audio file
// transcribes; nothing is left running.
import { spawn, spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { basename, join } from 'node:path'

const [outDir, pdf, rangePdf, audio] = process.argv.slice(2)
const data = join(process.env.LOCALAPPDATA, 'Markmill')
const saved = {}
for (const f of ['settings.json', 'jobs.json', 'queue.json']) {
  if (existsSync(join(data, f))) {
    copyFileSync(join(data, f), join(data, `${f}.e2e-backup`))
    saved[f] = true
  }
}
rmSync(outDir, { recursive: true, force: true })
mkdirSync(join(outDir, 'pdf'), { recursive: true })
mkdirSync(join(outDir, 'audio'), { recursive: true })

const build = spawn(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['electron-vite', 'build'], { stdio: 'ignore', shell: true })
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
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
let failed = 0
const check = (ok, label) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}`)
  if (!ok) failed++
}
async function waitJob(pred, timeoutS) {
  const t0 = Date.now()
  for (;;) {
    const job = [...(await js('window.markmill.jobs()'))].reverse().find(pred)
    if (job && ['done', 'failed'].includes(job.status)) return job
    if ((Date.now() - t0) / 1000 > timeoutS) throw new Error(`timeout (${job?.status} ${job?.message})`)
    await sleep(2000)
  }
}
function brokenLinks(note) {
  const text = readFileSync(note, 'utf-8')
  // Obsidian links (the default) carry the picture's name only: look in the note's pictures folder
  const pictures = join(outDir, 'pictures', `${basename(note, '.md')} images`)
  const wiki = [...text.matchAll(/!\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/g)].map((m) => m[1])
  const md = [...text.matchAll(/!\[[^\]]*\]\(<?([^)>]+)>?\)/g)].map((m) => decodeURIComponent(m[1]))
  const found = (l) => existsSync(join(note, '..', l)) || existsSync(join(pictures, l))
  return { links: wiki.length + md.length, broken: [...wiki, ...md].filter((l) => !found(l)).length }
}

try {
  await sleep(1500)
  // Pictures in the temporary folder too, never in the user's "Images go to" folder
  await js(`window.markmill.saveSettings({ outputDirs: { pdf: ${JSON.stringify(join(outDir, 'pdf'))}, audio: ${JSON.stringify(join(outDir, 'audio'))} }, imagesDir: ${JSON.stringify(join(outDir, 'pictures'))}, quality: 'fast', equations: null })`)
  // 1. A whole PDF
  await js(`window.markmill.addJobs('pdf', [${JSON.stringify(pdf)}])`)
  await js("window.markmill.playQueue()") // added files wait for Start
  let job = await waitJob((j) => j.input === pdf && !j.pages, 900)
  check(job.status === 'done', `PDF converted: ${basename(pdf)} (${job.error ?? job.message})`)
  if (job.output) {
    const l = brokenLinks(job.output)
    check(l.broken === 0, `every picture link resolves (${l.links} links)`)
  }
  // 2. A page range
  await js(`window.markmill.addJobs('pdf', [${JSON.stringify(rangePdf)}], { first: 5, last: 12 })`)
  await js("window.markmill.playQueue()") // added files wait for Start
  job = await waitJob((j) => j.input === rangePdf && j.pages, 900)
  check(job.status === 'done', `page range converted (${job.error ?? job.message})`)
  check(!!job.output && basename(job.output).includes('(pages 5-12)'), `note named after the range: ${job.output && basename(job.output)}`)
  check(JSON.stringify(job.report?.page_range) === '[5,12]' && job.report?.pages_in === 8, 'report gives the range (8 pages)')
  // 3. Audio
  await js(`window.markmill.addJobs('audio', [${JSON.stringify(audio)}])`)
  await js("window.markmill.playQueue()") // added files wait for Start
  job = await waitJob((j) => j.input === audio, 900)
  check(job.status === 'done' && !!job.output && existsSync(job.output), `audio transcribed (${job.error ?? job.message})`)
} catch (err) {
  check(false, String(err))
} finally {
  call('Browser.close').catch(() => {})
  await sleep(3000)
  ws.close()
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(app.pid), '/t', '/f'], { stdio: 'ignore' })
  else app.kill()
  await sleep(2000)
  for (const f of Object.keys(saved)) copyFileSync(join(data, `${f}.e2e-backup`), join(data, f)) // the user's state, as it was
  for (const f of Object.keys(saved)) rmSync(join(data, `${f}.e2e-backup`), { force: true })
  for (const f of ['settings.json', 'jobs.json', 'queue.json']) if (!saved[f]) rmSync(join(data, f), { force: true }) // created by the test
}
console.log(failed ? `${failed} check(s) failed` : 'all checks passed')
process.exit(failed ? 1 : 0)
