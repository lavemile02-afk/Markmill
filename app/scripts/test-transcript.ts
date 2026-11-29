// Tests of the review mode's pure part (src/shared/transcript.ts).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { applyEdits, cleanName, parseTranscript, previewReplace, resolveTurns, reviseTranscript, seconds, speakerRows, speakerSamples, withName } from '../src/shared/transcript.ts'
import type { Transcript } from '../src/shared/transcript.ts'

const NOTE = [
  '---',
  'title: Lecture',
  'tags: [transcript]',
  '---',
  '',
  '# Lecture',
  '',
  '`00:00` Bonjour à tous.',
  '',
  '`01:05` Today we talk about peat.',
  '',
  '> [!note] Passage to check at 01:05 (looks like en)',
  '> Parakeet: Today we talk about peat.',
  '',
  '`1:02:03` La tourbe est un sol organique.',
  ''
].join('\n')

test('paragraphs, timestamps and flags', () => {
  const ps = parseTranscript(NOTE)
  assert.deepEqual(
    ps.map((p) => [p.clock, p.start, p.text, p.flags.length]),
    [
      ['00:00', 0, 'Bonjour à tous.', 0],
      ['01:05', 65, 'Today we talk about peat.', 1],
      ['1:02:03', 3723, 'La tourbe est un sol organique.', 0]
    ]
  )
  assert.equal(seconds('1:02:03'), 3723)
})

test('frontmatter values are never paragraphs', () => {
  assert.ok(!parseTranscript(NOTE).some((p) => p.text.includes('title')))
})

test('an edit replaces one line only; everything else is kept', () => {
  const p = parseTranscript(NOTE)[0]
  const { note, skipped } = applyEdits(NOTE, { [p.key]: { text: 'Bonjour à toutes et à tous.', original: p.text, at: '' } })
  assert.deepEqual(skipped, [])
  assert.equal(note, NOTE.replace('`00:00` Bonjour à tous.', '`00:00` Bonjour à toutes et à tous.'))
})

test('an edit whose original changed is skipped, not applied elsewhere', () => {
  const p = parseTranscript(NOTE)[0]
  const changed = NOTE.replace('Bonjour à tous.', 'Salut.')
  const { note, skipped } = applyEdits(changed, { [p.key]: { text: 'X', original: p.text, at: '' } })
  assert.equal(note, changed)
  assert.deepEqual(skipped, [p.key])
})

test('line breaks typed in an edit stay one paragraph line; CRLF notes stay CRLF', () => {
  const crlf = NOTE.replace(/\n/g, '\r\n')
  const p = parseTranscript(crlf)[2]
  const { note } = applyEdits(crlf, { [p.key]: { text: 'La tourbe\nest organique.', original: p.text, at: '' } })
  assert.ok(note.includes('`1:02:03` La tourbe est organique.\r\n'))
})

test('meetings: the speaker is read and kept when the text is edited', () => {
  const note = '---\nspeakers: 2\n---\n# Réunion\n\n**Speaker 1** `00:00` Bonjour à tous.\n\n**Speaker 2** `00:04` Merci.\n\n**Speaker 1** Sans horodatage.\n'
  const ps = parseTranscript(note)
  assert.deepEqual(ps.map((p) => [p.speaker, p.clock, p.text]), [['Speaker 1', '00:00', 'Bonjour à tous.'], ['Speaker 2', '00:04', 'Merci.'], ['Speaker 1', null, 'Sans horodatage.']])
  const { note: out } = applyEdits(note, { [ps[1].key]: { text: 'Merci beaucoup.', original: 'Merci.', at: '' } })
  assert.ok(out.includes('**Speaker 2** `00:04` Merci beaucoup.'))
  assert.ok(out.includes('**Speaker 1** `00:00` Bonjour à tous.'))
})

