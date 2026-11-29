// Where things live. Dev: the repository; packaged: the install folder.
import { app } from 'electron'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'

export const dataDir = join(process.env.LOCALAPPDATA ?? app.getPath('userData'), 'Markmill')
export const envsDir = join(dataDir, 'envs')
export const pythonDir = join(dataDir, 'python')
export const uvCacheDir = join(dataDir, 'uv-cache')
export const modelsDir = join(dataDir, 'models')
export const jobsFile = join(dataDir, 'jobs.json')
export const queueFile = join(dataDir, 'queue.json')
export const settingsFile = join(dataDir, 'settings.json')
export const workDir = join(dataDir, 'work')
export const logsDir = join(dataDir, 'logs')

const repoRoot = resolve(__dirname, '..', '..', '..')

export function enginesDir(): string {
  return app.isPackaged ? join(process.resourcesPath, 'engines') : join(repoRoot, 'engines')
}

// Third-party licences and attributions, shown from the app (CC-BY of Parakeet).
export function licensesFile(): string {
  return app.isPackaged ? join(process.resourcesPath, 'THIRD_PARTY_LICENSES.md') : join(repoRoot, 'THIRD_PARTY_LICENSES.md')
}

export function uvPath(): string {
  const candidates = app.isPackaged
    ? [join(process.resourcesPath, 'bin', 'uv.exe')]
    : [
        process.env.MARKMILL_UV ?? '',
        join(repoRoot, 'app', 'resources', 'bin', 'uv.exe'),
        join(process.env.LOCALAPPDATA ?? '', 'Microsoft', 'WinGet', 'Packages', 'astral-sh.uv_Microsoft.Winget.Source_8wekyb3d8bbwe', 'uv.exe')
      ]
  const found = candidates.find((p) => p && existsSync(p))
  if (!found) throw new Error('uv was not found. Run "npm run fetch-uv" in the app folder.')
  return found
}

export function envPython(component: string): string {
  return join(envsDir, component, 'Scripts', 'python.exe')
}
