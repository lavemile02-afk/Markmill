import { app, BrowserWindow, clipboard, dialog, ipcMain, nativeTheme, shell } from 'electron'
import { DICTATION, Dictation, dictationLanguage } from './dictation'
import { existsSync, readFileSync } from 'node:fs'
import { writeAtomic } from './files'
import { dirname, join } from 'node:path'
import { freemem, totalmem } from 'node:os'
import type { Job, PageRange, Settings, ToolId, ToolInfo } from '../shared/types'
import { JobQueue } from './jobs'
import { dataDir, licensesFile, logsDir, modelsDir, settingsFile, workDir } from './paths'
import { estimate } from './estimate'
import { cleanSettingsPatch, isDictationAudio, isNoteText, isOneOf, isOpenable, isSavableNote, isPageRange, isQueuePosition, isSpeakers, isStringArray, isTurnChanges } from './safety'
import { loadNote, saveNote } from './note'
import { lookupDoi } from './biblio'
import { fileNameWarnings } from '../shared/biblio'
import { diagnostic } from './diagnostic'
import { Feedback } from './feedback'
import { expandInputs } from './inputs'
import { loadWindowState, trackWindowState } from './windowState'
import { appendLog } from './log'
import { Runtime } from './runtime'
import { moveDone } from './moveDone'
import { EQUATION_READER, equationMode } from '../shared/equations'
import { machineOf } from '../shared/resources'
import { clampUiScale, UI_SCALE_STEP } from '../shared/uiScale'
import { chosenEngine, cohereLanguage, toolEngines } from '../shared/engines'
import { loadReview, mediaFor, renameReview, reviewable, saveReview } from './review'
import { startMediaServer } from './mediaServer'
import { readyToSleep, SLEEP_COUNTDOWN_MS, sleepNow } from './sleep'
import type { MediaServer } from './mediaServer'

const TOOLS: ToolInfo[] = [
  { id: 'pdf', name: 'PDF to Markdown', description: 'PDF and EPUB: articles, reports, course notes and books.', inputExtensions: ['pdf', 'epub'], component: 'pdf-docling', extensions: ['pdf-paddleocr-vl', 'pdf-unlimited-ocr'] },
  { id: 'audio', name: 'Audio to Markdown', description: 'Lectures, meetings, videos and voice notes.', inputExtensions: ['mp3', 'm4a', 'wav', 'flac', 'ogg', 'opus', 'aac', 'wma', 'mp4', 'mkv', 'mov', 'webm', 'avi'], component: 'audio-cohere', engines: ['audio-parakeet'], extensions: ['audio-diarization', 'audio-faster-whisper'] }
]

const DEFAULT_SETTINGS: Settings = { outputDirs: {}, preventSleep: true, quality: 'fast', images: true, language: 'auto', timestamps: true, srt: false }

function loadSettings(): Settings {
  try {
    return { ...DEFAULT_SETTINGS, ...JSON.parse(readFileSync(settingsFile, 'utf-8')) }
  } catch {
    return { ...DEFAULT_SETTINGS }
  }
}

// Atomic: a half-written file would silently become the defaults (output folders lost).
function saveSettingsFile(): void {
  writeAtomic(settingsFile, JSON.stringify(settings, null, 1))
}

let settings = loadSettings()
let win: BrowserWindow | null = null

// The review mode's audio player reads the job's file from a local server:
// 127.0.0.1 only, random port and token, files of the jobs in the list only (mediaServer.ts).
let media: MediaServer | null = null

// One instance only: a second launch focuses the existing window.
if (!app.requestSingleInstanceLock()) app.quit()
app.on('second-instance', () => {
  if (win) {
    if (win.isMinimized()) win.restore()
    win.focus()
  }
})

const runtime = new Runtime()
const toolInfo = (tool: ToolId): ToolInfo => TOOLS.find((t) => t.id === tool)!

function installed(component: string): boolean {
  try {
    return runtime.status(component).installed
  } catch {
    return false
  }
}
// The equation reader (E13) is installed with the high-quality extension.
const equations = (): ReturnType<typeof equationMode> => equationMode(settings, runtime.gpus().nvidia, installed(EQUATION_READER))

