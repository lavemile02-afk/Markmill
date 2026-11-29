// The microphone of the review mode: one recording at a time, for one turn.
// Click to record, click again to transcribe (Esc cancels). Nothing is kept:
// the clip goes to the local engine and only its words come back.
import { useEffect, useRef, useState } from 'react'
import type { Job } from '../../shared/types'
import { errorText } from './hooks'

const COMPONENT = 'audio-faster-whisper'
const MAX_MS = 2 * 60_000
const CHOICE = 'markmill.microphone'

const inputs = async (): Promise<MediaDeviceInfo[]> => (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audioinput')

// The microphone the user chose, else the one Windows uses for calls: its
// plain "default" can be a silent virtual device (Steam), while a headset is
// only the communications one.
async function audioConstraint(chosen: string): Promise<MediaTrackConstraints | true> {
  const ids = (await inputs()).map((d) => d.deviceId)
  const id = [chosen, 'communications'].find((x) => x && ids.includes(x))
  return id ? { deviceId: { exact: id } } : true
}

export function useDictation(jobId: string, onText: (key: string, text: string) => void, onStatus: (message: string) => void) {
  const [mic, setMic] = useState<{ key: string; busy: boolean } | null>(null)
  const [installed, setInstalled] = useState(false)
  const [converting, setConverting] = useState(false)
  const [microphones, setMicrophones] = useState<MediaDeviceInfo[]>([])
  const [microphone, setMicrophone] = useState(() => localStorage.getItem(CHOICE) ?? '')
  const recorder = useRef<MediaRecorder | null>(null)
  const cancelled = useRef(false)
  // True from the click until the words are back (or the recording is dropped).
  const active = useRef(false)

  const cancel = (): void => {
    cancelled.current = true
    if (recorder.current?.state === 'recording') recorder.current.stop()
  }

  useEffect(() => {
    window.markmill.componentStatus(COMPONENT).then((s) => setInstalled(s.installed))
    const offComponent = window.markmill.onComponent((s) => s.id === COMPONENT && setInstalled(s.installed))
    const running = (jobs: Job[]): void => setConverting(jobs.some((j) => j.status === 'running' || j.status === 'stopping'))
    window.markmill.jobs().then(running)
    const offJobs = window.markmill.onJobs(running)
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') cancel()
    }
    window.addEventListener('keydown', onKey)
    const list = (): void => {
      inputs().then((all) => setMicrophones(all.filter((d) => d.label && d.deviceId !== 'default' && d.deviceId !== 'communications')))
    }
    list()
    navigator.mediaDevices.addEventListener('devicechange', list)
    return () => {
      navigator.mediaDevices.removeEventListener('devicechange', list)
      offComponent()
      offJobs()
      window.removeEventListener('keydown', onKey)
      cancel()
      window.markmill.dictationRelease()
    }
  }, [])

  const record = async (key: string): Promise<void> => {
    active.current = true
    cancelled.current = false
    setMic({ key, busy: false })
    const done = (message: string): void => {
      active.current = false
      recorder.current = null
      setMic(null)
      onStatus(message)
    }
    let stream: MediaStream
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: await audioConstraint(microphone) })
    } catch (err) {
      return done(`The microphone cannot be used (${(err as Error).message}). Check that one is plugged in and that Windows lets desktop apps use it.`)
    }
    const stop = (): void => stream.getTracks().forEach((t) => t.stop())
    if (cancelled.current) {
      stop()
      return done('')
    }
    const used = stream.getAudioTracks()[0]?.label || 'the microphone'
    const chunks: Blob[] = []
    const r = new MediaRecorder(stream)
    recorder.current = r
    const limit = setTimeout(() => r.state === 'recording' && r.stop(), MAX_MS)
    r.ondataavailable = (e) => chunks.push(e.data)
    r.onstop = async () => {
      clearTimeout(limit)
      stop()
      if (cancelled.current) return done('')
      setMic({ key, busy: true })
      onStatus('Transcribing what you said… (the first time, the 1.6 GB dictation model is downloaded)')
      try {
        const audio = new Uint8Array(await new Blob(chunks).arrayBuffer())
        const text = await window.markmill.dictate(jobId, audio)
        if (cancelled.current) return done('')
        if (text) onText(key, text)
        done(text ? 'Read the dictated text, then Save.' : `Nothing was heard from "${used}": the text is unchanged. Is it the right microphone (list above)?`)
      } catch (err) {
        done(`Not transcribed: ${errorText(err)}`)
      }
    }
    r.start()
    onStatus(`Recording with "${used}": say the turn, then click Stop (Esc cancels).`)
  }

  const toggle = (key: string): void => {
    if (recorder.current?.state === 'recording') recorder.current.stop()
    else if (!active.current) record(key)
  }

  const unavailable = !installed ? 'Dictation needs the Whisper extension: install it in Settings.' : converting ? 'A conversion is running: pause the queue to dictate.' : ''
  const choose = (id: string): void => {
    localStorage.setItem(CHOICE, id)
    setMicrophone(id)
  }

  return { mic, toggle, cancel, unavailable, installed, microphones, microphone, choose }
}
