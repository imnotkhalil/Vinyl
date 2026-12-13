import { buildPaletteFromPixels, type RgbColor } from '../../../shared/palette'
import { DEFAULT_PALETTE, type PaletteTheme } from '../../../shared/types'

export { buildPaletteFromPixels }

const MAX_PALETTE_CACHE = 60
const paletteCache = new Map<string, PaletteTheme>()
let sharedSampleCanvas: HTMLCanvasElement | null = null
let sharedSampleCtx: CanvasRenderingContext2D | null = null

function getSampleCtx(): CanvasRenderingContext2D | null {
  if (!sharedSampleCanvas) {
    sharedSampleCanvas = document.createElement('canvas')
    sharedSampleCanvas.width = 36
    sharedSampleCanvas.height = 36
    sharedSampleCtx = sharedSampleCanvas.getContext('2d', { willReadFrequently: true })
  }
  return sharedSampleCtx
}

function toSmallSampleUrl(url: string): string {
  if (url.includes('y.gtimg.cn/music/photo_new/T002R')) {
    return url.replace(/T002R\d+x\d+M000/, 'T002R300x300M000')
  }
  if (url.includes('music.126.net') && url.includes('?param=')) {
    return url.replace(/\?param=\d+y\d+/, '?param=300y300')
  }
  return url
}

export async function extractPaletteFromUrl(imageUrl?: string): Promise<PaletteTheme> {
  if (!imageUrl) return DEFAULT_PALETTE
  const cached = paletteCache.get(imageUrl)
  if (cached) return cached

  let resolvedUrl = toSmallSampleUrl(imageUrl)
  try {
    if (!imageUrl.startsWith('vinyl-local://') && !imageUrl.startsWith('data:') && window.vinylAPI) {
      resolvedUrl = await window.vinylAPI.cacheRemoteCover(resolvedUrl)
    }
  } catch {
    resolvedUrl = toSmallSampleUrl(imageUrl)
  }

  return new Promise((resolve) => {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    const cleanup = () => {
      img.onload = null
      img.onerror = null
      img.src = ''
    }
    img.onload = () => {
      try {
        const ctx = getSampleCtx()
        if (!ctx) {
          cleanup()
          resolve(DEFAULT_PALETTE)
          return
        }
        ctx.clearRect(0, 0, 36, 36)
        ctx.drawImage(img, 0, 0, 36, 36)
        const data = ctx.getImageData(0, 0, 36, 36).data
        const pixels: RgbColor[] = []
        for (let i = 0; i < data.length; i += 8) {
          if (data[i + 3] < 128) continue
          pixels.push({ r: data[i], g: data[i + 1], b: data[i + 2] })
        }
        const palette = buildPaletteFromPixels(pixels)
        if (paletteCache.size >= MAX_PALETTE_CACHE) {
          const oldestKey = paletteCache.keys().next().value
          if (oldestKey) paletteCache.delete(oldestKey)
        }
        paletteCache.set(imageUrl, palette)
        cleanup()
        resolve(palette)
      } catch {
        cleanup()
        resolve(DEFAULT_PALETTE)
      }
    }
    img.onerror = () => {
      cleanup()
      resolve(DEFAULT_PALETTE)
    }
    img.src = resolvedUrl
  })
}
