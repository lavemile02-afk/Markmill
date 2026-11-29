// Frontmatter profiles: the editor in Settings > Tools, and the per-tool choice in
// the tool's "Conversion" card. Built-in profiles are read-only (duplicate to change
// one); a user profile is saved at once while it is valid.
import { useEffect, useState } from 'react'
import { allProfiles, exampleValues, MINIMAL, NO_FRONTMATTER, profileIdFor, propertiesError, renderFrontmatter, VARIABLES, type Profile, type Property } from '../../shared/frontmatter'
import type { Settings, ToolId } from '../../shared/types'
import { saveSettings } from './store'

const newId = (): string => `p-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`

// Which profile a tool writes: a profile, or "No frontmatter".
export function FrontmatterChoice({ tool, settings, onSettings }: { tool: ToolId; settings: Settings; onSettings: (p: Partial<Settings>) => void }) {
  const profiles = allProfiles(settings)
  const id = profileIdFor(settings, tool)
  const value = id === NO_FRONTMATTER || profiles.some((p) => p.id === id) ? id : MINIMAL
  return (
    <label title="The properties written at the top of each note. Edit profiles in Settings > Tools.">
      Note properties{' '}
      <select value={value} onChange={(e) => onSettings({ frontmatterProfile: { [tool]: e.target.value } })}>
        {profiles.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
        <option value={NO_FRONTMATTER}>No frontmatter</option>
      </select>
    </label>
  )
}

function Preview({ properties }: { properties: Property[] }) {
  return (
    <div className="fm-previews">
      {(['pdf', 'audio'] as ToolId[]).map((t) => (
        <div key={t}>
          <div className="muted small">Example, {t === 'pdf' ? 'PDF' : 'recording'}</div>
          <pre className="fm-preview">{renderFrontmatter(properties, exampleValues(t)).trimEnd()}</pre>
        </div>
      ))}
    </div>
  )
}

function Rows({ profile, onChange }: { profile: Profile; onChange: (rows: Property[]) => void }) {
  const [rows, setRows] = useState<Property[]>(profile.properties)
  useEffect(() => setRows(profile.properties), [profile.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const error = propertiesError(rows)
  const update = (next: Property[]): void => {
    setRows(next)
    if (propertiesError(next) === null) onChange(next)
  }
  const set = (i: number, patch: Partial<Property>): void => update(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)))
  const move = (i: number, d: number): void => {
    const next = [...rows]
    ;[next[i], next[i + d]] = [next[i + d], next[i]]
    update(next)
  }
  return (
    <>
      <ol className="fm-rows">
        {rows.map((r, i) => (
          <li key={i} className="fm-row">
            <input type="text" className="fm-key" value={r.key} aria-label={`Property ${i + 1}: key`} placeholder="key" spellCheck={false} onChange={(e) => set(i, { key: e.target.value })} />
            <input type="text" className="fm-value" value={r.value} aria-label={`Property ${i + 1}: value`} placeholder="value, empty or with {variables}" spellCheck={false} onChange={(e) => set(i, { value: e.target.value })} />
            <select aria-label={`Property ${i + 1}: insert a variable`} value="" onChange={(e) => e.target.value && set(i, { value: r.value + `{${e.target.value}}` })}>
              <option value="">Insert variable</option>
              {VARIABLES.map((v) => (
                <option key={v} value={v}>{`{${v}}`}</option>
              ))}
            </select>
            <span className="fm-buttons">
              <button className="icon" aria-label={`Move property ${i + 1} up`} title="Move up" disabled={i === 0} onClick={() => move(i, -1)}>↑</button>
              <button className="icon" aria-label={`Move property ${i + 1} down`} title="Move down" disabled={i === rows.length - 1} onClick={() => move(i, 1)}>↓</button>
              <button className="icon" aria-label={`Remove property ${i + 1}`} title="Remove" onClick={() => update(rows.filter((_, j) => j !== i))}>✕</button>
            </span>
          </li>
        ))}
      </ol>
      <div className="actions fm-add">
        <button onClick={() => setRows([...rows, { key: '', value: '' }])}>Add a property</button>
      </div>
      {error && (
        <p className="error small" role="alert">
          {error} Not saved yet.
        </p>
      )}
    </>
  )
}

function ReadOnlyRows({ properties }: { properties: Property[] }) {
  return (
    <ol className="fm-rows">
      {properties.map((r, i) => (
        <li key={i} className="fm-row">
          <code className="fm-key">{r.key}</code> <code className="fm-value muted">{r.value || '(empty)'}</code>
        </li>
      ))}
    </ol>
  )
}

export function FrontmatterProfiles({ settings }: { settings: Settings }) {
  const profiles = allProfiles(settings)
  const [selected, setSelected] = useState(MINIMAL)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [deleting, setDeleting] = useState(false)
  const profile = profiles.find((p) => p.id === selected) ?? profiles[0]
  const mine = settings.frontmatterProfiles ?? []
  const save = (next: Profile[]): void => void saveSettings({ frontmatterProfiles: next })

  const duplicate = (): void => {
    const copy: Profile = { id: newId(), name: `${profile.name} (copy)`.slice(0, 80), builtin: false, properties: profile.properties.map((p) => ({ ...p })) }
    save([...mine, copy])
    setSelected(copy.id)
  }
  const remove = (): void => {
    const use = (['pdf', 'audio'] as ToolId[]).filter((t) => profileIdFor(settings, t) === profile.id)
    saveSettings({ frontmatterProfiles: mine.filter((p) => p.id !== profile.id), frontmatterProfile: Object.fromEntries(use.map((t) => [t, MINIMAL])) })
    setSelected(MINIMAL)
    setDeleting(false)
  }
  const patch = (change: Partial<Profile>): void => save(mine.map((p) => (p.id === profile.id ? { ...p, ...change } : p)))

  return (
    <div className="fm-editor">
      <div className="setting-name">Note properties (frontmatter)</div>
      <div className="muted small">The properties at the top of each note, as Obsidian shows them. Choose a profile for each tool in its Conversion card. A property without a value keeps its key, empty.</div>
      <div className="fm-bar">
        <label>
          Profile{' '}
          <select value={profile.id} onChange={(e) => { setSelected(e.target.value); setRenaming(null); setDeleting(false) }}>
            {profiles.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
                {p.builtin ? ' (built in)' : ''}
              </option>
            ))}
          </select>
        </label>
        <span className="actions">
          <button onClick={duplicate}>Duplicate</button>
          {!profile.builtin && <button onClick={() => setRenaming(profile.name)}>Rename</button>}
          {!profile.builtin && !deleting && <button onClick={() => setDeleting(true)}>Delete</button>}
          {deleting && (
            <>
              <button onClick={remove}>Delete “{profile.name}”</button>
              <button onClick={() => setDeleting(false)}>Keep it</button>
            </>
          )}
        </span>
      </div>
      {renaming !== null && (
        <div className="fm-bar">
          <input type="text" className="fm-key" aria-label="New name" value={renaming} maxLength={80} autoFocus onChange={(e) => setRenaming(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && renaming.trim()) { patch({ name: renaming.trim() }); setRenaming(null) } else if (e.key === 'Escape') setRenaming(null) }} />
          <button disabled={!renaming.trim()} onClick={() => { patch({ name: renaming.trim() }); setRenaming(null) }}>Save name</button>
          <button onClick={() => setRenaming(null)}>Cancel</button>
        </div>
      )}
      {profile.builtin ? (
        <>
          <p className="muted small">Built-in profiles cannot be changed: duplicate this one to make your own.{profile.id === MINIMAL ? ' Each tool adds its own fields (pages, duration, language…) and leaves out the empty ones.' : ''}</p>
          <ReadOnlyRows properties={profile.properties} />
        </>
      ) : (
        <Rows profile={profile} onChange={(properties) => patch({ properties })} />
      )}
      <Preview properties={profile.properties} />
    </div>
  )
}
