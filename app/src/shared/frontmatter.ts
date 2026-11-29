// Frontmatter profiles: an ordered list of properties whose values are templates
// ("{title}", "from {source}"). The engines write the notes
// (engines/sdk/markmill_engine/output.py renders the same way; both are tested on
// engines/tests/frontmatter_vectors.json: keep them alike). This module renders
// the Settings preview and checks what the renderer sends. Pure.
import type { ToolId } from './types'

export interface Property {
  key: string
  value: string
}
export interface Profile {
  id: string
  name: string
  builtin: boolean
  properties: Property[]
}

export const NO_FRONTMATTER = 'none'
export const MINIMAL = 'minimal'
export const CSL = 'csl'
export const VARIABLES = ['title', 'source', 'date', 'engine', 'pages', 'duration', 'language', 'tags'] as const
export const MAX_PROFILES = 50
export const MAX_PROPERTIES = 40

const p = (key: string, value = ''): Property => ({ key, value })

// Read-only, the same for everyone. Minimal is today's note: the engine adds the
// fields of its tool (pages, duration, language…) and skips an empty one, so it is
// not sent as properties (jobFrontmatter); the list here is what a copy starts from.
export const BUILTIN_PROFILES: Profile[] = [
  { id: MINIMAL, name: 'Minimal', builtin: true, properties: [p('title', '{title}'), p('source', '{source}'), p('date', '{date}'), p('engine', '{engine}'), p('tags', '{tags}')] },
  {
    id: CSL,
    name: 'Bibliographic (CSL)',
    builtin: true,
    properties: [p('title', '{title}'), p('author'), p('issued'), p('container-title'), p('DOI'), p('URL'), p('note-type'), p('origin'), p('source-file', '{source}'), p('conversion', '{engine}'), p('created', '{date}')]
  }
]

// A key YAML takes as is: a letter, digit or _ first, then also space . -
const KEY = /^[\p{L}\p{N}_][\p{L}\p{N}_ .-]*$/u

// Why a list of properties cannot be written, or null.
export function propertiesError(properties: unknown): string | null {
  if (!Array.isArray(properties) || properties.length > MAX_PROPERTIES) return `A profile has at most ${MAX_PROPERTIES} properties.`
  const seen = new Set<string>()
  for (const q of properties) {
    const { key, value } = (typeof q === 'object' && q !== null ? q : {}) as Record<string, unknown>
    if (typeof key !== 'string' || typeof value !== 'string') return 'A property needs a key and a value.'
    if (key.length > 64 || !KEY.test(key) || key !== key.trim()) return `The key "${key}" is empty or has characters YAML cannot take as a key.`
    if (seen.has(key)) return `The key "${key}" appears twice.`
    seen.add(key)
    if (value.length > 500 || /[\x00-\x1f]/.test(value)) return `The value of "${key}" is too long or has a line break.`
  }
  return null
}

// Why the user's profiles cannot be saved, or null.
export function profilesError(profiles: unknown): string | null {
  if (!Array.isArray(profiles) || profiles.length > MAX_PROFILES) return `At most ${MAX_PROFILES} profiles.`
  const ids = new Set<string>([NO_FRONTMATTER, ...BUILTIN_PROFILES.map((b) => b.id)])
  for (const q of profiles) {
    const { id, name, builtin, properties } = (typeof q === 'object' && q !== null ? q : {}) as Record<string, unknown>
    if (typeof id !== 'string' || !/^[\w-]{1,64}$/.test(id) || ids.has(id)) return 'A profile needs its own id.'
    ids.add(id)
    if (typeof name !== 'string' || !name.trim() || name.length > 80) return 'A profile needs a name of 80 characters at most.'
    if (builtin !== false) return 'Only the profiles shipped with Markmill are built in.'
    const bad = propertiesError(properties)
    if (bad) return bad
  }
  return null
}

export function yamlValue(text: string): string {
  if (/^[A-Za-z0-9_.-]+$/.test(text) && !['yes', 'no', 'true', 'false', 'null', 'on', 'off'].includes(text.toLowerCase())) return text
  return `"${text.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
}

export type Values = Partial<Record<(typeof VARIABLES)[number], string | string[]>>

function renderValue(template: string, values: Values): string {
  if (template === '{tags}') return `[${[values.tags ?? []].flat().join(', ')}]`
  const text = template.replace(/\{([^{}]*)\}/g, (m, k: string) => {
    if (!(VARIABLES as readonly string[]).includes(k)) return m
    const v = values[k as keyof Values] ?? ''
    return Array.isArray(v) ? v.join(', ') : v
  })
  const flat = text.split(/\s+/).filter(Boolean).join(' ')
  return flat ? yamlValue(flat) : ''
}

// The block an engine writes for these properties; a property without a value keeps its key.
export function renderFrontmatter(properties: Property[], values: Values): string {
  const lines = properties.map((q) => {
    const v = renderValue(q.value, values)
    return v ? `${q.key}: ${v}` : `${q.key}:`
  })
  return ['---', ...lines, '---', '', ''].join('\n')
}

// Example values for the preview in Settings.
export function exampleValues(tool: ToolId): Values {
  const date = new Date().toISOString().slice(0, 10)
  return tool === 'pdf'
    ? { title: 'Brown, 2017', source: 'Brown, 2017.pdf', date, engine: 'Markmill, Docling 2.137.0', pages: '12', tags: ['pdf'] }
    : { title: 'Interview', source: 'Interview.m4a', date, engine: 'Markmill, Cohere Transcribe', duration: '00:42:10', language: 'fr', tags: ['transcript'] }
}

type Chosen = { frontmatterProfile?: Partial<Record<ToolId, string>>; frontmatterProfiles?: Profile[] }

// The profile id of a tool.
export function profileIdFor(s: Chosen, tool: ToolId): string {
  return s.frontmatterProfile?.[tool] ?? MINIMAL
}

export function allProfiles(s: Chosen): Profile[] {
  return [...BUILTIN_PROFILES, ...(s.frontmatterProfiles ?? [])]
}

// What the engine gets in the job's options. Minimal (and a profile that no longer
// exists) sends no properties: the engine writes its own default fields.
export function jobFrontmatter(s: Chosen, tool: ToolId): { frontmatter: boolean; frontmatter_profile?: { properties: Property[] } } {
  const id = profileIdFor(s, tool)
  if (id === NO_FRONTMATTER) return { frontmatter: false }
  const profile = id === MINIMAL ? undefined : allProfiles(s).find((q) => q.id === id)
  return profile ? { frontmatter: true, frontmatter_profile: { properties: profile.properties } } : { frontmatter: true }
}
