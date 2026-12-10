// Rough time estimates shown when a file is added. The file
// is read quickly with the engine's own environment, without loading any
// model: page kinds for a PDF (classify.py), duration for audio and video.
import { execFile } from 'node:child_process'
import { join } from 'node:path'
import type { Estimate, ToolId } from '../shared/types'
import { enginesDir, envPython } from './paths'

// Seconds per page, "fast" quality. GPU: reference machine (RTX 2060 SUPER,
// benchmark); CPU: clean-machine VM (4 cores, about 80 s per page).
const PDF_SPEED = {
  // GPU, fitted on the 129 PDFs of the 2026-10-07 batch (high quality,
  // equations included): 0.6 s per native page, 0.8 s per old-OCR-layer
  // page, 0.7 s per equation; rounded up (median estimate 1.4 times the real
  // time for a typical paper, which the timer prefers to an underestimate).
  // Long picture-heavy books are slower (1.7 s per page for a 7,099-page one).
  gpu: { native: 0.8, 'ocr-layer': 1, scanned: 3, blank: 0.5 },
  // CPU (reference i5-12400F, GPU hidden): 2.3 s per page without
  // equations; each equation adds about 30 s, so about 35 s per page with
  // them on a typical paper; doubled for slower processors.
  cpu: { native: 5, 'ocr-layer': 10, scanned: 12, blank: 1 }
} as const
// Seconds per scanned page for each high-quality OCR engine. PaddleOCR-VL:
// 6-page 1996 scan, about 70 s with loading. Unlimited-OCR: 25 s on one
// test page (benchmark, provisional until the comparison runs).
// PaddleOCR-VL: 55 s per page in the 2026-10-07 batch, plus about 25 s to
// load it once per file.
const HQ_SCANNED_S: Record<string, number> = { 'pdf-paddleocr-vl': 55, 'pdf-unlimited-ocr': 30 }
const HQ_LOAD_S = 25
// Old OCR layers that fail the check go to the high-quality engine too: 24 of
// 469 pages (5 %) in that batch, which the page kinds cannot tell in advance.
const HQ_LAYER_REJECTED = 0.05
const HQ_EQUATIONS = 1.1 // bfloat16 formulas instead of float16 (the fit above already includes equations)
// Starting the engine, reading the pages, writing the note: about 10 s per
// file on the GPU in that batch.
const PER_FILE_S = { gpu: 10, cpu: 20 }
// Audio seconds transcribed per second: Parakeet on the GPU (49x on the
// 30-minute reportage), on the CPU 8x on the reference i5-12400F; both
// rounded down for slower computers.
const AUDIO_SPEED = { gpu: 30, cpu: 6 }
// Cohere Transcribe 03-2026 (the previous model; Cohere Transcribe 2 not measured yet), measured on 2026-10-12 (62-min course): RTX 3090 about 100 times real time; 12-core CPU, float32, about 4.5.
const COHERE_SPEED = { nvidia: 60, cpu: 3 }

function run(file: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(file, args, { timeout: 120_000, windowsHide: true, maxBuffer: 256 * 1024 * 1024, encoding: 'utf8' }, (err, stdout) => (err ? reject(err) : resolve(stdout)))
  })
}

const CPU_EQUATIONS_PER_PAGE = 60 // added per page on the CPU when equations are on

export async function estimate(tool: ToolId, input: string, hw: { nvidia: boolean; gpu: boolean; hq: boolean; hqEngines?: string[]; equations?: boolean; engine?: string }, range?: { first: number; last: number }): Promise<Estimate | undefined> {
  try {
    // An EPUB has no pages to read nor OCR: Docling's EPUB backend takes seconds.
    if (tool === 'pdf' && /\.epub$/i.test(input)) return { fast: hw.nvidia ? PER_FILE_S.gpu : PER_FILE_S.cpu, detail: 'EPUB book' }
    if (tool === 'pdf') {
      const out = JSON.parse(await run(envPython('pdf-docling'), [join(enginesDir(), 'pdf-docling', 'classify.py'), input]))
      if (out.error) return { fast: 0, detail: out.error, unreadable: true }
      const counts: Record<string, number> = {}
      const inRange = (out.pages as { kind: string }[]).filter((_, i) => !range || (i + 1 >= range.first && i + 1 <= range.last))
      for (const p of inRange) counts[p.kind] = (counts[p.kind] ?? 0) + 1
      const speed = hw.nvidia ? PDF_SPEED.gpu : PDF_SPEED.cpu
      const eqExtra = !hw.nvidia && hw.equations ? (counts.native ?? 0) * CPU_EQUATIONS_PER_PAGE : 0
      const fast = (hw.nvidia ? PER_FILE_S.gpu : PER_FILE_S.cpu) + eqExtra + Object.entries(counts).reduce((s, [k, n]) => s + n * (speed[k as keyof typeof speed] ?? speed.native), 0)
      const scanned = counts.scanned ?? 0
      const layers = counts['ocr-layer'] ?? 0
      const engines = hw.nvidia ? (hw.hqEngines ?? []) : []
      // Extra time of the high-quality engine: scanned pages, the share of old layers it will re-read, its loading.
      const hqExtra = (id: string): number => {
        const page = HQ_SCANNED_S[id] ?? 60
        return scanned || layers ? scanned * (page - speed.scanned) + layers * HQ_LAYER_REJECTED * page + HQ_LOAD_S : 0
      }
      const highBy = Object.fromEntries(engines.map((id) => [id, fast * HQ_EQUATIONS + hqExtra(id)]))
      const hqScanned = engines.length ? hqExtra(engines[0]) : 0
      const pages = inRange.length
      const detail = `${pages} page${pages > 1 ? 's' : ''}${scanned ? `, ${scanned} scanned` : ''}${counts['ocr-layer'] ? `, ${counts['ocr-layer']} with an old OCR layer` : ''}`
      return { fast, high: fast * HQ_EQUATIONS + hqScanned, highBy, detail }
    }
    const seconds = Number(await run(envPython(hw.engine ?? 'audio-cohere'), ['-c', 'import av, sys; c = av.open(sys.argv[1]); print((c.duration or 0) / 1e6)', input]))
    if (!seconds) return undefined
    const m = Math.round(seconds / 60)
    const speed = hw.engine === 'audio-parakeet' ? (hw.gpu ? AUDIO_SPEED.gpu : AUDIO_SPEED.cpu) : hw.nvidia ? COHERE_SPEED.nvidia : COHERE_SPEED.cpu
    return { fast: seconds / speed, detail: m >= 1 ? `${m} min of audio` : `${Math.round(seconds)} s of audio` }
  } catch {
    return undefined // no estimate is better than a wrong one; the job itself reports errors
  }
}
