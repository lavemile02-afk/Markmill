import type { MarkmillApi } from '../shared/types'

declare global {
  interface Window {
    markmill: MarkmillApi
  }
}
