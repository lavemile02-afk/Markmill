// Installs engine components: a Python environment created by the bundled uv
// from the component's lock file (Python itself is downloaded by uv into the
// app's data folder; nothing from the system Python is used), then the
// engine's models. A marker file records a finished installation.
import { execFile, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { existsSync, mkdirSync, readFileSync, statfsSync, writeFileSync } from 'node:fs'
import { totalmem } from 'node:os'
import { join, parse } from 'node:path'
import { app } from 'electron'
import { createInterface } from 'node:readline'
import type { ComponentStatus, Hardware } from '../shared/types'
import { EngineHost, EngineMessage } from './engineHost'
import { dataDir, enginesDir, envPython, envsDir, modelsDir, pythonDir, uvCacheDir, uvPath } from './paths'

// Free space on the disk that holds Markmill's data (GB), or null if unknown.
export function freeDiskGb(): number | null {
  try {
    const s = statfsSync(parse(dataDir).root)
    return (s.bavail * s.bsize) / 1e9
  } catch {
    return null
  }
}

// Space an install needs: the download, unpacked environment and models
// (hard-linked from uv's cache), with a margin; about 2 times the download.
export function neededDiskGb(downloadMb: number): number {
  return (downloadMb * 2) / 1000 + 1
}

// Memory of the first NVIDIA card (GB), read with nvidia-smi, which the
// driver installs; null when it cannot be read (the user may then write it
// in Settings).
function nvidiaMemoryGb(): Promise<number | null> {
  return new Promise((resolve) => {
    execFile('nvidia-smi', ['--query-gpu=memory.total', '--format=csv,noheader,nounits'], { timeout: 5000, windowsHide: true }, (err, out) => {
      const mib = Number.parseFloat(String(out ?? '').split('\n')[0])
      resolve(err || !Number.isFinite(mib) || mib <= 0 ? null : mib / 1024)
    })
  })
}

function lockHash(lock: string): string {
  return createHash('sha256').update(lock).digest('hex')
}

interface Manifest {
  id: string
  name: string
  description?: string
  download_size_mb: number
  requires?: 'nvidia-gpu'
}

export class Runtime extends EventEmitter {
  private installing = new Set<string>()
  private progress = new Map<string, ComponentStatus['progress']>()
  private hasNvidia = false
  private hasGpu = false
  private vramGb: number | null = null

  // Hardware that some components need. Electron reports the GPUs without
  // starting any engine; 0x10de is NVIDIA's PCI vendor id.
  async detectHardware(): Promise<void> {
    try {
      const info = (await app.getGPUInfo('basic')) as { gpuDevice?: { vendorId: number }[] }
      this.hasNvidia = (info.gpuDevice ?? []).some((d) => d.vendorId === 0x10de)
      // Any real GPU can run DirectML (audio); VirtualBox and Microsoft's software adapter cannot.
      this.hasGpu = (info.gpuDevice ?? []).some((d) => d.vendorId !== 0 && d.vendorId !== 0x80ee && d.vendorId !== 0x1414)
    } catch {
      this.hasNvidia = false
    }
    if (this.hasNvidia) this.vramGb = await nvidiaMemoryGb()
  }

  gpus(): Hardware {
    return { nvidia: this.hasNvidia, gpu: this.hasGpu, ramGb: totalmem() / 2 ** 30, vramGb: this.vramGb }
  }

  hardware(extensions: string[]): { nvidia: boolean; gpu: boolean; hq: boolean; hqEngines: string[] } {
    const installed = extensions.filter((id) => this.status(id).installed)
    return { nvidia: this.hasNvidia, gpu: this.hasGpu, hq: installed.length > 0, hqEngines: installed }
  }

  // Paths an engine needs to run an installed extension as a child process.
  extensionsFor(ids: string[]): Record<string, { python: string; script: string; models_dir: string }> {
    const out: Record<string, { python: string; script: string; models_dir: string }> = {}
    for (const id of ids) {
      if (this.status(id).installed) out[id] = { python: envPython(id), script: join(enginesDir(), id, 'engine.py'), models_dir: join(modelsDir, id) }
    }
    return out
  }

  private manifest(id: string): Manifest {
    return JSON.parse(readFileSync(join(enginesDir(), id, 'manifest.json'), 'utf-8'))
  }

  private marker(id: string): string {
    return join(envsDir, `${id}.installed.json`)
  }

  status(id: string): ComponentStatus {
    const m = this.manifest(id)
    const lock = readFileSync(join(enginesDir(), id, 'uv.lock'), 'utf-8')
    let installed = false
    if (existsSync(this.marker(id)) && existsSync(envPython(id))) {
      try {
        const info = JSON.parse(readFileSync(this.marker(id), 'utf-8'))
        installed = info.lockHash === lockHash(lock)
      } catch {
        installed = false // damaged marker: a quick re-sync repairs it
      }
    }
    const supported = m.requires !== 'nvidia-gpu' || this.hasNvidia
    // Installed before, but its lock file changed with an app update: a quick re-sync.
    const outdated = !installed && existsSync(this.marker(id))
    return { id, name: m.name, installed, installing: this.installing.has(id), progress: this.progress.get(id) ?? null, sizeMb: m.download_size_mb, description: m.description ?? '', supported, outdated, freeGb: freeDiskGb(), needGb: neededDiskGb(m.download_size_mb) }
  }

  private update(id: string, done: number, total: number, message: string): void {
    this.progress.set(id, { done, total, message })
    this.emit('status', this.status(id))
  }

  async install(id: string): Promise<void> {
    if (this.installing.has(id)) return
    this.installing.add(id)
    try {
      const free = freeDiskGb()
      const need = neededDiskGb(this.manifest(id).download_size_mb)
      if (free !== null && free < need && !this.status(id).outdated) {
        throw new Error(`Not enough disk space: about ${need.toFixed(0)} GB needed, ${free.toFixed(1)} GB free on the disk that holds Markmill's data. Free some space, then click Install again.`)
      }
      mkdirSync(envsDir, { recursive: true })
      this.update(id, 0, 2, 'Installing the Python environment (several GB on first install)…')
      await this.uvSync(id)
      this.update(id, 1, 2, 'Downloading the models…')
      await this.prepareModels(id)
      const lock = readFileSync(join(enginesDir(), id, 'uv.lock'), 'utf-8')
      writeFileSync(this.marker(id), JSON.stringify({ lockHash: lockHash(lock), installedAt: new Date().toISOString() }))
      this.update(id, 2, 2, 'Ready')
    } catch (err) {
      this.update(id, 0, 2, `Installation failed: ${(err as Error).message}`)
      throw err
    } finally {
      this.installing.delete(id)
      this.emit('status', this.status(id))
    }
  }

  private uvSync(id: string): Promise<void> {
    const env = {
      ...process.env,
      UV_PROJECT_ENVIRONMENT: join(envsDir, id),
      UV_PYTHON_INSTALL_DIR: pythonDir,
      UV_CACHE_DIR: uvCacheDir,
      UV_PYTHON_PREFERENCE: 'only-managed',
      UV_NO_PROGRESS: '1',
      // Hard links from the cache into the environment: copies doubled the
      // disk use (4.6 GB of cache next to 4.7 GB of environment, clean-machine test).
      UV_LINK_MODE: 'hardlink'
    }
    return new Promise((resolve, reject) => {
      const proc = spawn(uvPath(), ['sync', '--frozen', '--project', join(enginesDir(), id)], { env, windowsHide: true })
      for (const stream of [proc.stdout, proc.stderr]) {
        createInterface({ input: stream }).on('line', (line) => {
          this.emit('log', line)
          if (/download|install|prepar/i.test(line)) this.update(id, 0, 2, line.trim())
        })
      }
      proc.on('error', reject)
      proc.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`uv exited with code ${code}`))))
    })
  }

  private prepareModels(id: string): Promise<void> {
    const host = new EngineHost(id)
    const jobId = `prepare-${Date.now()}`
    return new Promise((resolve, reject) => {
      host.on('log', (line: string) => this.emit('log', line))
      // An engine that exits without a result must not leave "Installing…" forever
      // (a no-op once the promise is settled).
      host.on('exit', (code: number | null) => reject(new Error(`The engine stopped while preparing its models (exit code ${code}).`)))
      host.on('message', (msg: EngineMessage) => {
        if (msg.job_id !== jobId) return
        if (msg.type === 'progress') this.update(id, 1, 2, String(msg.message ?? 'Downloading the models…'))
        if (msg.type === 'result') {
          host.kill()
          resolve()
        }
        if (msg.type === 'error') {
          host.kill()
          reject(new Error(String(msg.message)))
        }
      })
      host.run({ id: jobId, action: 'prepare', models_dir: join(modelsDir, id) }).catch(reject)
    })
  }
}
