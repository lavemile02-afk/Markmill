// Feedback outside the window: progress on the taskbar button, and a system
// notification when the queue is finished while Markmill is not in front
// (one per batch: a folder of 124 PDFs used to give 124 notifications).
import { BrowserWindow, Notification } from 'electron'
import type { Job } from '../shared/types'
import { batchNotice, newlyFinished, taskbarState } from './jobview'

export class Feedback {
  private last = new Map<string, Job['status']>()
  private batch: Job[] = []

  update(win: BrowserWindow | null, jobs: Job[], notify = true, playing = true): void {
    this.batch.push(...newlyFinished(this.last, jobs))
    this.last = new Map(jobs.map((j) => [j.id, j.status]))
    if (!win || win.isDestroyed()) return
    const s = taskbarState(jobs, playing)
    win.setProgressBar(s.progress, s.mode === 'none' ? undefined : { mode: s.mode })
    const notice = batchNotice(this.batch, jobs)
    if (!notice) return
    this.batch = []
    if (!notify || win.isFocused() || !Notification.isSupported()) return
    const n = new Notification(notice)
    n.on('click', () => {
      if (win.isMinimized()) win.restore()
      win.focus()
    })
    n.show()
  }
}
