// Memory limits of the resource profiles (the engine side is
// engines/sdk/markmill_engine/resources.py). Each profile has a memory (RAM)
// and graphics memory (VRAM) budget suggested from the computer's own
// memory; the user may correct the computer's figures (Settings) or set any
// budget by hand with a slider.
import type { ResourceProfile, Settings, ToolId } from './types'

export const PROFILES: ResourceProfile[] = ['full', 'balanced', 'background']

export interface Machine {
  ramGb: number
  // null: no NVIDIA card (or its memory could not be read).
  vramGb: number | null
}

export interface Limits {
  memoryGb: number
  vramGb: number | null
}

// Share of the computer's RAM each profile may take. On 16 GB they give the
// fixed budgets of 0.1.0 (7, 5 and 3.5 GB).
const RAM_SHARE: Record<ResourceProfile, number> = { full: 0.45, balanced: 0.32, background: 0.22 }
// Graphics memory always left for the display (the card also drives the screens).
const VRAM_RESERVE: Record<ResourceProfile, number> = { full: 1.5, balanced: 2, background: 2.5 }
// Background also stays under this share of the card (3 GB on 8 GB).
const BACKGROUND_VRAM_SHARE = 0.375
// Smallest budgets a slider allows: under them no engine can load its models.
export const MIN_MEMORY_GB = 2
export const MIN_VRAM_GB = 1

const half = (gb: number): number => Math.round(gb * 2) / 2

export function suggestedLimits(profile: ResourceProfile, m: Machine): Limits {
  const memoryGb = Math.max(MIN_MEMORY_GB, half(m.ramGb * RAM_SHARE[profile]))
  if (m.vramGb === null || m.vramGb <= 0) return { memoryGb, vramGb: null }
  let vram = m.vramGb - VRAM_RESERVE[profile]
  if (profile === 'background') vram = Math.min(vram, Math.max(3, m.vramGb * BACKGROUND_VRAM_SHARE))
  return { memoryGb, vramGb: Math.max(MIN_VRAM_GB, half(vram)) }
}

// The computer's figures: what the user wrote in Settings, else what was detected.
export function machineOf(s: Pick<Settings, 'machine'>, detected: Machine): Machine {
  const ram = s.machine?.ramGb
  const vram = s.machine?.vramGb
  return { ramGb: ram && ram > 0 ? ram : detected.ramGb, vramGb: vram && vram > 0 ? vram : detected.vramGb }
}

// The budgets a job gets: the user's slider values, else the suggested ones,
// never above the computer's own memory.
export function limitsFor(profile: ResourceProfile, s: Pick<Settings, 'limits'>, m: Machine): Limits {
  const base = suggestedLimits(profile, m)
  const own = s.limits?.[profile]
  const memoryGb = own?.memoryGb ? Math.min(Math.max(MIN_MEMORY_GB, own.memoryGb), m.ramGb) : base.memoryGb
  const vramGb = m.vramGb === null ? null : own?.vramGb ? Math.min(Math.max(MIN_VRAM_GB, own.vramGb), m.vramGb) : base.vramGb
  return { memoryGb, vramGb }
}

// What the engine receives in job["resources"] and in "policy" messages.
export function resourcesMessage(profile: ResourceProfile, l: Limits): Record<string, unknown> {
  return { profile, memory_gb: l.memoryGb, ...(l.vramGb !== null ? { vram_gb: l.vramGb } : {}) }
}

export function profileFor(tool: ToolId, s: Pick<Settings, 'profiles' | 'defaultProfile'>): ResourceProfile {
  return s.profiles?.[tool] ?? s.defaultProfile ?? 'balanced'
}

// job["resources"]: the profile and its memory budgets. The settings the
// queue reads carry the computer's resolved figures in `machine` (index.ts);
// without them the engine works its budgets out itself.
export function resourcesFor(tool: ToolId, s: Pick<Settings, 'profiles' | 'defaultProfile' | 'machine' | 'limits'>): Record<string, unknown> {
  const profile = profileFor(tool, s)
  if (!s.machine?.ramGb) return { profile }
  return resourcesMessage(profile, limitsFor(profile, s, { ramGb: s.machine.ramGb, vramGb: s.machine.vramGb ?? null }))
}
