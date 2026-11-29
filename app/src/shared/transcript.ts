// A transcript note as the review mode sees it (docs/design/audio-editing.md,
// step 4). Pure functions, tested by scripts/test-transcript.ts.
//
// The note is written by the speech engines (engines/sdk/markmill_engine/speech.py): frontmatter, a
// title, then one line per paragraph ("`mm:ss` text", or the text alone when
// timestamps are off; "**Speaker 1** " first for meetings), separated by blank lines, and "> [!note] Passage to
// check" callouts under the paragraph they belong to. Only paragraph lines
// are editable; every other line is kept byte for byte.

export interface Paragraph {
  key: string // line index and timestamp: stable for one version of the note
  line: number // index in the note's lines
  clock: string | null // "12:34" or "1:02:03"
  speaker: string | null // "Speaker 1" (speakers extension), kept as is
  start: number | null // seconds
  text: string
  flags: string[] // the callouts that follow it ("Passage to check at …")
}

export interface Edit {
  text: string
  original: string
  at: string
}

// One speaker turn: the model's voice ("Speaker 1", or the name the note had
// when first touched) and, only if corrected by hand, this turn's own name.
export interface Turn {
  voice: string
  name?: string
}

// A turn removed from the note, with everything needed to put it back.
export interface Deleted {
  n: number // its place among the paragraphs of the untouched note
  lines: string[] // the paragraph line, its callouts and blank lines
  srt: string[] // its subtitle cues
  vtt: string[]
  turn?: Turn
  edit?: Edit
}

// The review data kept beside the note. voices, turns and deleted are absent in older files.
export interface EditsFile {
  version: 1
  note_sha256?: string
  edits: Record<string, Edit>
  voices?: Record<string, string> // voice -> its current name
  turns?: Record<string, Turn> // paragraph key -> turn
  deleted?: Deleted[]
}

const SPEAKER = /^\*\*([^*]+)\*\* (.*)$/
const STAMPED = /^`(\d{1,2}:\d{2}(?::\d{2})?)` (.*)$/

export function seconds(clock: string): number {
  return clock.split(':').reduce((s, part) => s * 60 + Number(part), 0)
}

// The lines of a note (LF or CRLF), and where the body starts (after the frontmatter).
function lines(note: string): { lines: string[]; body: number } {
  const ls = note.replace(/\r\n/g, '\n').split('\n')
  let body = 0
  if (ls[0] === '---') {
    const end = ls.indexOf('---', 1)
    if (end > 0) body = end + 1
  }
  return { lines: ls, body }
}

export function parseTranscript(note: string): Paragraph[] {
  const { lines: ls, body } = lines(note)
  const out: Paragraph[] = []
  let quote: string[] = []
  const flush = (): void => {
    if (quote.length && out.length) out[out.length - 1].flags.push(quote.map((q) => q.replace(/^>\s?/, '')).join('\n'))
    quote = []
  }
  for (let i = body; i < ls.length; i++) {
    const line = ls[i]
    if (line.startsWith('>')) {
      quote.push(line)
      continue
    }
    flush()
    if (!line.trim() || line.startsWith('#')) continue
    const sp = SPEAKER.exec(line)
    const rest = sp ? sp[2] : line
    const m = STAMPED.exec(rest)
    out.push({ key: `${i}@${m ? m[1] : ''}`, line: i, clock: m ? m[1] : null, speaker: sp ? sp[1] : null, start: m ? seconds(m[1]) : null, text: m ? m[2] : rest, flags: [] })
  }
  flush()
  return out
}

// The note with the edited paragraphs replaced; nothing else changes. A key
// that no longer points at the same paragraph (the note changed) is skipped
// and returned, never applied somewhere else.
export function applyEdits(note: string, edits: Record<string, Edit>): { note: string; skipped: string[] } {
  const crlf = note.includes('\r\n')
  const { lines: ls } = lines(note)
  const byKey = new Map(parseTranscript(note).map((p) => [p.key, p]))
  const skipped: string[] = []
  for (const [key, e] of Object.entries(edits)) {
    const p = byKey.get(key)
    if (!p || p.text !== e.original) {
      skipped.push(key)
      continue
    }
    const text = e.text.replace(/\s*\n\s*/g, ' ').trim() // one line per paragraph, as written by the engine
    ls[p.line] = (p.speaker ? `**${p.speaker}** ` : '') + (p.clock ? `\`${p.clock}\` ` : '') + text
  }
  return { note: ls.join(crlf ? '\r\n' : '\n'), skipped }
}

