// Tests of the bibliographic data: DOI search and input, record mapping and
// lookup (made-up records, fetch mocked: no network), frontmatter merge.
// Run: node --test scripts/test-biblio.ts   (from app/)
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fromCrossref, fromOpenAlex, lookupDoi } from '../src/main/biblio.ts'
import { cleanSettingsPatch } from '../src/main/safety.ts'
import { fileNameWarnings, findDois, mergeFrontmatter, normalizeDoi } from '../src/shared/biblio.ts'

const DOI = '10.9999/made.up-1'

test('typed or pasted DOI: forms accepted, anything else refused', () => {
  for (const s of [DOI, ` ${DOI}. `, `doi:${DOI}`, `DOI: ${DOI}`, `https://doi.org/${DOI}`, `http://dx.doi.org/${DOI}`, 'https://doi.org/10.9999%2Fmade.up-1']) assert.equal(normalizeDoi(s), DOI, s)
  assert.equal(normalizeDoi('10.9999/S0022-1694(00)00123-4'), '10.9999/S0022-1694(00)00123-4')
  assert.equal(normalizeDoi('(10.9999/a)'), null)
  for (const s of ['', '10.1/x', '10.9999/', '10.9999/a b', 'https://evil.example/10.9999/a', 'nature', `10.9999/${'x'.repeat(300)}`, '10.9999/a\nb', 42, null]) assert.equal(normalizeDoi(s), null, String(s))
})

test('DOI of a note: frontmatter first, else the start of the body', () => {
  assert.deepEqual(findDois(`---\nDOI: "${DOI}"\n---\n\nSee 10.9999/other.\n`), [DOI])
  assert.deepEqual(findDois(`---\nDOI:\n---\n\n# T\n\nhttps://doi.org/${DOI}.\n`), [DOI])
  assert.deepEqual(findDois(`[${DOI}](https://doi.org/${DOI}) and <https://doi.org/${DOI.toUpperCase()}>`), [DOI])
  assert.deepEqual(findDois('doi: 10.9999/a\\_b (10.9999/a_b)'), ['10.9999/a_b'])
  assert.deepEqual(findDois('Nothing here, version 10.5 / 2.'), [])
})

test('DOI of a note: references and the rest of the document are not searched', () => {
  assert.deepEqual(findDois(`# T\n\nShort.\n\n## References\n\nOne, 2001. doi:${DOI}\n`), [])
  assert.deepEqual(findDois(`# T\n\n**BIBLIOGRAPHIE**\n\n${DOI}\n`), [])
  assert.deepEqual(findDois(`# T\n\n${'word '.repeat(1000)}\n\n${DOI}\n`), [])
  // several different DOIs near the start: all returned, the user chooses
  assert.deepEqual(findDois(`${DOI} corrects 10.9999/older`), [DOI, '10.9999/older'])
})

const openAlex = {
  doi: `https://doi.org/${DOI}`,
  title: 'A <i>made-up</i>\n study &amp; more',
  publication_date: '2001-05-03',
  publication_year: 2001,
  authorships: [{ author: { display_name: 'Ada Example' } }, { author: {} }, null, { author: { display_name: 'Bo Sample' } }],
  primary_location: { source: { display_name: 'Journal of Nothing' } }
}
const crossref = {
  message: {
    DOI: DOI.toUpperCase(),
    title: ['A study'],
    author: [{ family: 'Example', given: 'Ada' }, { name: 'The Group' }, { family: 'Sample' }, 7],
    issued: { 'date-parts': [[2001, 5]] },
    'container-title': []
  }
}

test('record mapping: OpenAlex and Crossref to CSL names', () => {
  assert.deepEqual(fromOpenAlex(openAlex, DOI), { title: 'A made-up study & more', author: ['Ada Example', 'Bo Sample'], issued: '2001-05-03', 'container-title': 'Journal of Nothing', DOI, URL: `https://doi.org/${DOI}` })
  assert.deepEqual(fromCrossref(crossref, DOI), { title: 'A study', author: ['Example, Ada', 'The Group', 'Sample'], issued: '2001-05', DOI, URL: `https://doi.org/${DOI}` })
})

test('record mapping: wrong types are left out, another DOI is refused', () => {
  const odd = { doi: DOI, title: { a: 1 }, publication_date: 'soon', publication_year: '2001', authorships: 'x', primary_location: null }
  assert.deepEqual(fromOpenAlex(odd, DOI), { DOI, URL: `https://doi.org/${DOI}` })
  assert.deepEqual(fromCrossref({ message: { DOI, title: 'x', issued: { 'date-parts': [[null]] } } }, DOI), { DOI, URL: `https://doi.org/${DOI}` })
  assert.equal(fromOpenAlex({ ...openAlex, doi: '10.9999/else' }, DOI), null)
  assert.equal(fromCrossref([], DOI), null)
})

type Reply = Response | Error
const mock = (...replies: Reply[]) => {
  const calls: { url: string; init?: RequestInit }[] = []
  const f = (async (url: string, init?: RequestInit) => {
    calls.push({ url, init })
    const r = replies[calls.length - 1]
    if (r instanceof Error) throw r
    return r
  }) as unknown as typeof fetch
  return { f, calls }
}
const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status })

