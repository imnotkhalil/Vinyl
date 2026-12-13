import { DEFAULT_PALETTE, type PaletteTheme } from './types'

export interface RgbColor {
  r: number
  g: number
  b: number
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v))
}

export function rgbToHsl(r: number, g: number, b: number): { h: number; s: number; l: number } {
  const rn = r / 255
  const gn = g / 255
  const bn = b / 255
  const max = Math.max(rn, gn, bn)
  const min = Math.min(rn, gn, bn)
  const l = (max + min) / 2
  let h = 0
  let s = 0
  if (max !== min) {
    const d = max - min
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
    switch (max) {
      case rn:
        h = (gn - bn) / d + (gn < bn ? 6 : 0)
        break
      case gn:
        h = (bn - rn) / d + 2
        break
      case bn:
        h = (rn - gn) / d + 4
        break
    }
    h /= 6
  }
  return { h: h * 360, s, l }
}

export function hslToHex(h: number, s: number, l: number): string {
  const hn = (((h % 360) + 360) % 360) / 360
  const sn = clamp(s, 0, 1)
  const ln = clamp(l, 0, 1)

  const hue2rgb = (p: number, q: number, t: number): number => {
    let tn = t
    if (tn < 0) tn += 1
    if (tn > 1) tn -= 1
    if (tn < 1 / 6) return p + (q - p) * 6 * tn
    if (tn < 1 / 2) return q
    if (tn < 2 / 3) return p + (q - p) * (2 / 3 - tn) * 6
    return p
  }

  let r: number
  let g: number
  let b: number
  if (sn === 0) {
    r = g = b = ln
  } else {
    const q = ln < 0.5 ? ln * (1 + sn) : ln + sn - ln * sn
    const p = 2 * ln - q
    r = hue2rgb(p, q, hn + 1 / 3)
    g = hue2rgb(p, q, hn)
    b = hue2rgb(p, q, hn - 1 / 3)
  }

  const toHex = (x: number) =>
    clamp(Math.round(x * 255), 0, 255)
      .toString(16)
      .padStart(2, '0')
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`
}

function rgbDistance(a: RgbColor, b: RgbColor): number {
  const dr = a.r - b.r
  const dg = a.g - b.g
  const db = a.b - b.b
  return Math.sqrt(dr * dr * 0.3 + dg * dg * 0.59 + db * db * 0.11)
}

function rgbToHex(c: RgbColor): string {
  const toHex = (x: number) =>
    clamp(Math.round(x), 0, 255)
      .toString(16)
      .padStart(2, '0')
  return `#${toHex(c.r)}${toHex(c.g)}${toHex(c.b)}`
}

/**
 * Extracts 5 distinct, rich colors directly from the album cover pixels using
 * quantized RGB clustering + farthest-point color diversity selection so the
 * WebGL fluid swirl background is genuinely multi-colored rather than monochrome.
 */
function extractFiveMeshColors(pixels: RgbColor[], fallbackHue: number): [string, string, string, string, string] {
  // Quantize into 5-bit RGB cells (32x32x32)
  const cells = new Map<number, { r: number; g: number; b: number; count: number }>()
  for (const p of pixels) {
    const key = ((p.r >> 4) << 8) | ((p.g >> 4) << 4) | (p.b >> 4)
    const entry = cells.get(key) ?? { r: 0, g: 0, b: 0, count: 0 }
    entry.r += p.r
    entry.g += p.g
    entry.b += p.b
    entry.count += 1
    cells.set(key, entry)
  }

  const clusters = Array.from(cells.values())
    .map((c) => {
      const rgb = { r: c.r / c.count, g: c.g / c.count, b: c.b / c.count }
      const hsl = rgbToHsl(rgb.r, rgb.g, rgb.b)
      return { rgb, hsl, count: c.count }
    })
    .sort((a, b) => b.count - a.count)
    .slice(0, 48)

  if (clusters.length === 0) {
    return [
      hslToHex(fallbackHue, 0.45, 0.46),
      hslToHex((fallbackHue + 40) % 360, 0.5, 0.24),
      hslToHex((fallbackHue + 160) % 360, 0.48, 0.58),
      hslToHex((fallbackHue + 280) % 360, 0.42, 0.28),
      hslToHex((fallbackHue + 80) % 360, 0.55, 0.66)
    ]
  }

  const picked: Array<{ rgb: RgbColor; hsl: { h: number; s: number; l: number } }> = []
  // 1st swatch: highest weighted vibrant cluster
  let firstIdx = 0
  let firstScore = -1
  for (let i = 0; i < clusters.length; i++) {
    const c = clusters[i]
    const score = Math.pow(c.count, 0.65) * (0.35 + c.hsl.s * 1.4) * (1 - Math.abs(c.hsl.l - 0.5) * 0.9)
    if (score > firstScore) {
      firstScore = score
      firstIdx = i
    }
  }
  picked.push(clusters[firstIdx])

  // Pick 4 more diverse clusters maximizing visual separation + population
  while (picked.length < 5 && picked.length < clusters.length) {
    let bestIdx = -1
    let bestScore = -1
    for (let i = 0; i < clusters.length; i++) {
      const cand = clusters[i]
      let minDist = Infinity
      for (const p of picked) {
        minDist = Math.min(minDist, rgbDistance(cand.rgb, p.rgb))
      }
      if (minDist < 1) continue
      const score = minDist * Math.pow(cand.count, 0.28) * (0.55 + cand.hsl.s * 0.9)
      if (score > bestScore) {
        bestScore = score
        bestIdx = i
      }
    }
    if (bestIdx < 0) break
    picked.push(clusters[bestIdx])
  }

  // Refine each picked swatch: preserve true multicolor hues & dramatic tonal depth
  const refined = picked.map((p, idx) => {
    const isGray = p.hsl.s < 0.09
    const sat = isGray ? p.hsl.s : clamp(p.hsl.s * 1.18 + 0.04, 0.16, 0.86)
    // Ensure a lush blend of deep shadow, midtone, and luminous highlight ribbons
    const targetL =
      idx === 1
        ? clamp(p.hsl.l * 0.55, 0.08, 0.26)
        : idx === 4
          ? clamp(p.hsl.l * 0.65 + 0.28, 0.52, 0.84)
          : clamp(p.hsl.l * 0.82 + 0.08, 0.16, 0.72)
    return hslToHex(p.hsl.h, sat, targetL)
  })

  // Pad if cover had fewer than 5 distinct colors (e.g., minimalist 2-tone cover)
  while (refined.length < 5) {
    const base = picked[refined.length % picked.length]
    const shift = (refined.length * 36) % 360
    const l = refined.length % 2 === 0 ? clamp(base.hsl.l + 0.18, 0.25, 0.78) : clamp(base.hsl.l - 0.18, 0.1, 0.45)
    refined.push(
      base.hsl.s < 0.09
        ? rgbToHex({ r: l * 255, g: l * 255, b: l * 255 })
        : hslToHex((base.hsl.h + shift) % 360, clamp(base.hsl.s * 1.1, 0.2, 0.75), l)
    )
  }

  return [refined[0], refined[1], refined[2], refined[3], refined[4]]
}

