// End-to-end test of the audio tool, through the running app (DevTools).
// Start the app with: npx electron-vite dev -- --remote-debugging-port=9222
// Usage: node scripts/e2e-audio.mjs OUTPUT_DIR AUDIO_FILE [LANGUAGE]   (default en)
// Checks: the default speech component (Cohere) installs; the file is
// transcribed to a Markdown file with frontmatter and timestamps, plus an SRT
// file. A file longer than 10 min is also stopped after its first window and resumed.
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { basename, join } from 'node:path'

const [outDir, audio, language = 'en'] = process.argv.slice(2)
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
check(tools.some((t) => t.id === 'audio'), 'audio tool is listed')
let t0 = Date.now()
await js(`window.markmill.installComponent('audio-cohere')`)
const status = await js(`window.markmill.componentStatus('audio-cohere')`)
check(status.installed, `speech component installed (${((Date.now() - t0) / 1000).toFixed(0)} s)`)

await js(`window.markmill.saveSettings({ outputDirs: { audio: ${JSON.stringify(outDir)} }, language: ${JSON.stringify(language)}, timestamps: true, srt: true })`)
const stem = basename(audio).replace(/\.[^.]+$/, '')
for (const ext of ['.md', '.srt']) rmSync(join(outDir, stem + ext), { force: true })
t0 = Date.now()
await js(`window.markmill.addJobs('audio', [${JSON.stringify(audio)}])`)
await js("window.markmill.playQueue()") // added files wait for Start
const latest = async () => [...(await js('window.markmill.jobs()'))].reverse().find((j) => j.input === audio)
let job
// Stop once the first ~10-minute window is done (files longer than 10 min), then resume.
let stoppedAt = null
for (;;) {
  job = await latest()
  if (job && ['done', 'failed'].includes(job.status)) break
  if (stoppedAt === null && job?.status === 'running' && job.done >= 600 && job.total > 900) {
    await js(`window.markmill.stopJob(${JSON.stringify(job.id)}, 'after_unit')`)
    for (;;) {
      job = await latest()
      if (['paused', 'done', 'failed'].includes(job.status)) break
      await sleep(1000)
    }
    stoppedAt = job.done
    check(job.status === 'paused' && job.done < job.total, `stopped after its first window (${job.done}/${job.total} s), status ${job.status}`)
    await js(`window.markmill.resumeJob(${JSON.stringify(job.id)})`)
  }
  if (Date.now() - t0 > 900_000) break
  await sleep(2000)
}
check(job?.status === 'done', `transcribed in ${((Date.now() - t0) / 1000).toFixed(0)} s (report ${JSON.stringify(job?.report)}${job?.error ? `, error ${job.error}` : ''})`)
// The note's own path (a long name may be shortened to fit Windows paths).
const md = job?.output ?? join(outDir, `${stem}.md`)
const text = existsSync(md) ? readFileSync(md, 'utf-8') : ''
check(text.startsWith('---\n') && /`\d\d:\d\d`/.test(text), 'Markdown has frontmatter and timestamps')
check(existsSync(md.replace(/\.md$/, '.srt')), 'SRT file written')
ws.close()