test('lookup: Crossref first, only the DOI and a generic User-Agent sent', async () => {
  const { f, calls } = mock(json(crossref))
  assert.equal((await lookupDoi(`https://doi.org/${DOI}`, f)).source, 'Crossref')
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, 'https://api.crossref.org/works/10.9999%2Fmade.up-1')
  assert.deepEqual(calls[0].init?.headers, { Accept: 'application/json', 'User-Agent': 'Markmill' })
  assert.equal(calls[0].init?.redirect, 'error')
  assert.ok(calls[0].init?.signal)
})

test('lookup: OpenAlex when Crossref fails; clear errors when both do', async () => {
  const { f, calls } = mock(json({}, 404), json(openAlex))
  assert.equal((await lookupDoi(DOI, f)).source, 'OpenAlex')
  assert.ok(calls[1].url.startsWith('https://api.openalex.org/works/doi:10.9999%2Fmade.up-1?select='))
  const both = (a: Reply, b: Reply) => lookupDoi(DOI, mock(a, b).f)
  await assert.rejects(both(json({}, 404), json({}, 404)), /knows this DOI/)
  await assert.rejects(both(new Error('x'), new Error('x')), /could not be reached/)
  await assert.rejects(both(json({}, 404), new Error('x')), /could not be reached/)
  await assert.rejects(both(new Response('<html>'), json({}, 503)), /no usable answer/)
  await assert.rejects(both(new Response('x'.repeat(5_000_001)), json({}, 404)), /no usable answer/)
  const none = mock()
  await assert.rejects(lookupDoi('not a doi', none.f), /not a DOI/)
  assert.equal(none.calls.length, 0)
})

const fields = { title: 'A "study": one', author: ['Example, Ada', 'Sample, Bo'], issued: '2001', 'container-title': 'Journal', DOI, URL: `https://doi.org/${DOI}` }

test('merge: fills empty keys, adds missing ones, keeps the rest byte for byte', () => {
  const body = '\n# Title \n\n---\n\ntext with trailing space \n'
  const note = `---\ntitle: "Mine"\nauthor:\nissued: ""\ncontainer-title: [] # to find\nmy-key:  [a,  b]\n---\n${body}`
  const m = mergeFrontmatter(note, fields)
  assert.equal(m.text, `---\ntitle: "Mine"\nauthor: ["Example, Ada", "Sample, Bo"]\nissued: 2001\ncontainer-title: [] # to find\nmy-key:  [a,  b]\nDOI: "${DOI}"\nURL: "https://doi.org/${DOI}"\n---\n${body}`)
  assert.deepEqual(m.written, ['author', 'issued', 'DOI', 'URL'])
  assert.deepEqual(m.kept.map((k) => k.key), ['title', 'container-title'])
})

test('merge: a value already there is never overwritten, whatever its form or case', () => {
  const note = `---\ndoi: https://doi.org/${DOI}\nauthor:\n  - "Example, Ada"\n  - Sample, Bo\nissued: 1999\ntitle: >\n  Long\n  title\n---\nBody`
  const m = mergeFrontmatter(note, { ...fields, URL: undefined, 'container-title': undefined })
  assert.equal(m.text, note)
  assert.deepEqual(m.written, [])
  assert.deepEqual(m.kept.map((k) => k.key), ['title', 'issued']) // same DOI and authors: no difference
})

test('merge: a note without frontmatter gets one; an unknown field is not written', () => {
  const m = mergeFrontmatter('# T\n\nBody\n', { DOI, issued: '2001' })
  assert.equal(m.text, `---\nissued: 2001\nDOI: "${DOI}"\n---\n\n# T\n\nBody\n`)
  assert.equal(mergeFrontmatter('---\n---\nx', { issued: '2001' }).text, '---\nissued: 2001\n---\nx')
  assert.equal(mergeFrontmatter('\uFEFFx', { issued: '2001' }).text, '\uFEFF---\nissued: 2001\n---\n\nx')
  // a lone horizontal rule is body, not a frontmatter
  assert.equal(mergeFrontmatter('---\nx\n', { issued: '2001' }).text, '---\nissued: 2001\n---\n\n---\nx\n')
  assert.throws(() => mergeFrontmatter('---\njust prose\n---\n', { issued: '2001' }), /not a frontmatter/)
})

test('merge: values from the record cannot break the YAML', () => {
  const title = fromCrossref({ message: { DOI, title: ['a"\n---\nevil: \\ yes\u0085\u2028b'] } }, DOI)!.title!
  assert.equal(mergeFrontmatter('x', { title }).text, '---\ntitle: "a\\" --- evil: \\\\ yes b"\n---\n\nx')
})

test('file named "Author, year": disagreements are warned', () => {
  const r = { author: ['Ada Évans', 'Bo Sample'], issued: '2007-01-02' }
  assert.deepEqual(fileNameWarnings('C:\\x\\Evans et Warburton, 2007.pdf', r), [])
  assert.deepEqual(fileNameWarnings('Evans et al., 2007b.pdf', r), [])
  assert.deepEqual(fileNameWarnings('scan 12.pdf', r), [])
  assert.deepEqual(fileNameWarnings('Evans, 2007.pdf', {}), [])
  assert.equal(fileNameWarnings('Brown, 2017.pdf', r).length, 2)
  assert.match(fileNameWarnings('Evans, 2008.pdf', r)[0], /2008.*2007/)
})

test('online lookup setting: a boolean only', () => {
  assert.deepEqual(cleanSettingsPatch({ onlineLookup: true }), { onlineLookup: true })
  assert.deepEqual(cleanSettingsPatch({ onlineLookup: 'yes' }), {})
})