// The computer's memory: the user's figures (Settings), else the detected ones.
function machine(): Settings['machine'] {
  const m = machineOf(settings, runtime.gpus())
  return { ramGb: m.ramGb, vramGb: m.vramGb ?? undefined }
}

// The engine a new file of this tool starts with (audio: Cohere, or Parakeet if chosen or alone installed).
function engineFor(tool: ToolId): string {
  return chosenEngine(toolInfo(tool), settings, installed)
}

const queue = new JobQueue(
  // The engine gets the equation mode, the computer's memory and a valid language itself, not "automatic".
  () => ({ ...settings, equations: equations(), machine: machine(), language: cohereLanguage(settings.language, app.getLocale()) }),
  (tool, component) => {
    const ext = runtime.extensionsFor(toolInfo(tool).extensions ?? [])
    // The second opinion re-reads the passages Parakeet's language guard flags: Parakeet only.
    if (tool === 'audio' && (settings.secondOpinion === false || component !== 'audio-parakeet')) delete ext['audio-faster-whisper']
    return ext
  },
  (tool, input, pages) => estimate(tool, input, { ...runtime.hardware(toolInfo(tool).extensions ?? []), equations: equations() !== 'image', engine: engineFor(tool) }, pages),
  installed,
  async (job) => {
    const dir = settings.moveDone?.[job.tool]
    return dir ? moveDone(job.input, dir) : null
  },
  engineFor
)

// Dictation in the review mode: never while a conversion runs (one GPU job at
// a time); the queue starts once the dictation model is freed.
const dictation = new Dictation(
  () => queue.kick(),
  (line) => appendLog(line)
)
queue.gpuFree = () => dictation.free()

function send(channel: string, payload: unknown): void {
  win?.webContents.send(channel, payload)
}

// Every change of the settings: kept, saved and shown.
function updateSettings(patch: Partial<Settings>): void {
  settings = { ...settings, ...patch }
  saveSettingsFile()
  send('settings', settings)
}

const feedback = new Feedback()
// Timer's final action: sleep once the file in progress has stopped, after a
// countdown the user can cancel (sleep.ts).
let sleepPending = false
let sleepTimer: NodeJS.Timeout | null = null
function cancelSleep(): void {
  sleepPending = false
  if (sleepTimer) clearTimeout(sleepTimer)
  sleepTimer = null
  send('sleep', null)
}
function checkSleep(): void {
  if (sleepTimer || !readyToSleep(sleepPending, queue.list())) return
  sleepPending = false
  const at = Date.now() + SLEEP_COUNTDOWN_MS
  send('sleep', at)
  sleepTimer = setTimeout(() => {
    sleepTimer = null
    send('sleep', null)
    sleepNow((line) => {
      appendLog(line)
      send('log', line)
    })
  }, SLEEP_COUNTDOWN_MS)
}

queue.on('changed', (jobs) => {
  send('jobs', jobs)
  checkSleep()
  feedback.update(win, jobs, settings.notify !== false, queue.queueState().mode === 'playing')
})
queue.on('queue', (state) => {
  send('queue', state)
  feedback.update(win, queue.list(), settings.notify !== false, state.mode === 'playing')
})
// A paused timer starts again on resume: its new deadline.
queue.on('stopAt', (at: number) => updateSettings({ stopAt: at }))
queue.on('log', (line) => {
  appendLog(line)
  send('log', line)
})
queue.on('timer', (what: string, wasPlaying?: boolean) => {
  // Then the chosen final action, once the file in progress has stopped.
  if (what === 'fired' && wasPlaying && settings.timerAction === 'sleep') {
    sleepPending = true
    checkSleep()
  }
  // The deadline passed: clear it, so that the next session starts normally.
  updateSettings({ stopAt: null })
})
runtime.on('status', (status) => {
  send('component', status)
  if (status.installed && !status.installing) queue.kick() // files waiting for this engine may start
})
runtime.on('log', (line) => {
  appendLog(line)
  send('log', line)
})

