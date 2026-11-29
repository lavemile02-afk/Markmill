// Interface size: a zoom factor from 0.8 to 2.0 in steps of 0.1.
export const UI_SCALE_MIN = 0.8
export const UI_SCALE_MAX = 2
export const UI_SCALE_STEP = 0.1

// Rounded to one decimal (no 1.2000000000000002) and kept in bounds.
export function clampUiScale(v: number): number {
  return Math.min(UI_SCALE_MAX, Math.max(UI_SCALE_MIN, Math.round(v * 10) / 10))
}

// A value the renderer may send: in bounds and on a step (tiny float error allowed).
export function isUiScale(v: unknown): v is number {
  return typeof v === 'number' && v >= UI_SCALE_MIN - 1e-9 && v <= UI_SCALE_MAX + 1e-9 && Math.abs(v * 10 - Math.round(v * 10)) < 1e-6
}
