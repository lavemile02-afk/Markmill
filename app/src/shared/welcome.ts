import type { Job, Settings } from './types'

// The welcome card shows at the first launch only, until dismissed. Users of
// an earlier version (an output folder or files already) never see it.
export function showWelcome(settings: Settings, jobs: Job[]): boolean {
  return settings.welcomed !== true && !Object.values(settings.outputDirs ?? {}).some(Boolean) && jobs.length === 0
}
