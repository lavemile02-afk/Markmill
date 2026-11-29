// Bibliographic data of a finished note: finding its DOI, writing the looked-up
// fields into its frontmatter and checking them against the file name. Pure:
// the lookup itself is in main/biblio.ts.
import { yamlValue } from './frontmatter.ts'

// The CSL names of the "Bibliographic (CSL)" profile a record can fill.
export const BIBLIO_KEYS = ['title', 'author', 'issued', 'container-title', 'DOI', 'URL'] as const
export type BiblioKey = (typeof BIBLIO_KEYS)[number]
// An unknown field is absent, never guessed.
export type BiblioFields = Partial<Record<Exclude<BiblioKey, 'author'>, string>> & { author?: string[] }
export interface BiblioResult {
  fields: BiblioFields
  source: 'Crossref' | 'OpenAlex'
  warnings: string[]
}

// Characters a DOI may hold here: no spaces, quotes, [ ] or | (Markdown links and tables).
const DOI = /^10\.\d{4,9}\/[^\s"'`\[\]|\\\x00-\x1f\x7f-\x9f]+$/
const DOI_IN_TEXT = /(?<![\w.])10\.\d{4,9}\/[^\s"'`\[\]|\\\x00-\x1f\x7f-\x9f]+/g

// Drops the punctuation a sentence or a link leaves after a DOI; a closing
// bracket stays when the DOI opens it, as in 10.1016/S0022-1694(00)00123-4.
function trimDoi(doi: string): string {
  const open: Record<string, string> = { ')': '(', '>': '<', '}': '{' }
  for (;;) {
    const last = doi.slice(-1)
    const unbalanced = last in open && doi.split(last).length > doi.split(open[last]).length
    if (!unbalanced && !/[.,;:*_]/.test(last)) return doi
    doi = doi.slice(0, -1)
  }
}

// A typed or pasted DOI ("10.…", "doi:10.…", "https://doi.org/10.…"), or null.
export function normalizeDoi(input: unknown): string | null {
  if (typeof input !== 'string' || input.length > 300) return null
  let text = input.trim().replace(/^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi\s*:\s*)/i, '')
  if (/^10\.\d+%2f/i.test(text)) text = text.replace(/%2f/i, '/')
  const doi = trimDoi(text)
  return doi.length <= 200 && DOI.test(doi) ? doi : null
}

// Markdown escapes underscores and the like: "10.1000/a\_b".
const doisIn = (text: string): string[] => {
  const found = new Map<string, string>() // DOIs ignore case
  for (const m of text.replace(/\\([_*()<>#~-])/g, '$1').match(DOI_IN_TEXT) ?? []) {
    const doi = normalizeDoi(m)
    if (doi && !found.has(doi.toLowerCase())) found.set(doi.toLowerCase(), doi)
  }
  return [...found.values()]
}

// The frontmatter block of a note: its lines and where the closing "---" starts.
// null: the note has none. Throws when it opens one Markmill cannot read safely.
function frontmatterOf(text: string): { start: number; end: number; after: number; lines: string[] } | null {
  const open = /^﻿?---[ \t]*\n/.exec(text)
  if (!open) return null
  const close = /^(?:---|\.\.\.)[ \t]*$/m
  const rest = text.slice(open[0].length)
  const m = close.exec(rest)
  if (!m) return null // a horizontal rule, not a frontmatter
  const block = rest.slice(0, m.index)
  const lines = block === '' ? [] : block.replace(/\n$/, '').split('\n')
  if (lines.some((l) => l.trim() && !/^(?:[ \t#]|-(?:[ \t]|$)|[^:]*:(?:[ \t]|$))/.test(l))) throw new Error('The block at the start of the note is not a frontmatter Markmill can read: correct it first.')
  const end = open[0].length + m.index
  return { start: open[0].length, end, after: end + m[0].length, lines }
}

// How many characters of the body may hold the document's own DOI.
const HEAD_CHARS = 4000

// The document's DOI: the frontmatter's, else those near the start of the body,
// before any reference list. Several results: the user chooses.
export function findDois(text: string): string[] {
  let body = text
  try {
    const front = frontmatterOf(text)
    if (front) {
      const own = doisIn(front.lines.filter((l) => /^["']?doi["']?[ \t]*:/i.test(l)).join('\n'))
      if (own.length) return own
      body = text.slice(front.after)
    }
  } catch {
    // unreadable frontmatter: the whole start of the note is searched
  }
  const head = body.slice(0, HEAD_CHARS + 200)
  const refs = /^[ \t]*(?:#{1,6}[ \t]*)?(?:\*\*)?(?:\d+\.?[ \t]+)?(?:references?(?: cited)?|bibliography|literature cited|works cited|références(?: bibliographiques)?|bibliographie)(?:\*\*)?[ \t]*:?[ \t]*$/im.exec(head)
  const cut = refs ? head.slice(0, refs.index) : head
  // A DOI that starts before the limit is read whole.
  return doisIn(cut.slice(0, HEAD_CHARS) + (/^\S*/.exec(cut.slice(HEAD_CHARS))?.[0] ?? ''))
}

const EMPTY = /^(?:""|''|\[[ \t]*\]|~|null)?$/i

// For comparing a value already in the note with the one found.
const plain = (v: string): string => v.replace(/https?:\/\/(?:dx\.)?doi\.org\//gi, '').replace(/\\"/g, '"').replace(/["'\[\]]|^[ \t]*-[ \t]+/gm, '').replace(/[\s,;]+/g, ' ').trim().toLowerCase()

const yaml = (v: string | string[]): string => (Array.isArray(v) ? `[${v.map(yamlValue).join(', ')}]` : yamlValue(v))
const shown = (v: string | string[]): string => (Array.isArray(v) ? v.join('; ') : v)

export interface Merge {
  text: string
  written: BiblioKey[] // added, or filled where the note had the key empty
  kept: { key: string; current: string; found: string }[] // differences: the note's value stays
}

// Writes the found fields into the frontmatter. Only empty or missing keys are
// written; every other line and the whole body stay as they are.
export function mergeFrontmatter(text: string, fields: BiblioFields): Merge {
  const front = frontmatterOf(text)
  const lines = [...(front?.lines ?? [])]
  const written: BiblioKey[] = []
  const kept: Merge['kept'] = []
  const added: string[] = []
  for (const key of BIBLIO_KEYS) {
    const value = fields[key]
    if (!value?.length) continue
    // Keys that differ only in case are the same property: "doi" is "DOI".
    const at = lines.findIndex((l) => new RegExp(`^(["']?)${key}\\1[ \\t]*:(?:[ \\t]|$)`, 'i').test(l))
    if (at < 0) {
      added.push(`${key}: ${yaml(value)}`)
      written.push(key)
      continue
    }
    const colon = lines[at].indexOf(':')
    const rest = lines[at].slice(colon + 1).trim()
    const comment = rest.startsWith('#') ? rest : ''
    let next = at + 1
    while (next < lines.length && /^(?:[ \t]+\S|-(?:[ \t]|$))/.test(lines[next])) next++
    const below = lines.slice(at + 1, next).join('\n')
    if (!below && (comment || EMPTY.test(rest))) {
      lines[at] = `${lines[at].slice(0, colon + 1)} ${yaml(value)}${comment && ` ${comment}`}`
      written.push(key)
    } else {
      const current = [rest, below].filter(Boolean).join('\n')
      if (plain(current) !== plain(shown(value))) kept.push({ key: lines[at].slice(0, colon), current: current.replace(/\s*\n\s*/g, ' '), found: shown(value) })
    }
  }
  if (!written.length) return { text, written, kept }
  const block = [...lines, ...added].map((l) => `${l}\n`).join('')
  if (front) return { text: text.slice(0, front.start) + block + text.slice(front.end), written, kept }
  const bom = text.startsWith('﻿') ? '﻿' : ''
  return { text: `${bom}---\n${block}---\n\n${text.slice(bom.length)}`, written, kept }
}

const letters = (s: string): string => ` ${s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}]+/gu, ' ').trim()} `

// Warnings when a source file named "Author, year" disagrees with the record.
export function fileNameWarnings(input: string, fields: BiblioFields): string[] {
  const name = input.split(/[\\/]/).pop() ?? ''
  const m = /^(\p{Lu}[^,\d_]{1,80}), ((?:18|19|20)\d\d)[a-z]?(?!\d)/u.exec(name.normalize('NFC'))
  if (!m) return []
  const warnings: string[] = []
  const surname = m[1].split(/\s+(?:et al\b|et\b|and\b|&)/)[0].trim()
  const first = fields.author?.[0]
  if (first && !letters(first).includes(letters(surname))) warnings.push(`The file name says "${surname}", but the first author of this record is "${first}".`)
  const year = fields.issued?.slice(0, 4)
  if (year && year !== m[2]) warnings.push(`The file name says ${m[2]}, but this record is from ${year}.`)
  return warnings
}
