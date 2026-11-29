// Which engine runs a tool's files. Audio has two (author's decision,
// 2026-10-12): Cohere Transcribe by default (the language is chosen per file),
// and Parakeet as an optional, lighter engine (it detects the language itself;
// no language choice is shown). The tool works as soon as one is installed.
import type { Settings, ToolInfo } from './types'

export const COHERE = 'audio-cohere'
export const PARAKEET = 'audio-parakeet'

// Cohere Transcribe 03-2026 (engines/audio-cohere/engine.py, LANGUAGES).
export const COHERE_LANGUAGES: [string, string][] = [
  ['en', 'English'],
  ['fr', 'French'],
  ['es', 'Spanish'],
  ['de', 'German'],
  ['it', 'Italian'],
  ['pt', 'Portuguese'],
  ['nl', 'Dutch'],
  ['pl', 'Polish'],
  ['el', 'Greek'],
  ['ar', 'Arabic'],
  ['ja', 'Japanese'],
  ['ko', 'Korean'],
  ['vi', 'Vietnamese'],
  ['zh', 'Chinese']
]

// All the engines that can run a tool's files: the default one first.
export function toolEngines(tool: Pick<ToolInfo, 'component' | 'engines'>): string[] {
  return [tool.component, ...(tool.engines ?? []).filter((e) => e !== tool.component)]
}

// The engine the next file of this tool uses: the one chosen in Settings if
// installed, else the first installed (the default first); if none is
// installed, the default one (to install).
export function chosenEngine(tool: Pick<ToolInfo, 'id' | 'component' | 'engines'>, settings: Pick<Settings, 'audioEngine'>, installed: (id: string) => boolean): string {
  const all = toolEngines(tool)
  const wanted = tool.id === 'audio' ? settings.audioEngine : undefined
  if (wanted && all.includes(wanted) && installed(wanted)) return wanted
  return all.find((id) => installed(id)) ?? tool.component
}

// The language offered first: the computer's, if Cohere knows it; else English.
export function defaultLanguage(locale: string): string {
  const code = locale.toLowerCase().split(/[-_]/)[0]
  return COHERE_LANGUAGES.some(([c]) => c === code) ? code : 'en'
}

// The language sent to Cohere: a valid choice, or the default.
export function cohereLanguage(language: string | undefined, locale: string): string {
  return language && COHERE_LANGUAGES.some(([c]) => c === language) ? language : defaultLanguage(locale)
}