export interface Match {
  key: string
  before: string
  after: string
  count: number
}

function escape(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

// Find and replace over the current texts (edited or not): what would change, paragraph by paragraph.
export function previewReplace(texts: { key: string; text: string }[], find: string, replace: string, opts: { caseSensitive?: boolean; wholeWord?: boolean } = {}): Match[] {
  if (!find) return []
  const re = new RegExp(opts.wholeWord ? `(?<![\\p{L}\\p{N}])${escape(find)}(?![\\p{L}\\p{N}])` : escape(find), `g${opts.caseSensitive ? '' : 'i'}u`)
  const out: Match[] = []
  for (const { key, text } of texts) {
    const count = (text.match(re) ?? []).length
    if (count) out.push({ key, before: text, after: text.replace(re, () => replace), count })
  }
  return out
}

// Naming the speakers (meetings): short samples of each voice to listen to,
// then "Speaker 1" replaced by the name the user wrote (optional: a name left
// empty keeps the generic label).
export interface Sample {
  key: string // the paragraph it comes from
  start: number
  end: number
  text: string
}

export interface SpeakerSamples {
  speaker: string
  paragraphs: number
  samples: Sample[]
}

const SAMPLE_MIN_S = 2
const SAMPLE_MAX_S = 12

// For each speaker (in order of first appearance), up to `count` passages of
// 2 to 12 s, the longest first, far apart in time when possible (a voice is
// easier to recognize in two different moments).
// A paragraph with no speaker gives no sample but still ends the one before it.
export function speakerSamples(paragraphs: Paragraph[], count = 2): SpeakerSamples[] {
  const timed = paragraphs.filter((p) => p.start !== null)
  const spans = timed.flatMap((p, i) => {
    const next = timed[i + 1]?.start ?? p.start! + SAMPLE_MAX_S
    return p.speaker ? [{ key: p.key, speaker: p.speaker, start: p.start!, end: Math.min(next, p.start! + SAMPLE_MAX_S), text: p.text }] : []
  })
  const out: SpeakerSamples[] = []
  for (const s of spans) if (!out.some((o) => o.speaker === s.speaker)) out.push({ speaker: s.speaker, paragraphs: 0, samples: [] })
  for (const o of out) {
    const mine = spans.filter((s) => s.speaker === o.speaker)
    o.paragraphs = mine.length
    const usable = mine.filter((s) => s.end - s.start >= SAMPLE_MIN_S).sort((a, b) => b.end - b.start - (a.end - a.start))
    const pool = usable.length ? usable : [...mine].sort((a, b) => b.end - b.start - (a.end - a.start))
    for (const s of pool) {
      if (o.samples.length >= count) break
      const farFromOthers = o.samples.every((x) => Math.abs(x.start - s.start) >= 60)
      if (farFromOthers || pool.length <= count) o.samples.push({ key: s.key, start: s.start, end: s.end, text: s.text })
    }
    for (const s of pool) if (o.samples.length < count && !o.samples.some((x) => x.key === s.key)) o.samples.push({ key: s.key, start: s.start, end: s.end, text: s.text })
    o.samples.sort((a, b) => a.start - b.start)
  }
  return out
}

// A speaker name as it can appear in "**name**": one line, no asterisks, 60 characters at most.
export function cleanName(name: string): string {
  return name.replace(/[*\r\n]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60)
}

// --- Speaker turns: rename a voice, correct one turn, remove and restore turns ---

export const shownName = (t: Turn, voices: Record<string, string>): string => t.name ?? voices[t.voice] ?? t.voice

// The stored turn of each speaker paragraph, checked against the name the note
// shows (the note may have changed elsewhere); else read from the note.
export function resolveTurns(paragraphs: Paragraph[], state: EditsFile): Record<string, Turn> {
  const voices = state.voices ?? {}
  const stored = state.turns ?? {}
  const out: Record<string, Turn> = {}
  for (const p of paragraphs) {
    if (!p.speaker) continue
    const fits = (t: Turn | undefined): boolean => !!t && shownName(t, voices) === p.speaker
    let turn = fits(stored[p.key]) ? stored[p.key] : undefined
    if (!turn && p.clock) {
      // Lines added or removed elsewhere move the keys: the timestamp still finds the turn.
      const same = Object.entries(stored).filter(([k, t]) => k.endsWith(`@${p.clock}`) && fits(t))
      if (same.length === 1) turn = same[0][1]
    }
    if (!turn) {
      const voice = Object.keys(voices).find((v) => voices[v] === p.speaker)
      // A voice's old label written back by hand is a manual name: no rename may change it.
      turn = voice ? { voice } : voices[p.speaker] ? { voice: p.speaker, name: p.speaker } : { voice: p.speaker }
    }
    out[p.key] = turn
  }
  return out
}

// A turn given a name by hand; the voice's own name goes back to the model's attribution.
export function withName(turn: Turn, name: string, voices: Record<string, string>): Turn {
  const clean = cleanName(name)
  if (!clean) return turn
  return clean === (voices[turn.voice] ?? turn.voice) ? { voice: turn.voice } : { voice: turn.voice, name: clean }
}

export interface SpeakerRow {
  voice: string | null // null: a name typed for a turn, no voice of the model
  name: string
  count: number
  samples: Sample[]
}

// The top "Speakers" section: one row per voice of the model, then the names
// typed by hand. `turns` are the turns as they will be saved; `base` also keeps
// a voice listed once all its turns moved away.
export function speakerRows(paragraphs: Paragraph[], base: Record<string, Turn>, turns: Record<string, Turn>, voices: Record<string, string>, removed: Set<string>, dismissed: Set<number>): SpeakerRow[] {
  const rows: SpeakerRow[] = []
  const add = (voice: string | null, name: string): void => void rows.push({ voice, name, count: 0, samples: [] })
  for (const p of paragraphs) {
    const t = base[p.key]
    if (t && !rows.some((r) => r.voice === t.voice)) add(t.voice, voices[t.voice] ?? t.voice)
  }
  const id = (r: SpeakerRow): string => r.voice ?? `name:${r.name}`
  const rowOf = new Map<string, string>()
  for (const p of paragraphs) {
    const t = turns[p.key]
    if (!t || removed.has(p.key)) continue
    let row = t.name === undefined ? rows.find((r) => r.voice === t.voice) : rows.find((r) => r.name === t.name)
    if (!row) {
      add(null, shownName(t, voices))
      row = rows[rows.length - 1]
    }
    row.count++
    if (row.voice !== null && !(p.start !== null && dismissed.has(p.start))) rowOf.set(p.key, id(row))
  }
  const samples = speakerSamples(paragraphs.map((p) => ({ ...p, speaker: rowOf.get(p.key) ?? null })))
  for (const r of rows) r.samples = samples.find((s) => s.speaker === id(r))?.samples ?? []
  return rows
}

// Subtitle files as blocks (cues and headers), written back as they were.
interface Subtitles {
  blocks: string[]
  tail: string
  crlf: boolean
  vtt: boolean
}

function parseSubtitles(text: string, vtt: boolean): Subtitles {
  const lf = text.replace(/\r\n/g, '\n')
  const body = lf.replace(/\n+$/, '')
  return { blocks: body ? body.split('\n\n') : [], tail: lf.slice(body.length), crlf: text.includes('\r\n'), vtt }
}

function writeSubtitles(s: Subtitles): string {
  let n = 0
  // SRT cues are numbered: renumber after a removal or a restore.
  const blocks = s.vtt ? s.blocks : s.blocks.map((b) => b.replace(/^\d+(?=\n.*-->)/, () => String(++n)))
  const out = blocks.join('\n\n') + s.tail
  return s.crlf ? out.replace(/\n/g, '\r\n') : out
}

const escapeVtt = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const squash = (s: string): string => s.replace(/\s+/g, ' ').trim()
const cueTime = (block: string): string | null => /^(\d{2,}:\d{2}:\d{2})[,.](\d{3}) -->/m.exec(block)?.slice(1).join('.') ?? null

// The cue's text after "name: ", or null if it is not a cue of that speaker.
function cueText(block: string, prefix: string): string | null {
  const ls = block.split('\n')
  const at = ls.findIndex((l) => l.includes('-->'))
  const text = at < 0 ? '' : ls.slice(at + 1).join('\n')
  return at >= 0 && text.startsWith(prefix) ? text.slice(prefix.length) : null
}

const prefixOf = (speaker: string | null, vtt: boolean): string => (speaker ? `${vtt ? escapeVtt(speaker) : speaker}: ` : '')

function renameCue(block: string, from: string | null, to: string, vtt: boolean): string {
  const old = prefixOf(from, vtt)
  const ls = block.split('\n')
  const at = ls.findIndex((l) => l.includes('-->')) + 1
  if (at && ls[at]?.startsWith(old)) ls[at] = prefixOf(to, vtt) + ls[at].slice(old.length)
  return ls.join('\n')
}

// The cues of each paragraph: a paragraph is its cues' texts joined, in order
// (speech.py), starting at its timestamp. `original`: the model's text, which
// the subtitles still hold after a correction of the note.
function matchCues(s: Subtitles, paragraphs: Paragraph[], original: (p: Paragraph) => string): Map<string, string[]> {
  const out = new Map<string, string[]>()
  let from = 0
  for (const p of paragraphs) {
    const prefix = prefixOf(p.speaker, s.vtt)
    const want = squash(s.vtt ? escapeVtt(original(p)) : original(p))
    for (let i = from; i < s.blocks.length; i++) {
      const time = cueTime(s.blocks[i])
      if (!time || (p.start !== null && Math.floor(seconds(time)) !== p.start)) continue
      let got = ''
      let j = i
      for (; j < s.blocks.length && got !== want; j++) {
        const text = cueText(s.blocks[j], prefix)
        const next = text === null ? null : squash(`${got} ${text}`)
        if (next === null || !want.startsWith(next)) break
        got = next
      }
      if (got !== want) continue
      out.set(p.key, s.blocks.slice(i, j))
      from = j
      break
    }
  }
  return out
}

// Paragraph keys are "<line>@<time>": those at or below `from` move by `by` lines.
function shiftKeys<T>(record: Record<string, T>, from: number, by: number): Record<string, T> {
  return Object.fromEntries(
    Object.entries(record).map(([key, value]) => {
      const at = key.indexOf('@')
      const line = Number(key.slice(0, at))
      return [line >= from ? `${line + by}${key.slice(at)}` : key, value]
    })
  )
}

export interface Transcript {
  note: string
  srt: string | null
  vtt: string | null
  state: EditsFile
}

export interface TurnChanges {
  speakers?: Record<string, string> // paragraph key -> name for that turn only
  remove?: string[] // paragraph keys
  restore?: number[] // Deleted.n
}

export interface Revision extends TurnChanges {
  edits?: Record<string, Edit>
  names?: Record<string, string> // voice -> new name (empty: kept)
}

// Every change of the review mode, applied to the note, its subtitles and the
// review data together. `unmatched`: changed turns whose subtitles were not found.
export function reviseTranscript(doc: Transcript, ops: Revision): Transcript & { skipped: string[]; renamed: number; unmatched: number } {
  const crlf = doc.note.includes('\r\n')
  const before = parseTranscript(doc.note)
  const state: EditsFile = structuredClone(doc.state)
  const turns = resolveTurns(before, state)
  const voices: Record<string, string> = { ...state.voices }
  for (const t of Object.values(turns)) voices[t.voice] ??= t.voice

  const original = (p: Paragraph): string => (state.edits[p.key]?.text === p.text ? state.edits[p.key].original : p.text)
  const subs = [doc.srt, doc.vtt].map((text, i) => (text === null ? null : parseSubtitles(text, i === 1)))
  const cues = subs.map((s) => (s ? matchCues(s, before, original) : null))
  const touched = new Set<string>()
  const missed = new Set<string>()
  const cuesOf = (key: string, i: number): string[] => {
    const found = cues[i]?.get(key)
    if (cues[i] && !found) missed.add(key)
    return found ?? []
  }

  // Text corrections. The model's first text stays the original of an edit; going back to it removes the edit.
  const { note: edited, skipped } = applyEdits(doc.note, ops.edits ?? {})
  for (const [key, e] of Object.entries(ops.edits ?? {})) {
    if (skipped.includes(key)) continue
    const p = before.find((x) => x.key === key)!
    const first = original(p) === p.text ? e.original : original(p)
    if (e.text === first) delete state.edits[key]
    else state.edits[key] = { text: e.text, original: first, at: e.at }
  }

  for (const [voice, name] of Object.entries(ops.names ?? {})) if (voice in voices && cleanName(name)) voices[voice] = cleanName(name)
  for (const [key, name] of Object.entries(ops.speakers ?? {})) {
    if (turns[key]) turns[key] = withName(turns[key], name, voices)
    else skipped.push(key)
  }

  let ls = lines(edited).lines
  let renamed = 0
  for (const p of before) {
    if (!p.speaker) continue
    const name = shownName(turns[p.key], voices)
    if (name === p.speaker) continue
    ls[p.line] = ls[p.line].replace(`**${p.speaker}**`, () => `**${name}**`)
    renamed++
    subs.forEach((s, i) => {
      if (!s) return
      for (const cue of cuesOf(p.key, i)) {
        const next = renameCue(cue, p.speaker, name, s.vtt)
        s.blocks[s.blocks.indexOf(cue)] = next
        const mine = cues[i]!.get(p.key)!
        cues[i]!.set(p.key, mine.map((c) => (c === cue ? next : c)))
      }
    })
    touched.add(p.key)
  }

  let kept = turns
  let edits = state.edits
  let deleted = [...(state.deleted ?? [])]
  // The n-th paragraph of the untouched note, counting those already removed.
  const ordinal = (index: number): number => {
    let n = -1
    for (let seen = -1; seen < index; ) {
      n++
      if (!deleted.some((d) => d.n === n)) seen++
    }
    return n
  }

  // Removals from the bottom up, so that the keys above stay valid.
  const removals = (ops.remove ?? []).map((key) => ({ key, index: before.findIndex((p) => p.key === key) }))
  for (const { key } of removals.filter((r) => r.index < 0)) skipped.push(key)
  for (const { key, index } of removals.filter((r) => r.index >= 0).sort((a, b) => b.index - a.index)) {
    const line = before[index].line
    let end = line + 1
    while (end < ls.length && (!ls[end].trim() || ls[end].startsWith('>'))) end++
    const entry: Deleted = { n: ordinal(index), lines: ls.slice(line, end), srt: [], vtt: [], turn: kept[key], edit: edits[key] }
    subs.forEach((s, i) => {
      if (!s) return
      const mine = cuesOf(key, i)
      entry[i ? 'vtt' : 'srt'] = mine
      s.blocks = s.blocks.filter((b) => !mine.includes(b))
    })
    ls.splice(line, end - line)
    delete kept[key]
    delete edits[key]
    kept = shiftKeys(kept, end, line - end)
    edits = shiftKeys(edits, end, line - end)
    deleted.push(entry)
  }

  for (const n of [...(ops.restore ?? [])].sort((a, b) => a - b)) {
    const entry = deleted.find((d) => d.n === n)
    if (!entry) continue
    const now = parseTranscript(ls.join('\n'))
    const index = n - deleted.filter((d) => d.n < n).length
    let at = ls.length
    if (index < now.length) at = now[index].line
    else if (now.length) {
      at = now[now.length - 1].line + 1
      while (at < ls.length && (!ls[at].trim() || ls[at].startsWith('>'))) at++
    }
    // The voice may have been renamed since the removal.
    const head = SPEAKER.exec(entry.lines[0])
    const name = entry.turn ? shownName(entry.turn, voices) : null
    const block = head && name ? [`**${name}** ${head[2]}`, ...entry.lines.slice(1)] : entry.lines
    kept = shiftKeys(kept, at, block.length)
    edits = shiftKeys(edits, at, block.length)
    ls = [...ls.slice(0, at), ...block, ...ls.slice(at)]
    const key = `${at}@${STAMPED.exec(head ? head[2] : entry.lines[0])?.[1] ?? ''}`
    if (entry.turn) kept[key] = entry.turn
    if (entry.edit) edits[key] = entry.edit
    subs.forEach((s, i) => {
      if (!s) return
      for (let cue of entry[i ? 'vtt' : 'srt']) {
        if (head && name) cue = renameCue(cue, head[1], name, s.vtt)
        const time = cueTime(cue)!
        const next = s.blocks.findIndex((b) => (cueTime(b) ?? '') > time)
        s.blocks.splice(next < 0 ? s.blocks.length : next, 0, cue)
      }
    })
    deleted = deleted.filter((d) => d !== entry)
  }

  const speakers = Object.keys(voices).length > 0
  return {
    note: ls.join(crlf ? '\r\n' : '\n'),
    srt: subs[0] ? writeSubtitles(subs[0]) : null,
    vtt: subs[1] ? writeSubtitles(subs[1]) : null,
    state: { ...state, edits, ...(speakers && { voices, turns: kept }), ...((deleted.length || state.deleted) && { deleted }) },
    skipped,
    renamed,
    unmatched: missed.size
  }
}

// What the main process sends to the review page, and answers to a save.
export interface ReviewData {
  note: string
  name: string
  sha: string
  paragraphs: Paragraph[]
  edits: EditsFile['edits']
  turns: Record<string, Turn> // paragraph key -> turn (speaker transcripts)
  voices: Record<string, string>
  deleted: { n: number; speaker: string | null; clock: string | null; text: string }[]
  media: string | null // URL for the player, or null if this format cannot be played
}

export interface SaveResult {
  path: string
  sha: string
  conflict: boolean // the note had changed: the edits went to a new note
  skipped: number
  unmatched: number // changed turns whose subtitles were not found
}
