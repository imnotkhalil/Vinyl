import type { Album } from '../../../shared/types'

export interface AlbumChroma {
  hue: number // 0..359
  sat: number // 0..100
  light: number // 0..100
  isMono: boolean
  hex: string
}

const STORAGE_KEY = 'vinyl_album_chroma_v1'
const MAX_CACHE_ENTRIES = 600

let chromaCache: Map<string, AlbumChroma> | null = null
let saveTimer: number | null = null
let sampleCanvas: HTMLCanvasElement | null = null
let sampleCtx: CanvasRenderingContext2D | null = null

function loadCache(): Map<string, AlbumChroma> {
  if (chromaCache) return chromaCache
  chromaCache = new Map()
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as Record<string, AlbumChroma>
      for (const [k, v] of Object.entries(parsed)) {
        if (v && typeof v.hue === 'number' && typeof v.hex === 'string') {
          chromaCache.set(k, v)
        }
      }
    }
  } catch {
    // ignore storage parse failure
  }
  return chromaCache
}

function scheduleSaveCache(): void {
  if (saveTimer !== null) return
  saveTimer = window.setTimeout(() => {
    saveTimer = null
    const map = loadCache()
    if (map.size > MAX_CACHE_ENTRIES) {
      const drop = map.size - MAX_CACHE_ENTRIES
      let i = 0
      for (const key of map.keys()) {
        if (i++ >= drop) break
        map.delete(key)
      }
    }
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(map.entries())))
    } catch {
      // ignore quota error
    }
  }, 600)
}

function getCtx(): CanvasRenderingContext2D | null {
  if (!sampleCanvas) {
    sampleCanvas = document.createElement('canvas')
    sampleCanvas.width = 24
    sampleCanvas.height = 24
    sampleCtx = sampleCanvas.getContext('2d', { willReadFrequently: true })
  }
  return sampleCtx
}

function toSmallUrl(url: string): string {
  if (url.includes('y.gtimg.cn/music/photo_new/T002R')) {
    return url.replace(/T002R\d+x\d+M000/, 'T002R300x300M000')
  }
  if (url.includes('music.126.net') && url.includes('?param=')) {
    return url.replace(/\?param=\d+y\d+/, '?param=240y240')
  }
  return url
}

function rgbToHsl(r: number, g: number, b: number): { h: number; s: number; l: number } {
  const rn = r / 255
  const gn = g / 255
  const bn = b / 255
  const max = Math.max(rn, gn, bn)
  const min = Math.min(rn, gn, bn)
  const l = (max + min) / 2
  const d = max - min
  if (d === 0) return { h: 0, s: 0, l: l * 100 }
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  let h = 0
  if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0)
  else if (max === gn) h = (bn - rn) / d + 2
  else h = (rn - gn) / d + 4
  return { h: (h * 60 + 360) % 360, s: s * 100, l: l * 100 }
}

