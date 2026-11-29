// Picture link formats of the PDF tool. The
// engine writes the links (engines/sdk/markmill_engine/output.py: same
// formats, same checks; keep them alike). Pure: tested by scripts/test-image-links.ts.

export type ImageLinkFormat = 'obsidian' | 'markdown' | 'markdown-path' | 'custom'

export const IMAGE_LINK_FORMATS: { id: ImageLinkFormat; label: string; template?: string }[] = [
  { id: 'obsidian', label: 'Obsidian (by name)', template: '![[{name}]]' },
  { id: 'markdown', label: 'Markdown (by name)', template: '![{alt}](<{name}>)' },
  { id: 'markdown-path', label: 'Markdown with the relative path', template: '![{alt}](<{path}>)' },
  { id: 'custom', label: 'Custom template' }
]

export const LINK_VARIABLES = ['name', 'folder', 'alt', 'path', 'page'] as const

// Why a custom template cannot be used, or null.
export function templateError(template: unknown): string | null {
  if (typeof template !== 'string' || !template.trim()) return 'The template is empty.'
  if (template.length > 200) return 'The template is longer than 200 characters.'
  if (/[\x00-\x1f]/.test(template)) return 'The template must stay on one line.'
  const unknown = [...template.matchAll(/\{([^{}]*)\}/g)].map((m) => m[1]).find((v) => !(LINK_VARIABLES as readonly string[]).includes(v))
  if (unknown !== undefined) return `Unknown variable {${unknown}}.`
  if (!template.includes('{name}') && !template.includes('{path}')) return 'The template must contain {name} or {path}.'
  return null
}

// The template used: a bad or missing custom template gives Obsidian's, as in the engine.
export function linkTemplate(format: ImageLinkFormat | undefined, custom?: string): string {
  if (format === 'custom' && custom && templateError(custom) === null) return custom
  return IMAGE_LINK_FORMATS.find((f) => f.id === format)?.template ?? IMAGE_LINK_FORMATS[0].template!
}

export function pictureLink(template: string, v: { name: string; folder?: string; alt?: string; path?: string; page?: number }): string {
  const values: Record<string, string> = { name: v.name, folder: v.folder ?? '', alt: (v.alt ?? '').replace(/[[\]\r\n]+/g, ' ').split(/\s+/).filter(Boolean).join(' '), path: v.path || v.name, page: v.page === undefined ? '' : String(v.page) }
  return template.replace(/\{([^{}]*)\}/g, (m, k: string) => values[k] ?? m)
}

// The preview in the settings: a picture of page 16 of "Brown, 2017".
export function linkPreview(format: ImageLinkFormat | undefined, custom: string | undefined, imagesDir: boolean): string {
  const folder = 'Brown, 2017 images'
  const name = 'Brown, 2017 page0016-1.png'
  return pictureLink(linkTemplate(format, custom), { name, folder, alt: 'Image', path: `${imagesDir ? '../Pictures/' : ''}${folder}/${name}`, page: 16 })
}
