import type { CeApi } from './index'

declare global {
  interface Window {
    ce: CeApi
  }
}

export {}