function hslToHex(h: number, s: number, l: number): string {
  const sn = Math.max(0, Math.min(100, s)) / 100
  const ln = Math.max(0, Math.min(100, l)) / 100
  const c = (1 - Math.abs(2 * ln - 1)) * sn
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1))
  const m = ln - c / 2
  let r = 0
  let g = 0
  let b = 0
  if (h < 60) [r, g, b] = [c, x, 0]
  else if (h < 120) [r, g, b] = [x, c, 0]
  else if (h < 180) [r, g, b] = [0, c, x]
  else if (h < 240) [r, g, b] = [0, x, c]
  else if (h < 300) [r, g, b] = [x, 0, c]
  else [r, g, b] = [c, 0, x]
  const toHex = (v: number) =>
    Math.round((v + m) * 255)
      .toString(16)
      .padStart(2, '0')
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`
}

export function getCachedAlbumChroma(coverUrl?: string): AlbumChroma | null {
  if (!coverUrl) return null
  return loadCache().get(coverUrl) ?? null
}

export async function extractAlbumChroma(coverUrl?: string): Promise<AlbumChroma | null> {
  if (!coverUrl) return null
  const cache = loadCache()
  const hit = cache.get(coverUrl)
  if (hit) return hit

  let resolved = toSmallUrl(coverUrl)
  try {
    if (!coverUrl.startsWith('vinyl-local://') && !coverUrl.startsWith('data:') && window.vinylAPI) {
      resolved = await window.vinylAPI.cacheRemoteCover(resolved)
    }
  } catch {
    resolved = toSmallUrl(coverUrl)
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
        const ctx = getCtx()
        if (!ctx) {
          cleanup()
          resolve(null)
          return
        }
        ctx.clearRect(0, 0, 24, 24)
        ctx.drawImage(img, 0, 0, 24, 24)
        const data = ctx.getImageData(0, 0, 24, 24).data

        // 18 hue bins (20 deg each) weighted by chromatic vibrancy so dominant mood color wins over neutral backgrounds
        const binWeights = new Float64Array(18)
        const binSin = new Float64Array(18)
        const binCos = new Float64Array(18)
        const binSat = new Float64Array(18)
        const binLight = new Float64Array(18)
        let totalPixels = 0
        let colorfulPixels = 0
        let sumLight = 0

        for (let i = 0; i < data.length; i += 4) {
          if (data[i + 3] < 128) continue
          const { h, s, l } = rgbToHsl(data[i], data[i + 1], data[i + 2])
          totalPixels++
          sumLight += l
          if (s >= 18 && l >= 10 && l <= 90) {
            colorfulPixels++
            const w = Math.pow(s / 100, 1.45) * (1 - Math.abs(l - 50) / 72)
            const bin = Math.floor(h / 20) % 18
            const rad = (h * Math.PI) / 180
            binWeights[bin] += w
            binSin[bin] += Math.sin(rad) * w
            binCos[bin] += Math.cos(rad) * w
            binSat[bin] += s * w
            binLight[bin] += l * w
          }
        }

        const avgLight = totalPixels > 0 ? sumLight / totalPixels : 40
        const colorRatio = totalPixels > 0 ? colorfulPixels / totalPixels : 0

        let bestBin = 0
        let bestWeight = 0
        for (let b = 0; b < 18; b++) {
          // Include adjacent neighbor smoothing so border hues don't split
          const prev = (b + 17) % 18
          const next = (b + 1) % 18
          const score = binWeights[b] + 0.35 * (binWeights[prev] + binWeights[next])
          if (score > bestWeight) {
            bestWeight = score
            bestBin = b
          }
        }

        const isMono = colorRatio < 0.14 || bestWeight < 1.2
        let chroma: AlbumChroma
        if (isMono) {
          chroma = {
            hue: 0,
            sat: 6,
            light: Math.round(avgLight),
            isMono: true,
            hex: hslToHex(220, 6, Math.max(24, Math.min(82, avgLight)))
          }
        } else {
          const w = Math.max(0.001, binWeights[bestBin])
          const angle = Math.atan2(binSin[bestBin], binCos[bestBin])
          const hue = Math.round(((angle * 180) / Math.PI + 360) % 360)
          const sat = Math.round(Math.min(92, Math.max(28, binSat[bestBin] / w)))
          const light = Math.round(Math.min(68, Math.max(32, binLight[bestBin] / w)))
          chroma = {
            hue,
            sat,
            light,
            isMono: false,
            hex: hslToHex(hue, sat, light)
          }
        }

        cache.set(coverUrl, chroma)
        scheduleSaveCache()
        cleanup()
        resolve(chroma)
      } catch {
        cleanup()
        resolve(null)
      }
    }
    img.onerror = () => {
      cleanup()
      resolve(null)
    }
    img.src = resolved
  })
}

export function hueDistance(a: number, b: number): number {
  const diff = Math.abs(a - b) % 360
  return diff > 180 ? 360 - diff : diff
}

export function describeHueMood(hue: number, isMono: boolean): { name: string; mood: string } {
  if (isMono) return { name: '极简黑白', mood: '纯粹克制 · 胶片质感' }
  const h = ((hue % 360) + 360) % 360
  if (h < 18 || h >= 342) return { name: '绯红律动', mood: '炽热张力 · 浓郁情绪' }
  if (h < 45) return { name: '落日暖橘', mood: '黄昏微醺 · 复古暖意' }
  if (h < 72) return { name: '琥珀鎏金', mood: '明朗轻快 · 午后阳光' }
  if (h < 150) return { name: '松林翡翠', mood: '自然呼吸 · 清新舒展' }
  if (h < 195) return { name: '海盐青蓝', mood: '清澈通透 · 自由辽阔' }
  if (h < 245) return { name: '深海蓝调', mood: '沉静思绪 · 深夜独白' }
  if (h < 285) return { name: '午夜星靛', mood: '迷离梦境 · 都市霓虹' }
  return { name: '玫瑰紫罗兰', mood: '浪漫微甜 · 柔光氛围' }
}

export function sortAlbumsByChroma(
  albums: Album[],
  chromaMap: Record<string, AlbumChroma>,
  targetHue: number,
  monoMode: boolean
): Array<{ album: Album; chroma: AlbumChroma; score: number }> {
  const matched: Array<{ album: Album; chroma: AlbumChroma; score: number }> = []
  for (const album of albums) {
    const ch = chromaMap[album.id]
    if (!ch) continue
    if (monoMode) {
      if (ch.isMono || ch.sat < 22) {
        matched.push({ album, chroma: ch, score: ch.isMono ? ch.sat : 25 + ch.sat })
      }
    } else if (!ch.isMono) {
      const dist = hueDistance(ch.hue, targetHue)
      if (dist <= 34) {
        matched.push({ album, chroma: ch, score: dist })
      }
    }
  }
  matched.sort((a, b) => a.score - b.score)
  return matched
}
