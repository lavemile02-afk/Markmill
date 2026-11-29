// Unit test of the readable report lines. Run: node --test scripts/test-report-view.ts (from app/)
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { reportLines } from '../src/shared/reportView.ts'

test('a PDF report becomes short readable lines', () => {
  const lines = reportLines({ pages_in: 27, pages_out: 27, page_kinds: { 'ocr-layer': 27 }, tables: 13, pictures: 9, formulas: 2, hq_pages: 7, hq_engine: 'PaddleOCR-VL 1.6', ocr_layer_kept: 20, ocr_layer_replaced: 7, text_fixes: { joined: 6, unreadable: 3 }, seconds: 438.6 })
  assert.deepEqual(lines, [
    'Pages: 27 in, 27 out (27 with an old OCR layer)',
    'Found: 13 tables, 9 pictures, 2 equations',
    'High-quality OCR: 7 page(s) (PaddleOCR-VL 1.6)',
    'Old OCR layers: 20 kept, 7 replaced by a new OCR',
    'Text clean-up: 6 words split at a line end joined',
    'Unreadable characters: 3 (shown as �)',
    'Engine time: 439 s'
  ])
})

test('an audio report and an empty one', () => {
  assert.deepEqual(reportLines({ duration_s: 1800, segments: 40, speed: 49.5, seconds: 36 }), ['Audio: 30 min, 40 segments, 49.5 times real time', 'Engine time: 36 s'])
  assert.deepEqual(reportLines(undefined), [])
})

test('equations are listed, and counted once', () => {
  const lines = reportLines({ formulas: 12, equations_detected: 12, equation_images: 12, equation_mode: 'image+latex' })
  assert.ok(lines.includes('Equations: 12 as pictures with their LaTeX (12 pictures)'), lines.join('\n'))
  assert.ok(!lines.some((l) => l.startsWith('Found:')), 'equations not counted twice')
})

test('the equation reader is named', () => {
  const lines = reportLines({ equations_detected: 40, equation_images: 40, equation_mode: 'latex', equation_reader: 'PP-FormulaNet+ M', equations_read: 40 })
  assert.ok(lines.includes('Equations: 40 as LaTeX with their pictures, read by PP-FormulaNet+ M (40 read)'), lines.join('\n'))
})

test('the picture link format is named when the note has pictures', () => {
  assert.ok(reportLines({ pictures: 3, image_links: 'obsidian' }).includes('Picture links: Obsidian (![[name]])'))
  assert.ok(!reportLines({ pictures: 0, image_links: 'obsidian' }).some((l) => l.startsWith('Picture links')))
})

test('the repeated lines removed are counted and quoted', () => {
  const lines = reportLines({ repeated_lines: { removed: 7, lines: ['Downloaded from https://example.org by X on [12/10/2026].'] } })
  assert.ok(lines.includes('Repeated lines removed: 7 (“Downloaded from https://example.org by X on [12/10/2026].”)'))
  assert.ok(!reportLines({ repeated_lines: { removed: 0, lines: [] } }).some((l) => l.startsWith('Repeated')))
})

test('an EPUB report', () => {
  const lines = reportLines({ format: 'epub', chapters_in: 12, pictures: 4, words: 50000, image_links: 'markdown' })
  assert.equal(lines[0], 'EPUB book: 12 chapter file(s) in reading order')
  assert.ok(lines.includes('Found: 4 pictures'))
})
