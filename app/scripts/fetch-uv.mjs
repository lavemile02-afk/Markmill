// Download the pinned uv binary into resources/bin (bundled with the app).
// The archive is checked against the SHA-256 published with the release:
// the binary ships inside the installer and installs every engine.
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'

const UV_VERSION = '0.12.23'
const UV_SHA256 = '75d05de6762778c31ee183398de7dd15093fad0ed90b1f236d8205ea5ec00c90' // uv-x86_64-pc-windows-msvc.zip.sha256 of the release
const target = join(import.meta.dirname, '..', 'resources', 'bin')
const exe = join(target, 'uv.exe')
const stamp = join(target, 'uv.version')
if (existsSync(exe) && existsSync(stamp) && readFileSync(stamp, 'utf-8').trim() === UV_VERSION) {
  console.log(`uv ${UV_VERSION} already present: ${exe}`)
  process.exit(0)
}
mkdirSync(target, { recursive: true })
const url = `https://github.com/astral-sh/uv/releases/download/${UV_VERSION}/uv-x86_64-pc-windows-msvc.zip`
const zip = join(target, 'uv.zip')
console.log(`Downloading ${url}`)
const res = await fetch(url)
if (!res.ok) throw new Error(`Download failed: ${res.status}`)
const data = Buffer.from(await res.arrayBuffer())
const sha = createHash('sha256').update(data).digest('hex')
if (sha !== UV_SHA256) throw new Error(`uv archive checksum mismatch: expected ${UV_SHA256}, got ${sha}`)
writeFileSync(zip, data)
execFileSync('powershell', ['-NoProfile', '-Command', `Expand-Archive -Force -Path '${zip}' -DestinationPath '${target}'`])
rmSync(zip)
writeFileSync(stamp, `${UV_VERSION}\n`)
console.log(`uv ${UV_VERSION} -> ${exe} (SHA-256 checked)`)
