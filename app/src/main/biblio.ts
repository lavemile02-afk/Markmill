// The one online lookup of Markmill, off unless the user turns it on: the
// record of a DOI from Crossref (authors as "Family, Given"), else OpenAlex. Only the DOI is sent. Answers
// are untrusted: every field is type-checked and flattened to one line.
import { normalizeDoi } from '../shared/biblio.ts'
import type { BiblioFields, BiblioResult } from '../shared/biblio.ts'

const TIMEOUT_MS = 15_000
const MAX_BYTES = 5_000_000 // papers with thousands of authors are large
const MAX_AUTHORS = 100

type Obj = Record<string, unknown>
const obj = (v: unknown): Obj => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Obj) : {})
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }

// One line of plain text: titles come with <i> tags and HTML entities.
function text(v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined
  const t = v
    .slice(0, 2000)
    .replace(/<\/?[a-z][^<>]{0,200}>/gi, '')
    .replace(/&(amp|lt|gt|quot|apos|nbsp);/g, (_m, e: string) => ENTITIES[e])
    .replace(/\s+/g, ' ')
    .replace(/[\x00-\x1f\x7f-\x9f]/g, '')
    .trim()
  return t || undefined
}

const two = (n: unknown): string => String(n).padStart(2, '0')

function isoDate(year: unknown, month?: unknown, day?: unknown): string | undefined {
  const int = (n: unknown, min: number, max: number): boolean => Number.isInteger(n) && (n as number) >= min && (n as number) <= max
  if (!int(year, 1000, 2200)) return undefined
  if (!int(month, 1, 12)) return String(year)
  return int(day, 1, 31) ? `${year}-${two(month)}-${two(day)}` : `${year}-${two(month)}`
}

function record(doi: string, title: string | undefined, authors: (string | undefined)[], issued: string | undefined, container: string | undefined): BiblioFields {
  const author = authors.filter((a): a is string => !!a).slice(0, MAX_AUTHORS)
  const fields: BiblioFields = { title, author: author.length ? author : undefined, issued, 'container-title': container }
  for (const k of Object.keys(fields) as (keyof BiblioFields)[]) if (!fields[k]) delete fields[k]
  // The DOI asked for, which the record was checked to be.
  return { ...fields, DOI: doi, URL: `https://doi.org/${encodeURI(doi)}` }
}

const sameDoi = (found: unknown, doi: string): boolean => normalizeDoi(found)?.toLowerCase() === doi.toLowerCase()

// null: not the record of this DOI. OpenAlex names authors "Given Family" and
// gives no separate family name: kept as written rather than split by guess.
export function fromOpenAlex(body: unknown, doi: string): BiblioFields | null {
  const w = obj(body)
  if (!sameDoi(w.doi, doi)) return null
  const date = typeof w.publication_date === 'string' ? /^(\d{4})-(\d\d)-(\d\d)$/.exec(w.publication_date) : null
  const issued = date ? isoDate(Number(date[1]), Number(date[2]), Number(date[3])) : isoDate(w.publication_year)
  const authors = list(w.authorships).map((a) => text(obj(obj(a).author).display_name))
  return record(doi, text(w.title), authors, issued, text(obj(obj(w.primary_location).source).display_name))
}

export function fromCrossref(body: unknown, doi: string): BiblioFields | null {
  const m = obj(obj(body).message)
  if (!sameDoi(m.DOI, doi)) return null
  const authors = list(m.author).map((a) => {
    const p = obj(a)
    const family = text(p.family)
    const given = text(p.given)
    return family ? (given ? `${family}, ${given}` : family) : text(p.name)
  })
  const [year, month, day] = list(list(obj(m.issued)['date-parts'])[0])
  return record(doi, text(list(m.title)[0]), authors, isoDate(year, month, day), text(list(m['container-title'])[0]))
}

const SOURCES = [
  { source: 'Crossref' as const, url: (doi: string) => `https://api.crossref.org/works/${encodeURIComponent(doi)}`, read: fromCrossref },
  { source: 'OpenAlex' as const, url: (doi: string) => `https://api.openalex.org/works/doi:${encodeURIComponent(doi)}?select=doi,title,publication_date,publication_year,authorships,primary_location`, read: fromOpenAlex }
]

type Failure = 'not found' | 'offline' | 'bad answer'

async function getJson(url: string, fetcher: typeof fetch): Promise<{ body: unknown } | { failure: Failure }> {
  try {
    // No redirects (they could leave these two hosts); a generic User-Agent.
    const res = await fetcher(url, { headers: { Accept: 'application/json', 'User-Agent': 'Markmill' }, redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(TIMEOUT_MS) })
    if (res.status === 404) return { failure: 'not found' }
    if (!res.ok || !res.body) return { failure: 'bad answer' }
    const chunks: Uint8Array[] = []
    let size = 0
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      size += chunk.length
      if (size > MAX_BYTES) return { failure: 'bad answer' } // leaving the loop cancels the download
      chunks.push(chunk)
    }
    try {
      return { body: JSON.parse(Buffer.concat(chunks).toString('utf-8')) }
    } catch {
      return { failure: 'bad answer' }
    }
  } catch {
    return { failure: 'offline' }
  }
}

const MESSAGES: Record<Failure, string> = {
  offline: 'Crossref and OpenAlex could not be reached: check the Internet connection, then try again.',
  'bad answer': 'Crossref and OpenAlex gave no usable answer (busy or changed): try again later.',
  'not found': 'Neither Crossref nor OpenAlex knows this DOI: check that it is written exactly.'
}

export async function lookupDoi(input: unknown, fetcher: typeof fetch = fetch): Promise<Omit<BiblioResult, 'warnings'>> {
  const doi = normalizeDoi(input)
  if (!doi) throw new Error('This is not a DOI: it looks like 10.1234/abcd.')
  const failures: Failure[] = []
  for (const s of SOURCES) {
    const answer = await getJson(s.url(doi), fetcher)
    if ('failure' in answer) failures.push(answer.failure)
    else {
      const fields = s.read(answer.body, doi)
      if (fields) return { fields, source: s.source }
      failures.push('bad answer')
    }
  }
  // "Not found" only when both say so: otherwise the other trouble is the news.
  throw new Error(MESSAGES[failures.find((f) => f === 'offline') ?? failures.find((f) => f === 'bad answer') ?? 'not found'])
}
