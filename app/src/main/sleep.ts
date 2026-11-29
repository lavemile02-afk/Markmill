// Final action of the timer: put the computer to sleep once the
// timer fired and the file in progress has stopped at its checkpoint, after
// a one-minute countdown the user can cancel. Electron has no call for it.
import { execFile } from 'node:child_process'
import type { Job } from '../shared/types'

export const SLEEP_COUNTDOWN_MS = 60_000

// The command that suspends this system (not hibernate), or null.
export function sleepCommand(platform: NodeJS.Platform): [string, string[]] | null {
  // rundll32 powrprof.dll,SetSuspendState hibernates when hibernation is on;
  // .NET's SetSuspendState('Suspend') asks for sleep itself.
  if (platform === 'win32') return ['powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', "Add-Type -AssemblyName System.Windows.Forms; [void][System.Windows.Forms.Application]::SetSuspendState('Suspend', $false, $false)"]]
  if (platform === 'darwin') return ['pmset', ['sleepnow']]
  if (platform === 'linux') return ['systemctl', ['suspend']]
  return null
}

// Time to count down: the timer fired, sleep was chosen, and nothing runs any more.
export function readyToSleep(pending: boolean, jobs: Job[]): boolean {
  return pending && !jobs.some((j) => j.status === 'running' || j.status === 'stopping')
}

export function sleepNow(log: (line: string) => void): void {
  const cmd = sleepCommand(process.platform)
  if (!cmd) {
    log('[markmill] timer: this system cannot be put to sleep by Markmill')
    return
  }
  log('[markmill] timer: putting the computer to sleep')
  execFile(cmd[0], cmd[1], { windowsHide: true, timeout: 30_000 }, (err) => {
    if (err) log(`[markmill] timer: sleep failed (${err.message})`)
  })
}
