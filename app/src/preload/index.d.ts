import type { VinylAPI } from './index'

declare global {
  interface Window {
    vinylAPI: VinylAPI
  }
}