test('speaker samples: two passages of each voice, far apart, 2 to 12 s', () => {
  const lines = ['# Réunion', '']
  const add = (spk: string, clock: string, text: string): void => {
    lines.push(`**${spk}** \`${clock}\` ${text}`, '')
  }
  add('Speaker 1', '00:00', 'Bonjour.')
  add('Speaker 2', '00:05', 'Salut, on commence ?')
  add('Speaker 1', '00:06', 'Oui.') // 1 s: too short when longer ones exist
  add('Speaker 1', '00:10', 'Long passage.')
  add('Speaker 2', '00:40', 'Encore.')
  add('Speaker 1', '02:00', 'Plus tard.')
  add('Speaker 2', '02:30', 'Fin.')
  const s = speakerSamples(parseTranscript(lines.join('\n')))
  assert.deepEqual(s.map((x) => x.speaker), ['Speaker 1', 'Speaker 2'])
  assert.deepEqual(s[0].samples.map((x) => [x.start, x.end]), [[10, 22], [120, 132]])
  assert.deepEqual(s[1].samples.map((x) => x.start), [40, 150])
  assert.equal(s[0].paragraphs, 4)
})

// A meeting as the engine writes it: the first paragraph covers two cues.
const MEETING = '---\nspeakers: 2\n---\n\n# R\n\n**Speaker 1** `00:00` Bonjour à tous. On commence.\n\n**Speaker 2** `00:04` Oui & non.\n\n> [!note] Passage to check at 00:04\n> x\n\n**Speaker 1** `00:09` Au revoir.\n'
const cues = (list: [string, string, string][], vtt = false): string => {
  const t = (at: string): string => `00:00:${at}${vtt ? '.' : ','}000`
  const blocks = list.map(([a, b, text], i) => `${vtt ? '' : `${i + 1}\n`}${t(a)} --> ${t(b)}\n${text}`)
  return `${vtt ? 'WEBVTT\n\n' : ''}${blocks.join('\n\n')}\n`
}
const SRT = cues([['00', '02', 'Speaker 1: Bonjour à tous.'], ['02', '03', 'Speaker 1: On commence.'], ['04', '05', 'Speaker 2: Oui & non.'], ['09', '10', 'Speaker 1: Au revoir.']])
const VTT = cues([['00', '02', 'Speaker 1: Bonjour à tous.'], ['02', '03', 'Speaker 1: On commence.'], ['04', '05', 'Speaker 2: Oui &amp; non.'], ['09', '10', 'Speaker 1: Au revoir.']], true)
const meeting = (): Transcript => ({ note: MEETING, srt: SRT, vtt: VTT, state: { version: 1, edits: {} } })
const keys = (t: Transcript): string[] => parseTranscript(t.note).map((p) => p.key)
const heads = (t: Transcript): (string | null)[] => parseTranscript(t.note).map((p) => p.speaker)

test('renaming a voice: paragraph heads and every cue of them, empty names kept', () => {
  const r = reviseTranscript(meeting(), { names: { 'Speaker 1': 'Élise', 'Speaker 2': '  ' } })
  assert.equal(r.renamed, 2)
  assert.equal(r.unmatched, 0)
  assert.equal(r.note, MEETING.replaceAll('**Speaker 1**', '**Élise**'))
  assert.equal(r.srt, SRT.replaceAll('Speaker 1:', 'Élise:'))
  assert.equal(r.vtt, VTT.replaceAll('Speaker 1:', 'Élise:'))
  assert.equal(cleanName(' A**b\nc '), 'A b c')
})

