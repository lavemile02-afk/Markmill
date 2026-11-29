// The only bridge between the sandboxed renderer and the main process.
import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { MarkmillApi } from '../shared/types'

function subscribe<T>(channel: string, listener: (payload: T) => void): () => void {
  const handler = (_e: unknown, payload: T): void => listener(payload)
  ipcRenderer.on(channel, handler)
  return () => ipcRenderer.removeListener(channel, handler)
}

const api: MarkmillApi = {
  tools: () => ipcRenderer.invoke('tools'),
  hardware: () => ipcRenderer.invoke('hardware'),
  componentStatus: (id) => ipcRenderer.invoke('component-status', id),
  installComponent: (id) => ipcRenderer.invoke('install-component', id),
  settings: () => ipcRenderer.invoke('settings'),
  saveSettings: (patch) => ipcRenderer.invoke('save-settings', patch),
  pickFiles: (tool) => ipcRenderer.invoke('pick-files', tool),
  pickFolder: (purpose) => ipcRenderer.invoke('pick-folder', purpose),
  addJobs: (tool, files, pages, speakers) => ipcRenderer.invoke('add-jobs', tool, files, pages, speakers),
  jobs: () => ipcRenderer.invoke('jobs'),
  stopJob: (id, mode) => ipcRenderer.invoke('stop-job', id, mode),
  resumeJob: (id) => ipcRenderer.invoke('resume-job', id),
  removeJob: (id) => ipcRenderer.invoke('remove-job', id),
  moveJob: (id, position) => ipcRenderer.invoke('move-job', id, position),
  queueState: () => ipcRenderer.invoke('queue-state'),
  playQueue: () => ipcRenderer.invoke('play-queue'),
  pauseQueue: () => ipcRenderer.invoke('pause-queue'),
  cancelSleep: () => ipcRenderer.invoke('cancel-sleep'),
  openPath: (p) => ipcRenderer.invoke('open-path', p),
  copyDiagnostic: () => ipcRenderer.invoke('copy-diagnostic'),
  appInfo: () => ipcRenderer.invoke('app-info'),
  memory: () => ipcRenderer.invoke('memory'),
  openLicenses: () => ipcRenderer.invoke('open-licenses'),
  pathForFile: (file) => webUtils.getPathForFile(file),
  reviewLoad: (id) => ipcRenderer.invoke('review-load', id),
  reviewSave: (id, sha, changes, turns) => ipcRenderer.invoke('review-save', id, sha, changes, turns),
  reviewRenameSpeakers: (id, sha, names) => ipcRenderer.invoke('review-rename-speakers', id, sha, names),
  dictate: (id, audio) => ipcRenderer.invoke('dictate', id, audio),
  dictationRelease: () => ipcRenderer.send('dictation-release'),
  noteLoad: (id) => ipcRenderer.invoke('note-load', id),
  noteSave: (id, text, sha, overwrite) => ipcRenderer.invoke('note-save', id, text, sha, overwrite),
  biblioLookup: (id, doi) => ipcRenderer.invoke('biblio-lookup', id, doi),
  noteDirty: (dirty) => ipcRenderer.send('note-dirty', dirty),
  closeWindow: () => ipcRenderer.send('close-window'),
  onCloseRequested: (l) => subscribe('close-requested', l),
  onJobs: (l) => subscribe('jobs', l),
  onComponent: (l) => subscribe('component', l),
  onLog: (l) => subscribe('log', l),
  onSettings: (l) => subscribe('settings', l),
  onQueue: (l) => subscribe('queue', l),
  onSleep: (l) => subscribe('sleep', l)
}

contextBridge.exposeInMainWorld('markmill', api)
