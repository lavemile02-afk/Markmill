// How equations are written in the notes (engines/sdk/markmill_engine/formulas.py):
//   image        cut from the page: exact, and fast (no model reads it)
//   image+latex  the picture, then the LaTeX folded under it ("auto-generated, verify")
//   latex        the LaTeX, with the picture folded under it (the picture first if the LaTeX looks damaged)
// Automatic (setting unset or null):
//   - the equation reader of the high-quality extension installed (PP-FormulaNet+ M, E13):
//     LaTeX with the picture folded under it (author's choice, 2026-10-11);
//   - otherwise picture + LaTeX in High quality with an NVIDIA card (Docling's formula model,
//     slower and garbled 148 of 361 equation blocks of the 2026-10-07 batch); picture alone otherwise.
export type EquationMode = 'image' | 'image+latex' | 'latex'
export const EQUATION_MODES: EquationMode[] = ['image', 'image+latex', 'latex']

export function equationMode(s: { equations?: EquationMode | null; quality: 'fast' | 'high' }, nvidia: boolean, reader = false): EquationMode {
  if (s.equations && EQUATION_MODES.includes(s.equations)) return s.equations
  if (reader) return 'latex'
  return s.quality === 'high' && nvidia ? 'image+latex' : 'image'
}

// The component that holds the equation reader.
export const EQUATION_READER = 'pdf-paddleocr-vl'
