import { useEffect, useRef, useState } from 'react'
import type { ToolId, ToolInfo } from '../../shared/types'
import { chosenEngine, toolEngines } from '../../shared/engines'
import { ActivityBar } from './Activity'
import { Icon } from './Icon'
import { SleepBanner } from './Timer'
import { ToolPanel } from './ToolPanel'
import { Welcome } from './Welcome'
import { showWelcome } from '../../shared/welcome'
import logo from './assets/logo.png'
import { SetupCard } from './SetupCard'
import { SettingsPage } from './SettingsPage'
import { ReviewPage } from './ReviewPage'
import { LeaveGuard, NoteView } from './NoteView'
import { activeJob, refreshStatus, saveSettings, useStore } from './store'

type View = { kind: 'tool'; tool: ToolId } | { kind: 'settings' } | { kind: 'review'; jobId: string } | { kind: 'note'; jobId: string; tool: ToolId }

export function App() {
  const [tools, setTools] = useState<ToolInfo[]>([])
  const [view, setView] = useState<View>({ kind: 'tool', tool: 'pdf' })
  // The Note view and the review ask before they are left with unsaved changes (they fill the guard while open).
  const guard: LeaveGuard = useRef(null)
  const go = (v: View): void => (guard.current ? guard.current(() => setView(v)) : setView(v))
  // The sidebar folds by itself in narrow windows (the button still toggles it).
  const [collapsed, setCollapsed] = useState(() => matchMedia('(max-width: 900px)').matches)
  useEffect(() => {
    const mq = matchMedia('(max-width: 900px)')
    const on = (): void => setCollapsed(mq.matches)
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [])
  const settings = useStore((s) => s.settings)
  const jobs = useStore((s) => s.jobs)
  const statuses = useStore((s) => s.statuses)
  const [log, setLog] = useState<string[]>([])

  useEffect(() => {
    window.markmill.tools().then(setTools)
    return window.markmill.onLog((line) => setLog((l) => [...l.slice(-300), line]))
  }, [])

  const tool = view.kind === 'tool' || view.kind === 'note' ? view.tool : undefined
  // "Back" from Settings returns to the tool that was open.
  const [lastTool, setLastTool] = useState<ToolId>('pdf')
  useEffect(() => {
    if (tool) setLastTool(tool)
  }, [tool])
  const current = tools.find((t) => t.id === tool)
  useEffect(() => {
    if (!current) return
    for (const id of [...toolEngines(current), ...(current.extensions ?? [])]) refreshStatus(id)
  }, [current?.component])
  // The engine the tool runs with (audio: Cohere, or Parakeet; shared/engines.ts); its install card if none is installed.
  const engineId = current && settings ? chosenEngine(current, settings, (id) => !!statuses[id]?.installed) : current?.component
  const component = engineId ? statuses[engineId] : undefined
  const alternatives = current ? toolEngines(current).filter((id) => id !== engineId).map((id) => statuses[id]).filter(Boolean) : []
  const extensions = (current?.extensions ?? []).map((id) => statuses[id]).filter(Boolean)
  const running = !!activeJob(jobs)

  return (
    <div className={`layout ${collapsed ? 'collapsed' : ''} ${running ? 'with-bar' : ''}`}>
      <nav className="sidebar" aria-label="Tools">
        <button className="collapse" onClick={() => setCollapsed(!collapsed)} aria-label={collapsed ? 'Expand the sidebar' : 'Collapse the sidebar'} aria-expanded={!collapsed}>
          {collapsed ? '›' : '‹'}
        </button>
        <div className="brand" title="Markmill">
          <img src={logo} alt="" />
          {!collapsed && <span>Markmill</span>}
        </div>
        {tools.map((t) => (
          <button key={t.id} className={`tool ${t.id === tool ? 'active' : ''}`} aria-current={t.id === tool ? 'page' : undefined} onClick={() => go({ kind: 'tool', tool: t.id })} title={t.name}>
            <span className="tool-icon" aria-hidden>
              <Icon name={t.id === 'pdf' ? 'pdf' : 'audio'} />
            </span>
            {!collapsed && (
              <span>
                {t.name}
                {(() => {
                  const busy = jobs.filter((j) => j.tool === t.id && ['queued', 'running', 'stopping'].includes(j.status)).length
                  return busy ? <span className="count" aria-label={`${busy} in the queue`}>{busy}</span> : null
                })()}
              </span>
            )}
          </button>
        ))}
        <div className="spacer" />
        <button className={`tool settings-button ${view.kind === 'settings' ? 'active' : ''}`} aria-current={view.kind === 'settings' ? 'page' : undefined} onClick={() => go({ kind: 'settings' })} title="Settings">
          <span className="tool-icon" aria-hidden>
            <Icon name="settings" />
          </span>
          {!collapsed && <span>Settings</span>}
        </button>
        {!collapsed && <div className="side-footer muted small">Everything runs on this computer.</div>}
      </nav>
      <main className="content">
        <SleepBanner />
        {view.kind === 'settings' ? (
          <SettingsPage tools={tools} onClose={() => setView({ kind: 'tool', tool: lastTool })} />
        ) : view.kind === 'review' ? (
          <ReviewPage jobId={view.jobId} guard={guard} onClose={() => setView({ kind: 'tool', tool: 'audio' })} />
        ) : view.kind === 'note' ? (
          <NoteView jobId={view.jobId} guard={guard} onClose={() => setView({ kind: 'tool', tool: view.tool })} onReview={(jobId) => setView({ kind: 'review', jobId })} onOpenSettings={() => {
            try {
              localStorage.setItem('settings-tab', 'general') // the online lookup setting is there
            } catch {
              // per-viewer convenience only
            }
            setView({ kind: 'settings' })
          }} />
        ) : (
          <>
            {settings && showWelcome(settings, jobs) && <Welcome onDone={() => saveSettings({ welcomed: true })} />}
            {current && <h1>{current.name}</h1>}
            {current && <p className="muted">{current.description}</p>}
            {current && component && !component.installed && <SetupCard status={component} alternatives={alternatives} onInstall={() => window.markmill.installComponent(component.id)} />}
            {current && component?.installed && settings && <ToolPanel tool={current} settings={settings} onSettings={saveSettings} jobs={jobs.filter((j) => j.tool === tool)} extensions={extensions} engine={component} onReview={(jobId) => setView({ kind: 'review', jobId })} onOpenNote={(jobId) => setView({ kind: 'note', jobId, tool: current.id })} onOpenSettings={() => setView({ kind: 'settings' })} />}
          </>
        )}
        <footer className="page-footer">
          <details className="log">
            <summary>Technical log</summary>
            <pre>{log.join('\n') || 'Nothing yet.'}</pre>
          </details>
        </footer>
      </main>
      <ActivityBar onOpenTool={(t) => go({ kind: 'tool', tool: t })} />
    </div>
  )
}