// Every value from the renderer is checked here (safety.ts): the renderer is
// sandboxed, but a compromised page must not reach files or engines.
const TOOL_IDS = TOOLS.map((t) => t.id)
const COMPONENT_IDS = TOOLS.flatMap((t) => [...toolEngines(t), ...(t.extensions ?? [])])
function check(ok: boolean): asserts ok {
  if (!ok) throw new Error('Invalid request.')
}
const jobById = (id: unknown): Job | undefined => queue.list().find((j) => j.id === id)
ipcMain.handle('tools', () => TOOLS)
ipcMain.handle('app-info', () => ({ version: app.getVersion(), dataDir, modelsDir, logsDir }))
ipcMain.handle('memory', () => ({ freeGb: freemem() / 2 ** 30, totalGb: totalmem() / 2 ** 30 }))
ipcMain.handle('open-licenses', () => shell.openPath(licensesFile()))
ipcMain.handle('hardware', () => runtime.gpus())
ipcMain.handle('copy-diagnostic', async () => {
  const text = await diagnostic(COMPONENT_IDS, (id) => runtime.status(id).installed)
  clipboard.writeText(text)
  return text
})
ipcMain.handle('component-status', (_e, id: unknown) => {
  check(isOneOf(id, COMPONENT_IDS))
  return runtime.status(id as string)
})
ipcMain.handle('install-component', (_e, id: unknown) => {
  check(isOneOf(id, COMPONENT_IDS))
  if (id === DICTATION) dictation.release() // its files must not be in use
  return runtime.install(id as string).catch(() => undefined)
})
ipcMain.handle('settings', () => settings)
ipcMain.handle('save-settings', (_e, raw: unknown) => {
  const patch = cleanSettingsPatch(raw) as Partial<Settings>
  const moveDirs = Object.fromEntries(Object.entries({ ...settings.moveDone, ...(patch.moveDone ?? {}) }).filter(([, dir]) => dir))
  settings = { ...settings, ...patch, outputDirs: { ...settings.outputDirs, ...(patch.outputDirs ?? {}) }, inputDirs: { ...settings.inputDirs, ...(patch.inputDirs ?? {}) }, moveDone: moveDirs, frontmatterProfile: { ...settings.frontmatterProfile, ...(patch.frontmatterProfile ?? {}) } }
  if (patch.theme) nativeTheme.themeSource = patch.theme
  if (patch.uiScale !== undefined) {
    settings.uiScale = clampUiScale(patch.uiScale) // stored on one decimal
    applyUiScale()
  }
  saveSettingsFile()
  send('settings', settings)
  if ('profiles' in patch || 'defaultProfile' in patch || 'machine' in patch || 'limits' in patch) queue.applyProfile()
  if ('stopAt' in patch) queue.timerChanged() // frozen while paused; changes what may start
  return settings
})
ipcMain.handle('pick-files', async (_e, tool: ToolId) => {
  check(isOneOf(tool, TOOL_IDS))
  const info = toolInfo(tool)
  const start = settings.inputDirs?.[tool]
  const res = await dialog.showOpenDialog(win!, { title: `${info.name}: choose the files to convert`, buttonLabel: 'Add', defaultPath: start && existsSync(start) ? start : undefined, properties: ['openFile', 'multiSelections'], filters: [{ name: info.name, extensions: info.inputExtensions }] })
  if (res.canceled) return []
  // The next pick opens in the same folder (Settings > Tools shows it).
  updateSettings({ inputDirs: { ...settings.inputDirs, [tool]: dirname(res.filePaths[0]) } })
  return res.filePaths
})
// A folder dialog shows no files, so its title says which folder is asked for:
// the output folder (asked before the first files) or a folder of files to convert.
ipcMain.handle('pick-folder', async (_e, purpose: unknown) => {
  const res = await dialog.showOpenDialog(win!, {
    ...(purpose === 'output' && { title: 'Choose the folder where the notes will be saved', buttonLabel: 'Save notes here' }),
    ...(purpose === 'images' && { title: 'Choose the folder where the pictures will be saved (inside your vault)', buttonLabel: 'Save pictures here' }),
    ...(purpose === 'input' && { title: 'Choose a folder of files to convert (sub-folders included)', buttonLabel: 'Add this folder' }),
    properties: ['openDirectory', 'createDirectory']
  })
  return res.canceled ? null : res.filePaths[0]
})
ipcMain.handle('add-jobs', (_e, tool: ToolId, files: string[], pages?: unknown, speakers?: unknown) => {
  check(isOneOf(tool, TOOL_IDS) && isStringArray(files) && (pages === undefined || pages === null || (tool === 'pdf' && isPageRange(pages))))
  check(speakers === undefined || speakers === null || (tool === 'audio' && isSpeakers(speakers)))
  const out = settings.outputDirs[tool]
  if (!out) throw new Error('Choose an output folder first.')
  const exts = toolInfo(tool).inputExtensions
  // Files of the right type; a dropped folder brings the files inside it (inputs.ts).
  const found = expandInputs(files, exts)
  if (files.length && !found.length) throw new Error(`No ${tool === 'pdf' ? 'PDF or EPUB' : 'audio or video'} file found there.`)
  queue.add(tool, found, out, pages ? (pages as PageRange) : undefined, speakers ? (speakers as number | 'auto') : undefined)
  return found.length
})
ipcMain.handle('jobs', () => queue.list())
ipcMain.handle('queue-state', () => queue.queueState())
ipcMain.handle('play-queue', () => queue.play())
ipcMain.handle('pause-queue', () => queue.pause())
ipcMain.handle('cancel-sleep', () => cancelSleep())
ipcMain.handle('review-load', (_e, id: unknown) => {
  const job = jobById(id)
  if (!reviewable(job)) throw new Error('This transcript cannot be reviewed (its note was moved or deleted).')
  return loadReview(job, (id) => media?.url(id) ?? '')
})
ipcMain.handle('review-save', (_e, id: unknown, sha: unknown, changes: unknown, turns: unknown) => {
  const job = jobById(id)
  const ok = typeof sha === 'string' && typeof changes === 'object' && changes !== null && Object.entries(changes).every(([k, v]) => typeof k === 'string' && typeof v === 'string' && v.length < 100_000)
  check(ok && isTurnChanges(turns) && reviewable(job))
  return saveReview(job, sha as string, changes as Record<string, string>, turns)
})
ipcMain.handle('review-rename-speakers', (_e, id: unknown, sha: unknown, names: unknown) => {
  const job = jobById(id)
  const ok = typeof sha === 'string' && typeof names === 'object' && names !== null && !Array.isArray(names) && Object.entries(names).length <= 20 && Object.entries(names).every(([k, v]) => typeof k === 'string' && k.length <= 80 && typeof v === 'string' && v.length <= 200)
  check(ok && reviewable(job))
  return renameReview(job, sha as string, names as Record<string, string>)
})
ipcMain.handle('dictate', (_e, id: unknown, audio: unknown) => {
  const job = jobById(id)
  check(reviewable(job) && isDictationAudio(audio))
  if (!installed(DICTATION)) throw new Error('Install the Whisper extension in Settings first.')
  if (queue.busy()) throw new Error('A conversion is running: pause the queue to dictate.')
  return dictation.transcribe(audio as Uint8Array, dictationLanguage(job.report?.language))
})
ipcMain.on('dictation-release', () => dictation.release())
ipcMain.handle('note-load', (_e, id: unknown) => {
  const job = jobById(id)
  check(!!job && ['running', 'stopping', 'paused', 'done'].includes(job.status))
  return loadNote(job!, workDir)
})
ipcMain.handle('note-save', (_e, id: unknown, text: unknown, sha: unknown, overwrite: unknown) => {
  const job = jobById(id)
  check(isNoteText(text) && typeof sha === 'string' && typeof overwrite === 'boolean' && isSavableNote(job))
  return saveNote(job!, text as string, sha as string, overwrite as boolean)
})
// The only network request about a note, and only with the setting on.
ipcMain.handle('biblio-lookup', async (_e, id: unknown, doi: unknown) => {
  const job = jobById(id)
  check(job?.tool === 'pdf' && job.status === 'done' && typeof doi === 'string')
  if (settings.onlineLookup !== true) throw new Error('Online lookup is off (Settings > General).')
  const found = await lookupDoi(doi)
  return { ...found, warnings: fileNameWarnings(job!.input, found.fields) }
})
// The Note view has unsaved changes: closing the window waits for the page's answer.
let noteDirty = false
let closeConfirmed = false
ipcMain.on('note-dirty', (_e, dirty: unknown) => {
  noteDirty = dirty === true
})
ipcMain.on('close-window', () => {
  closeConfirmed = true
  win?.close()
})
ipcMain.handle('stop-job', (_e, id: string, mode: 'after_unit' | 'now') => {
  check(typeof id === 'string' && isOneOf(mode, ['after_unit', 'now'] as const))
  return queue.stop(id, mode)
})
ipcMain.handle('resume-job', (_e, id: unknown) => {
  check(typeof id === 'string')
  return queue.resume(id as string)
})
ipcMain.handle('move-job', (_e, id: unknown, position: unknown) => {
  check(typeof id === 'string' && isQueuePosition(position))
  return queue.move(id as string, position as number)
})
ipcMain.handle('remove-job', (_e, id: unknown) => {
  check(typeof id === 'string')
  return queue.remove(id as string)
})
// Only folders and the files Markmill writes: the renderer must never be
// able to start a program through the shell.
ipcMain.handle('open-path', (_e, p: unknown) => (isOpenable(p) ? shell.openPath(p) : Promise.resolve('Not allowed')))

