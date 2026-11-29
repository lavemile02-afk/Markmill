// End-to-end check of the review mode (no GPU, no engine). It makes its own
// finished meeting (three paragraphs of one voice, two of another) in a
// temporary folder, adds it to the list, and puts Markmill's settings, list and
// queue back byte for byte at the end: no real note is touched.
// Usage, from app/ (Markmill closed: single instance):
//   node scripts/e2e-review.mjs [SCREENSHOT_PREFIX]
import { spawn, spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const shot = process.argv[2]
const dataDir = join(process.env.LOCALAPPDATA, 'Markmill')
const state = ['settings.json', 'jobs.json', 'queue.json'].map((f) => join(dataDir, f))
const saved = state.map((f) => (existsSync(f) ? readFileSync(f) : null))
if (spawnSync('tasklist', ['/fi', 'imagename eq Markmill.exe'], { encoding: 'utf-8' }).stdout.includes('Markmill.exe')) throw new Error('Close Markmill first.')

const dir = mkdtempSync(join(tmpdir(), 'mm-e2e-review-'))
const input = join(dir, 'e2e-meeting.wav')
copyFileSync(resolve('..', 'docs', 'testing', 'fixtures', 'markmill-test-audio.wav'), input)
const output = join(dir, 'e2e-meeting.md')
const srtFile = join(dir, 'e2e-meeting.srt')
const vttFile = join(dir, 'e2e-meeting.vtt')
const turns = [
  [1, 0, ['First sentence.', 'And its second cue.']],
  [2, 6, ['The second voice speaks.']],
  [1, 12, ['The first voice again.']],
  [2, 20, ['A noise nobody said.']],
  [1, 28, ['The last words.']]
]
const two = (n) => String(n).padStart(2, '0')
writeFileSync(output, `---\ntitle: e2e meeting\nspeakers: 2\n---\n\n# e2e meeting\n\n${turns.map(([s, at, texts]) => `**Speaker ${s}** \`00:${two(at)}\` ${texts.join(' ')}`).join('\n\n')}\n`)
const cues = turns.flatMap(([s, at, texts]) => texts.map((t, i) => [at + i * 2, `Speaker ${s}: ${t}`]))
writeFileSync(srtFile, cues.map(([at, t], i) => `${i + 1}\n00:00:${two(at)},000 --> 00:00:${two(at + 2)},000\n${t}\n`).join('\n'))
writeFileSync(vttFile, `WEBVTT\n\n${cues.map(([at, t]) => `00:00:${two(at)}.000 --> 00:00:${two(at + 2)}.000\n${t}\n`).join('\n')}`)
const before = readFileSync(output)
const read = (f) => readFileSync(f, 'utf-8')

const jobs = saved[1] ? JSON.parse(saved[1].toString('utf-8')) : []
// Last in the file: listed first on screen.
jobs.push({ id: 'e2e-review-meeting', tool: 'audio', input, outputDir: dir, status: 'done', done: 1, total: 1, message: '', createdAt: Date.now(), output })

let app, ws, call
const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok })
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? `: ${detail}` : ''}`)
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
// Also on a crash or a hang that skips "finally": the app is stopped first (it
// writes its list), then the state goes back.
process.on('exit', () => {
  if (app) spawnSync('taskkill', ['/pid', String(app.pid), '/t', '/f'], { stdio: 'ignore' })
  state.forEach((f, i) => (saved[i] ? writeFileSync(f, saved[i]) : rmSync(f, { force: true })))
  rmSync(dir, { recursive: true, force: true, maxRetries: 5 })
})