export function buildPaletteFromPixels(pixels: RgbColor[]): PaletteTheme {
  if (pixels.length === 0) return DEFAULT_PALETTE

  let bestScore = -1
  let dominant: RgbColor = pixels[0]
  let avgR = 0
  let avgG = 0
  let avgB = 0

  const buckets = new Map<number, { r: number; g: number; b: number; weight: number }>()

  for (const p of pixels) {
    avgR += p.r
    avgG += p.g
    avgB += p.b
    const { h, s, l } = rgbToHsl(p.r, p.g, p.b)
    const lightnessWeight = 1 - Math.abs(l - 0.52) * 1.4
    const satWeight = 0.25 + s * 1.6
    const w = Math.max(0.05, lightnessWeight * satWeight)
    const key = Math.floor(h / 24)
    const entry = buckets.get(key) ?? { r: 0, g: 0, b: 0, weight: 0 }
    entry.r += p.r * w
    entry.g += p.g * w
    entry.b += p.b * w
    entry.weight += w
    buckets.set(key, entry)
  }

  for (const entry of buckets.values()) {
    if (entry.weight > bestScore) {
      bestScore = entry.weight
      dominant = {
        r: entry.r / entry.weight,
        g: entry.g / entry.weight,
        b: entry.b / entry.weight
      }
    }
  }

  avgR /= pixels.length
  avgG /= pixels.length
  avgB /= pixels.length

  const domHsl = rgbToHsl(dominant.r, dominant.g, dominant.b)
  const avgHsl = rgbToHsl(avgR, avgG, avgB)

  const bgHue = domHsl.s > 0.1 ? domHsl.h : avgHsl.h
  const bgSat = clamp(domHsl.s * 0.42, 0.1, 0.34)
  const bgLight = clamp(avgHsl.l * 0.62 + 0.16, 0.28, 0.58)
  const isDarkText = bgLight > 0.52

  const vinylSat = clamp(domHsl.s * 0.72 + 0.12, 0.18, 0.65)
  const vinylLight = clamp(domHsl.l * 0.55 + 0.34, 0.46, 0.68)

  const labelSat = clamp(domHsl.s * 0.75 + 0.15, 0.22, 0.68)
  const labelLight = clamp(domHsl.l * 0.42 + 0.26, 0.34, 0.52)

  // Cover-faithful spine color: preserves light/white & dark/moody covers authentically
  const isNeutralCover = avgHsl.s < 0.12 && domHsl.s < 0.18
  const spineHue = isNeutralCover ? avgHsl.h : domHsl.h
  const spineSat = isNeutralCover ? clamp(avgHsl.s * 0.6, 0, 0.08) : clamp(domHsl.s * 0.58 + 0.08, 0.14, 0.56)
  const spineLight = clamp(avgHsl.l * 0.78 + domHsl.l * 0.22, 0.14, 0.88)
  const spineEndLight = clamp(spineLight - 0.1, 0.08, 0.78)
  const spineText = spineLight > 0.56 ? 'rgba(18, 22, 28, 0.88)' : 'rgba(255, 255, 255, 0.92)'

  const meshColors = extractFiveMeshColors(pixels, bgHue)

  return {
    bgPrimary: hslToHex(bgHue, bgSat, bgLight),
    bgSecondary: hslToHex((bgHue + 18) % 360, bgSat * 0.85, clamp(bgLight - 0.12, 0.16, 0.46)),
    bgTertiary: hslToHex((bgHue + 335) % 360, bgSat * 0.75, clamp(bgLight - 0.22, 0.11, 0.36)),
    meshColors,
    spineBg: hslToHex(spineHue, spineSat, spineLight),
    spineBgEnd: hslToHex((spineHue + 8) % 360, spineSat * 0.92, spineEndLight),
    spineText,
    vinylTint: hslToHex(bgHue, vinylSat, vinylLight),
    vinylLabelBg: hslToHex(bgHue, labelSat, labelLight),
    vinylLabelText: '#f7fafd',
    accent: hslToHex(bgHue, clamp(domHsl.s * 0.8 + 0.15, 0.3, 0.78), 0.74),
    isDarkText
  }
}