function applyUiScale(): void {
  win?.webContents.setZoomFactor(settings.uiScale ?? 1)
}

function createWindow(): void {
  const state = loadWindowState()
  win = new BrowserWindow({
    x: state.x,
    y: state.y,
    width: state.width,
    height: state.height,
    minWidth: 720,
    minHeight: 500,
    // The theme's background from the first frame: no white flash in dark mode.
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#17181a' : '#f6f6f3',
    title: 'Markmill',
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false
    }
  })
  // The window only ever shows the app: no new windows, no navigation away.
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (e) => e.preventDefault())
  win.webContents.setVisualZoomLevelLimits(1, 1) // no pinch zoom: the setting is the only zoom
  win.webContents.on('did-finish-load', applyUiScale)
  // The microphone (dictation in the review mode) is the only permission granted.
  win.webContents.session.setPermissionRequestHandler((contents, permission, done, details) => {
    const types = (details as { mediaTypes?: string[] }).mediaTypes
    done(contents === win?.webContents && permission === 'media' && !!types?.length && types.every((t) => t === 'audio'))
  })
  trackWindowState(win)
  win.on('close', (e) => {
    if (!noteDirty || closeConfirmed) return
    e.preventDefault()
    send('close-requested', null)
  })
  // F11: full screen, as in most Windows apps (Esc leaves it).
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown' || !win) return
    // Ctrl + / - / 0 change the interface size setting; preventDefault also
    // keeps the default menu's own zoom shortcuts from fighting it.
    if (input.control && !input.alt) {
      const k = input.key
      const next = k === '+' || k === '=' || input.code === 'NumpadAdd' ? clampUiScale((settings.uiScale ?? 1) + UI_SCALE_STEP) : k === '-' || input.code === 'NumpadSubtract' ? clampUiScale((settings.uiScale ?? 1) - UI_SCALE_STEP) : k === '0' || input.code === 'Digit0' || input.code === 'Numpad0' ? 1 : null
      if (next !== null) {
        e.preventDefault()
        updateSettings({ uiScale: next })
        applyUiScale()
        return
      }
    }
    if (input.key === 'F11' || (input.key === 'Escape' && win.isFullScreen())) {
      e.preventDefault()
      win.setFullScreen(input.key === 'F11' ? !win.isFullScreen() : false)
    }
  })
  win.on('ready-to-show', () => {
    if (state.maximized) win?.maximize()
    win?.show()
  })
  if (process.env.ELECTRON_RENDERER_URL) win.loadURL(process.env.ELECTRON_RENDERER_URL)
  else win.loadFile(join(__dirname, '../renderer/index.html'))
}

app.whenReady().then(async () => {
  media = await startMediaServer((id) => {
    const job = jobById(id)
    return mediaFor(job?.status === 'done' ? job : undefined)
  })

  await runtime.detectHardware()
  nativeTheme.themeSource = settings.theme ?? 'system' // before the window: no flash
  createWindow()
  // Files left waiting, or interrupted when Markmill closed, carry on from
  // their checkpoint (they used to wait for the next file added).
  queue.kick()
})
app.on('before-quit', () => {
  queue.shutdown()
  dictation.release()
  media?.close()
})
app.on('window-all-closed', () => app.quit())