test('one turn changed by hand: only that turn, and a later rename of the voice leaves it', () => {
  const [first, , last] = keys(meeting())
  let r = reviseTranscript(meeting(), { speakers: { [first]: 'Speaker 2' } }) // a name equal to another voice's label
  assert.deepEqual(heads(r), ['Speaker 2', 'Speaker 2', 'Speaker 1'])
  assert.ok(r.srt!.includes('Speaker 2: Bonjour à tous.') && r.srt!.includes('Speaker 2: On commence.') && r.srt!.includes('Speaker 1: Au revoir.'))
  r = reviseTranscript(r, { names: { 'Speaker 2': 'Marie' } })
  assert.deepEqual(heads(r), ['Speaker 2', 'Marie', 'Speaker 1']) // the manual turn keeps its name
  r = reviseTranscript(r, { names: { 'Speaker 1': 'Marie' } }) // two voices, one name
  r = reviseTranscript(r, { names: { 'Speaker 1': 'Luc' } })
  assert.deepEqual(heads(r), ['Speaker 2', 'Marie', 'Luc'])
  assert.deepEqual(r.state.turns![last], { voice: 'Speaker 1' })
  r = reviseTranscript(r, { speakers: { [first]: 'Luc' } }) // the voice's own name: back to the model
  assert.deepEqual(r.state.turns![first], { voice: 'Speaker 1' })
  assert.equal(r.unmatched, 0)
})

test('removing a turn, then restoring it: note and subtitles back byte for byte', () => {
  for (const crlf of [false, true]) {
    const doc = meeting()
    if (crlf) Object.assign(doc, { note: doc.note.replaceAll('\n', '\r\n'), srt: doc.srt!.replaceAll('\n', '\r\n') })
    for (const index of [0, 1, 2]) {
      const gone = reviseTranscript(doc, { remove: [keys(doc)[index]] })
      assert.equal(parseTranscript(gone.note).length, 2)
      assert.ok(!gone.note.includes(parseTranscript(doc.note)[index].text))
      assert.equal(gone.state.deleted!.length, 1)
      assert.deepEqual(gone.srt!.match(/^\d+(?=\r?\n\d\d:)/gm), index === 0 ? ['1', '2'] : ['1', '2', '3']) // renumbered
      const back = reviseTranscript(gone, { restore: [gone.state.deleted![0].n] })
      assert.deepEqual([back.note, back.srt, back.vtt], [doc.note, doc.srt, doc.vtt])
      assert.deepEqual(back.state.deleted, [])
    }
  }
})

test('several removals, restored one by one, after a rename; edits follow their paragraph', () => {
  const doc = meeting()
  const [a, b, c] = parseTranscript(doc.note)
  let r = reviseTranscript(doc, { edits: { [c.key]: { text: 'Salut.', original: c.text, at: '' } } })
  r = reviseTranscript(r, { remove: [a.key] })
  r = reviseTranscript(r, { remove: [keys(r)[0]] })
  assert.deepEqual(parseTranscript(r.note).map((p) => p.text), ['Salut.'])
  assert.equal(r.state.edits[keys(r)[0]].original, 'Au revoir.')
  assert.deepEqual(r.state.deleted!.map((d) => d.n), [0, 1])
  r = reviseTranscript(r, { names: { 'Speaker 1': 'Élise' } })
  r = reviseTranscript(r, { restore: [1] })
  r = reviseTranscript(r, { restore: [0] })
  assert.equal(r.note, MEETING.replaceAll('**Speaker 1**', '**Élise**').replace(c.text, 'Salut.'))
  assert.equal(r.srt, SRT.replaceAll('Speaker 1:', 'Élise:'))
  assert.equal(r.state.edits[c.key].original, 'Au revoir.')
  assert.deepEqual(r.state.turns![b.key], { voice: 'Speaker 2' })
})

test('text, speaker and removal on one turn; subtitles still found after a correction', () => {
  const doc = meeting()
  const [a] = parseTranscript(doc.note)
  let r = reviseTranscript(doc, { edits: { [a.key]: { text: 'Bonjour.', original: a.text, at: '' } } })
  r = reviseTranscript(r, { speakers: { [a.key]: 'Zoé' }, remove: [a.key] })
  assert.equal(r.unmatched, 0)
  assert.ok(!r.srt!.includes('commence'))
  r = reviseTranscript(r, { restore: [0] })
  assert.ok(r.note.includes('**Zoé** `00:00` Bonjour.'))
  assert.ok(r.srt!.includes('Zoé: On commence.'))
  assert.deepEqual(r.state.turns![a.key], { voice: 'Speaker 1', name: 'Zoé' })
})

