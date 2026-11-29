// Page range typed in the PDF panel ("Only pages … to …"). Pure: tested by
// scripts/test-page-range.ts.
import type { PageRange } from './types'

// "Only pages … to …": for the files added next (cleared once they are added).
export interface RangeDraft {
  first: string
  last: string
}

// The range typed, or null for all pages; an error message if it cannot be read.
export function parseRange(r: RangeDraft): { pages: PageRange | null; error?: string } {
  const a = r.first.trim()
  const b = r.last.trim()
  if (!a && !b) return { pages: null }
  const first = a ? Number(a) : 1
  const last = b ? Number(b) : 100_000
  if (!Number.isInteger(first) || !Number.isInteger(last) || first < 1 || last < first || last > 100_000) return { pages: null, error: 'Pages: give whole page numbers, the first not after the last (for example 120 to 250).' }
  return { pages: { first, last } }
}