try {
  writeFileSync(state[1], JSON.stringify(jobs))
  const build = spawn('npx.cmd', ['electron-vite', 'build'], { stdio: 'ignore', shell: true })
  await new Promise((r) => build.on('exit', r))
  app = spawn(join('node_modules', '.bin', 'electron.cmd'), ['.', '--remote-debugging-port=9222'], { stdio: 'ignore', shell: true })
  let page
  for (let i = 0; i < 60 && !page; i++) {
    await wait(1000)
    try {
      page = (await (await fetch('http://127.0.0.1:9222/json')).json()).find((t) => t.type === 'page')
    } catch {
      // not up yet
    }
  }
  ws = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((r) => ws.addEventListener('open', r, { once: true }))
  let seq = 0
  call = (method, params = {}) =>
    new Promise((done, fail) => {
      const id = ++seq
      ws.send(JSON.stringify({ id, method, params }))
      const late = setTimeout(() => fail(new Error(`The app did not answer (${method}).`)), 30_000)
      const on = (e) => {
        const m = JSON.parse(e.data)
        if (m.id === id) {
          clearTimeout(late)
          ws.removeEventListener('message', on)
          done(m.result)
        }
      }
      ws.addEventListener('message', on)
    })
  const js = async (expression) => (await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true }))?.result?.value
  const act = async (expression) => {
    await js(expression)
    await wait(300)
  }
  const key = async (name, code, vk, text) => {
    await call('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', key: name, code, windowsVirtualKeyCode: vk, text })
    await call('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code, windowsVirtualKeyCode: vk })
    await wait(300)
  }
  const button = (scope, text) => `[...document.querySelectorAll('${scope} button')].find((b) => b.textContent.trim() === '${text}')`
  const choose = (element, value) => act(`(() => { const s = ${element}; Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, '${value}'); s.dispatchEvent(new Event('change', { bubbles: true })) })()`)
  const turn = (i) => `document.querySelectorAll('.paragraphs > li')[${i}]`
  const speakerOf = (i) => `${turn(i)}.querySelector('select.speaker')`
  const row = (name) => `document.querySelector('.speaker-row[data-speaker="${name}"]')`
  const shownSpeakers = () => js(`[...document.querySelectorAll('.paragraphs > li')].map((li) => li.querySelector('select.speaker')?.value ?? '-').join()`)
  const save = async () => {
    await js(`${button('.save-bar', 'Save')}.click()`)
    await wait(1500)
  }
  const capture = async (name, width, height) => {
    if (!shot) return
    await call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
    await wait(500)
    writeFileSync(`${shot}-${name}.png`, Buffer.from((await call('Page.captureScreenshot', { format: 'png' })).data, 'base64'))
    await call('Emulation.clearDeviceMetricsOverride')
    await wait(300)
  }

  await wait(1500)
  await act(`document.querySelectorAll('nav .tool')[1].click()`)
  await wait(500)
  await act(`[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Review').click()`)
  await wait(1200)
  if (!(await js(`document.querySelector('.review-name')?.textContent.includes('e2e-meeting.wav')`))) throw new Error('The test transcript is not the one opened: nothing was touched.')

  const paras = await js(`document.querySelectorAll('.paragraph').length`)
  check('paragraphs shown', paras === 5, `${paras}`)
  const duration = await js(`new Promise((r) => { const a = document.querySelector('audio'); if (!a) return r(-1); if (a.readyState >= 1) return r(a.duration); a.addEventListener('loadedmetadata', () => r(a.duration)); a.addEventListener('error', () => r(-2)); setTimeout(() => r(-3), 5000) })`)
  check('audio served (duration read)', duration > 0, `${duration}`)
  await act(`[...document.querySelectorAll('.clock')].pop().click()`)
  await wait(900)
  const t = await js(`document.querySelector('audio').currentTime`)
  check('play from a timestamp (seek)', t > 1, `currentTime ${t}`)
  // The sound really plays: the time moves on and the player reports no error
  // (a seek alone passed while playback failed, 2026-10-13).
  await wait(2500)
  const played = await js(`(() => { const a = document.querySelector('audio'); return { t: a.currentTime, error: a.error && a.error.message } })()`)
  check('playback goes on', played.t > t + 1 && !played.error, `from ${t} to ${played.t}${played.error ? `, ${played.error}` : ''}`)
  await act(`document.querySelector('audio').pause()`)

  // Text correction, save, revert.
  const typeAtEnd = async (text) => {
    await js(`(() => { const t = document.querySelector('.paragraph textarea'); t.focus(); t.setSelectionRange(t.value.length, t.value.length) })()`)
    await call('Input.insertText', { text })
    await wait(300)
  }
  await typeAtEnd(' [checked]')
  check('change counted', (await js(`document.querySelector('.save-bar').textContent`)).includes('1 paragraph changed'))
  await save()
  check('note saved with the correction', read(output).includes(' [checked]'))
  check('edits kept beside the note', existsSync(join(dir, '.markmill', 'e2e-meeting.edits.json')))
  check('"Edited" mark after reload', (await js(`document.querySelector('.paragraph .pill')?.textContent`)) === 'Edited')
  await act(`${button('.paragraph', 'Revert to the original')}.click()`)
  await save()
  check('revert restores the note byte for byte', Buffer.compare(readFileSync(output), before) === 0)

  // The speaker of one turn: the list, from the keyboard, then "Other".
  await js(`${speakerOf(1)}.focus()`)
  await key('Enter', 'Enter', 13, '\r')
  check('Enter on the name opens the list', await js(`${speakerOf(1)}.matches(':open')`))
  await key('Escape', 'Escape', 27)
  await choose(speakerOf(2), '*other')
  await call('Input.insertText', { text: 'Nobody' })
  await key('Escape', 'Escape', 27)
  check('Escape cancels "Other"', (await shownSpeakers()) === 'Speaker 1,Speaker 2,Speaker 1,Speaker 2,Speaker 1', await shownSpeakers())
  await choose(speakerOf(2), '*other')
  await call('Input.insertText', { text: 'Zoé' })
  await key('Enter', 'Enter', 13, '\r')
  check('"Other" names one turn', (await shownSpeakers()) === 'Speaker 1,Speaker 2,Zoé,Speaker 2,Speaker 1', await shownSpeakers())
  check('the typed name is in the other lists', await js(`[...${speakerOf(0)}.options].some((o) => o.value === 'Zoé')`))
  check('and in the Speakers section, without extracts', await js(`!!${row('Zoé')} && !${row('Zoé')}.querySelector('.sample') && !${row('Zoé')}.querySelector('.speaker-name')`))

  // Delete and undo.
  await act(`${turn(3)}.querySelector('.delete-turn').click()`)
  check('deleted turn shown as removed, with Undo', await js(`${turn(3)}.classList.contains('removed') && ${turn(3)}.textContent.includes('Undo')`))
  await act(`${turn(3)}.querySelector('button').click()`)
  check('Undo brings it back', await js(`!!${turn(3)}.querySelector('textarea')`))

  // Extracts: move with the list, move by dragging, remove.
  const extracts = (name) => js(`[...${row(name)}.querySelectorAll('.sample')].map((b) => b.textContent.trim().split(' ')[1]).join()`)
  check('two extracts per voice', (await extracts('Speaker 1')).split(',').length === 2, await extracts('Speaker 1'))
  const last = `[...${row('Speaker 1')}.querySelectorAll('.extract')].pop()`
  await choose(`${last}.querySelector('.move-to')`, 'Speaker 2')
  const moved = await shownSpeakers()
  check('"Move to…" reassigns the turn of the extract', moved.split(',').filter((s) => s === 'Speaker 2').length === 3, moved)
  await act(`(() => { const data = new DataTransfer(); const from = ${row('Speaker 1')}.querySelector('.extract'); const to = ${row('Zoé')}; from.dispatchEvent(new DragEvent('dragstart', { dataTransfer: data, bubbles: true })); to.dispatchEvent(new DragEvent('dragover', { dataTransfer: data, bubbles: true, cancelable: true })); to.dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true })) })()`)
  const dragged = await shownSpeakers()
  check('dragging an extract reassigns its turn', dragged.split(',').filter((s) => s === 'Zoé').length === 2, dragged)
  await act(`${button('.save-bar', 'Discard')}.click()`)
  check('Discard drops the staged changes', (await shownSpeakers()) === 'Speaker 1,Speaker 2,Speaker 1,Speaker 2,Speaker 1')
  const first = await extracts('Speaker 1')
  await act(`${row('Speaker 1')}.querySelector('.remove-extract').click()`)
  const next = await extracts('Speaker 1')
  check('a removed extract is replaced by the next one', next !== first && next.split(',').length === 2, `${first} -> ${next}`)
  check('removing an extract does not touch the note', await js(`!document.querySelector('.paragraph.removed') && !!document.querySelector('.noise')`))
  await act(`${button('.noise', 'Keep it')}.click()`)

  // Save a speaker change and a deletion.
  await choose(speakerOf(2), '*other')
  await call('Input.insertText', { text: 'Zoé' })
  await key('Enter', 'Enter', 13, '\r')
  await act(`${turn(3)}.querySelector('.delete-turn').click()`)
  await capture('staged-wide', 1200, 1500)
  await capture('staged-narrow', 560, 1900)

  // Leaving with staged changes asks; "Stay" keeps them.
  const asks = () => js(`!!document.querySelector('.review-page') && document.querySelector('.save-bar').textContent.includes('before leaving')`)
  const stillStaged = () => js(`!!document.querySelector('.paragraph.removed') && ${speakerOf(2)}.value === 'Zoé'`)
  // The window's close button: a real close message (window.close() from the page skips it).
  const closeWindow = () => spawnSync('powershell', ['-NoProfile', '-Command', "Get-Process electron | Where-Object { $_.MainWindowHandle -ne 0 -and $_.Path -like (Join-Path (Get-Location) '*') } | ForEach-Object { $_.CloseMainWindow() }"])
  for (const [name, leave] of [
    ['the sidebar (Settings)', () => act(`document.querySelector('.settings-button').click()`)],
    ['the sidebar (a tool)', () => act(`document.querySelectorAll('nav .tool')[0].click()`)],
    ['closing the window', async () => (closeWindow(), await wait(800))]
  ]) {
    await leave()
    check(`leaving by ${name} asks`, await asks())
    await act(`${button('.save-bar', 'Stay')}.click()`)
    check('"Stay" keeps the staged changes', await stillStaged())
  }
  await save()
  check('note: one turn renamed, the other removed', read(output).includes('**Zoé** `00:12`') && !read(output).includes('noise'), read(output))
  check('SRT follows, renumbered', read(srtFile).includes('Zoé: The first voice again.') && !read(srtFile).includes('noise') && read(srtFile).includes('\n5\n') && !read(srtFile).includes('\n6\n'))
  check('VTT follows', read(vttFile).includes('Zoé: The first voice again.') && !read(vttFile).includes('noise'))
  check('removed turn listed', await js(`document.querySelector('.removed-turns summary')?.textContent === 'Removed turns (1)'`))

  // Naming a voice leaves the turn corrected by hand.
  await js(`${row('Speaker 1')}.querySelector('.speaker-name').focus()`)
  await call('Input.insertText', { text: 'Ana' })
  await wait(300)
  await act(`${button('.speakers-card', 'Apply the names')}.click()`)
  await wait(1200)
  check('rename keeps the manual turn', (await shownSpeakers()) === 'Ana,Speaker 2,Zoé,Ana', await shownSpeakers())
  check('rename in the subtitles, every cue of the paragraph', read(srtFile).includes('Ana: And its second cue.') && read(srtFile).includes('Zoé: The first voice again.'))

  // Restore the removed turn.
  await act(`document.querySelector('.removed-turns summary').click()`)
  await act(`${button('.removed-turns', 'Restore')}.click()`)
  await capture('removed-wide', 1200, 1100)
  await capture('removed-narrow', 560, 1500)
  await save()
  check('restored turn back in note, SRT and VTT', [output, srtFile, vttFile].every((f) => read(f).includes('noise')))
  check('nothing left to restore', await js(`!document.querySelector('.removed-turns')`))

  // A note changed elsewhere is never overwritten.
  const current = read(output)
  writeFileSync(output, `${current}\nAdded in Obsidian.\n`)
  await typeAtEnd(' [x]')
  await save()
  const copy = join(dir, 'e2e-meeting (edited in Markmill).md')
  check('changed note not overwritten', read(output) === `${current}\nAdded in Obsidian.\n` && existsSync(copy))
  await act(`document.querySelector('.settings-button').click()`)
  await act(`${button('.save-bar', 'Leave without saving')}.click()`)
  check('"Leave without saving" goes where asked', await js(`!document.querySelector('.review-page') && document.querySelector('.settings-button').classList.contains('active')`))
} finally {
  if (call) call('Browser.close').catch(() => {})
  await wait(1500)
  ws?.close()
  if (app) spawnSync('taskkill', ['/pid', String(app.pid), '/t', '/f'], { stdio: 'ignore' })
  await wait(500)
  state.forEach((f, i) => (saved[i] ? writeFileSync(f, saved[i]) : rmSync(f, { force: true })))
  rmSync(dir, { recursive: true, force: true })
}
const failed = results.filter((r) => !r.ok).length
console.log(failed ? `${failed} check(s) failed` : 'all checks passed')
process.exit(failed ? 1 : 0)
