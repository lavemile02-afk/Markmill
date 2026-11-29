// Readable lines from an engine's report (PDF or audio), for the "Details"
// of a finished file. Pure: tested by scripts/test-report-view.ts.

const KIND: Record<string, string> = { native: 'with a text layer', scanned: 'scanned', 'ocr-layer': 'with an old OCR layer', blank: 'blank' }

function n(x: unknown): number | undefined {
  return typeof x === 'number' && Number.isFinite(x) ? x : undefined
}

export function reportLines(r: Record<string, unknown> | undefined): string[] {
  if (!r) return []
  const out: string[] = []
  const pagesIn = n(r.pages_in)
  if (pagesIn !== undefined) {
    const kinds = r.page_kinds as Record<string, number> | undefined
    const parts = kinds ? Object.entries(kinds).map(([k, v]) => `${v} ${KIND[k] ?? k}`) : []
    const range = Array.isArray(r.page_range) ? ` (pages ${r.page_range[0]}-${r.page_range[1]} only)` : ''
    out.push(`Pages: ${pagesIn} in${range}, ${n(r.pages_out) ?? '?'} out${parts.length ? ` (${parts.join(', ')})` : ''}`)
  }
  if (r.format === 'epub') out.push(`EPUB book: ${n(r.chapters_in) ?? '?'} chapter file(s) in reading order`)
  if (n(r.duration_s) !== undefined) out.push(`Audio: ${Math.round(n(r.duration_s)! / 60)} min, ${n(r.segments) ?? '?'} segments${n(r.speed) ? `, ${n(r.speed)} times real time` : ''}`)
  const found = [
    [n(r.tables), 'tables'],
    [n(r.pictures), 'pictures'],
    [n(r.equations_detected) === undefined ? n(r.formulas) : undefined, 'equations'],
    [n(r.chapters), 'chapter notes']
  ].filter(([v]) => v) as [number, string][]
  if (found.length) out.push(`Found: ${found.map(([v, l]) => `${v} ${l}`).join(', ')}`)
  const MODE: Record<string, string> = { image: 'as pictures', 'image+latex': 'as pictures with their LaTeX', latex: 'as LaTeX with their pictures' }
  const reader = typeof r.equation_reader === 'string' && r.equation_mode !== 'image' ? `, read by ${r.equation_reader}${n(r.equations_read) !== undefined ? ` (${r.equations_read} read)` : ''}` : ''
  if (n(r.equations_detected)) out.push(`Equations: ${r.equations_detected} ${MODE[String(r.equation_mode)] ?? ''}${n(r.equation_images) !== undefined && r.equation_mode !== 'latex' ? ` (${r.equation_images} pictures)` : ''}${reader}`.replace(/ +\(/, ' ('))
  const LINKS: Record<string, string> = { obsidian: 'Obsidian (![[name]])', markdown: 'Markdown, by name', 'markdown-path': 'Markdown, with the relative path', custom: 'custom template' }
  if (typeof r.image_links === 'string' && (n(r.pictures) || n(r.equation_images))) out.push(`Picture links: ${LINKS[r.image_links] ?? r.image_links}`)
  if (n(r.hq_pages)) out.push(`High-quality OCR: ${r.hq_pages} page(s)${r.hq_engine ? ` (${r.hq_engine})` : ''}`)
  if (n(r.ocr_layer_kept) || n(r.ocr_layer_replaced)) out.push(`Old OCR layers: ${n(r.ocr_layer_kept) ?? 0} kept, ${n(r.ocr_layer_replaced) ?? 0} replaced by a new OCR`)
  const fixes = r.text_fixes as Record<string, number> | undefined
  if (fixes) {
    const label: Record<string, string> = { joined: 'words split at a line end joined', entities: 'HTML entities', repaired: 'symbols repaired', symbol_font: 'Symbol-font characters', soft_hyphens: 'soft hyphens removed', spaced_headings: 'spaced headings', html_wrappers: 'HTML wrappers removed', ligatures: 'ligatures', spaces: 'no-break spaces', hyphenated: 'compounds rejoined', accents: 'separated accents rejoined',layer_repaired: 'symbols put back from the text layer' }
    const parts = Object.entries(fixes)
      .filter(([k, v]) => v && label[k])
      .map(([k, v]) => `${v} ${label[k]}`)
    if (parts.length) out.push(`Text clean-up: ${parts.join(', ')}`)
    if (fixes.unreadable) out.push(`Unreadable characters: ${fixes.unreadable} (shown as �)`)
  }
  const repeated = r.repeated_lines as { removed?: number; lines?: string[] } | undefined
  if (repeated && n(repeated.removed)) {
    const lines = Array.isArray(repeated.lines) ? repeated.lines.filter((l) => typeof l === 'string') : []
    out.push(`Repeated lines removed: ${repeated.removed}${lines.length ? ` (${lines.map((l) => `“${l.length > 120 ? `${l.slice(0, 119)}…` : l}”`).join('; ')})` : ''}`)
  }
  if (typeof r.moved_to === 'string') out.push(`Source file moved to ${r.moved_to}`)
  if (n(r.seconds) !== undefined) out.push(`Engine time: ${Math.round(n(r.seconds)!)} s`)
  return out
}
