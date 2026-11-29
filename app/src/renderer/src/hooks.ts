// Behaviour shared by several views.
import { useEffect, useState } from 'react'
import type { Hardware } from '../../shared/types'
import type { LeaveGuard } from './NoteView'

// What the main process threw, without Electron's wrapping.
export function errorText(err: unknown): string {
  return (err as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
}

export function useHardware(): Hardware | undefined {
  const [hw, setHw] = useState<Hardware>()
  useEffect(() => {
    window.markmill.hardware().then(setHw)
  }, [])
  return hw
}

// Ctrl+S saves, as in an editor.
export function useSaveShortcut(save: () => void): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault()
        save()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })
}

// A view with unsaved changes: App (another tool, Settings) and closing the window go through `leave`, which asks first.
export function useLeaveGuard(guard: LeaveGuard, dirty: boolean, leave: (go: () => void) => void): void {
  useEffect(() => {
    guard.current = leave
    const off = window.markmill.onCloseRequested(() => leave(() => window.markmill.closeWindow()))
    return () => {
      guard.current = null
      off()
    }
  })
  useEffect(() => {
    window.markmill.noteDirty(dirty)
    return () => window.markmill.noteDirty(false)
  }, [dirty])
}