test('older review data, hand-edited subtitles, notes changed elsewhere and single speakers', () => {
  // Renamed before turns were stored: the note's names are the voices.
  const legacy = { ...meeting(), note: MEETING.replaceAll('Speaker 1', 'Ana'), srt: SRT.replaceAll('Speaker 1', 'Ana'), vtt: null }
  assert.equal(reviseTranscript(legacy, { names: { Ana: 'Bea' } }).renamed, 2)
  const other = { ...meeting(), srt: SRT.replace('On commence.', 'Changé.') }
  const r = reviseTranscript(other, { speakers: { [keys(other)[0]]: 'Zoé' } })
  assert.equal(r.unmatched, 1) // said, never guessed
  assert.equal(r.srt, other.srt)
  // Lines added above in another editor: the manual turn is still known by its time.
  const manual = reviseTranscript(meeting(), { speakers: { [keys(meeting())[2]]: 'Speaker 2' } })
  const moved = { ...manual, note: manual.note.replace('# R\n', '# R\n\n## Notes\n') }
  assert.deepEqual(heads(reviseTranscript(moved, { names: { 'Speaker 2': 'Marie' } })), ['Speaker 1', 'Marie', 'Speaker 2'])
  const solo = { note: NOTE, srt: null, vtt: null, state: { version: 1 as const, edits: {} } }
  const cut = reviseTranscript(solo, { remove: [keys(solo)[1]] })
  assert.ok(!cut.note.includes('peat') && !cut.note.includes('Passage to check'))
  assert.equal(cut.state.voices, undefined)
  assert.equal(reviseTranscript(cut, { restore: [1] }).note, NOTE)
})

test('speaker rows: moved extracts, typed names without extracts, removed and dismissed ones', () => {
  const ps = parseTranscript(MEETING)
  const base = resolveTurns(ps, { version: 1, edits: {} })
  const rows = (turns = base, removed: string[] = [], dismissed: number[] = []) =>
    speakerRows(ps, base, turns, {}, new Set(removed), new Set(dismissed)).map((r) => [r.name, r.count, r.samples.map((x) => x.start)])
  assert.deepEqual(rows(), [['Speaker 1', 2, [0, 9]], ['Speaker 2', 1, [4]]])
  assert.deepEqual(rows({ ...base, [ps[2].key]: withName(base[ps[2].key], 'Speaker 2', {}) }), [['Speaker 1', 1, [0]], ['Speaker 2', 2, [4, 9]]])
  assert.deepEqual(rows({ ...base, [ps[1].key]: withName(base[ps[1].key], 'Zoé', {}) }), [['Speaker 1', 2, [0, 9]], ['Speaker 2', 0, []], ['Zoé', 1, []]])
  assert.deepEqual(rows(base, [ps[1].key], [0]), [['Speaker 1', 2, [9]], ['Speaker 2', 0, []]])
})

test('find and replace: case, whole words, accents', () => {
  const texts = parseTranscript(NOTE).map((p) => ({ key: p.key, text: p.text }))
  assert.equal(previewReplace(texts, 'peat', 'tourbe').length, 1)
  assert.equal(previewReplace(texts, 'PEAT', 'x', { caseSensitive: true }).length, 0)
  assert.equal(previewReplace(texts, 'tous', 'x', { wholeWord: true })[0].after, 'Bonjour à x.')
  assert.equal(previewReplace(texts, 'tou', 'x', { wholeWord: true }).length, 0) // "tous", "tourbe": not whole words
  assert.equal(previewReplace(texts, 'a.b', 'x').length, 0) // the dot is literal
})
