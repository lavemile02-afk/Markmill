// The queue's timer and the countdown before the computer sleeps.
import { useEffect, useState } from 'react'
import { aboutDuration } from '../../shared/queueOrder'
import type { Settings } from '../../shared/types'
import { useStore } from './store'

// Timer: stop at a chosen time, at the next checkpoint.
export function Timer({ settings, onSettings }: { settings: Settings; onSettings: (p: Partial<Settings>) => void }) {
  const [time, setTime] = useState('07:00')
  const queue = useStore((s) => s.queue)
  // Paused: the timer is frozen with the time it had left.
  if (settings.stopAt && queue.mode === 'paused' && queue.timerLeftMs) {
    return (
      <span className="timer">
        Timer paused: stops {aboutDuration(queue.timerLeftMs / 1000)} after you resume <button onClick={() => onSettings({ stopAt: null })}>Cancel</button>
      </span>
    )
  }
  if (settings.stopAt) {
    const t = new Date(settings.stopAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    return (
      <span className="timer">
        Stops at {t} (after the current pages){settings.timerAction === 'sleep' ? ', then the computer sleeps' : ''} <button onClick={() => onSettings({ stopAt: null })}>Cancel</button>
      </span>
    )
  }
  const set = (): void => {
    const [h, m] = time.split(':').map(Number)
    const at = new Date()
    at.setHours(h, m, 0, 0)
    if (at.getTime() <= Date.now()) at.setDate(at.getDate() + 1) // the next time it is that hour
    onSettings({ stopAt: at.getTime() })
  }
  return (
    <span className="timer">
      Stop at <input type="time" value={time} onChange={(e) => setTime(e.target.value)} />{' '}
      <select value={settings.timerAction ?? 'none'} onChange={(e) => onSettings({ timerAction: e.target.value as 'none' | 'sleep' })} aria-label="Then" title="Once the file in progress has stopped at its checkpoint">
        <option value="none">then wait</option>
        <option value="sleep">then sleep the computer</option>
      </select>{' '}
      <button onClick={set}>Set</button>
    </span>
  )
}

// The timer's final action: one minute to cancel before the computer sleeps.
export function SleepBanner() {
  const at = useStore((s) => s.sleepAt)
  const [, tick] = useState(0)
  useEffect(() => {
    if (!at) return
    const id = setInterval(() => tick((n) => n + 1), 1000)
    return () => clearInterval(id)
  }, [at])
  if (!at) return null
  return (
    <div className="sleep-banner" role="alert">
      The timer is done: the computer sleeps in {Math.max(0, Math.round((at - Date.now()) / 1000))} s. <button className="primary" onClick={() => window.markmill.cancelSleep()}>Stay awake</button>
    </div>
  )
}
