import type { ComponentStatus } from '../../shared/types'

// An optional component of a tool: installed, unsupported here, or to install.
export function ExtensionNote({ ext, used = true }: { ext: ComponentStatus; used?: boolean }) {
  if (ext.installed) return <div className="extension-line muted small">{ext.name}: {used ? 'on' : 'off (Settings › Tools)'}</div>
  if (!ext.supported) return <div className="extension muted small">The {ext.name} needs an NVIDIA graphics card; Markmill works without it.</div>
  const p = ext.progress
  return (
    <div className="extension small">
      {ext.installing && p ? (
        <>
          {p.done > 0 ? <progress max={p.total} value={p.done} /> : <progress />} <span className="muted">{p.message}</span>
        </>
      ) : (
        <>
          <span>
            {ext.description} (about {(ext.sizeMb / 1000).toFixed(1)} GB to download){' '}
          </span>
          <button onClick={() => window.markmill.installComponent(ext.id)}>Install</button>
          {p?.message && <span className="error"> {p.message}</span>}
        </>
      )}
    </div>
  )
}
