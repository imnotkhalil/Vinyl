import type React from 'react'
import type { AppSettings, ButtonMaterial, GlassColorMode } from '../../../shared/types'

export interface GlassColorModeOption {
  id: GlassColorMode
  label: string
  desc: string
}

export const GLASS_COLOR_MODES: GlassColorModeOption[] = [
  {
    id: 'clear',
    label: '纯透明',
    desc: '过滤背后杂色串色，只保留纯净通透光感与无色水晶折射'
  },
  {
    id: 'ambient',
    label: '随境透色',
    desc: 'Apple 动态光学折射，鲜活透出背后专辑封面与环境氛围色'
  },
  {
    id: 'tinted',
    label: '自选透色',
    desc: '为液态玻璃注入自定义彩色通透滤镜，自由定制玻璃色调'
  }
]

export const GLASS_TINT_PRESETS: Array<{ hex: string; label: string }> = [
  { hex: '#4f9cf9', label: '冰川蓝' },
  { hex: '#8b5cf6', label: '极光紫' },
  { hex: '#10b981', label: '翡翠绿' },
  { hex: '#f59e0b', label: '琥珀金' },
  { hex: '#ec4899', label: '玫瑰粉' },
  { hex: '#ef4444', label: '绯红' },
  { hex: '#06b6d4', label: '海青' },
  { hex: '#94a3b8', label: '冷钛银' }
]

export function parseHexToRgbTuple(hex?: string): [number, number, number] {
  const raw = (hex || '#4f9cf9').trim().replace(/^#/, '')
  const norm =
    raw.length === 3
      ? raw
          .split('')
          .map((c) => c + c)
          .join('')
      : raw
  if (!/^[0-9a-fA-F]{6}$/.test(norm)) return [79, 156, 249]
  return [
    parseInt(norm.slice(0, 2), 16),
    parseInt(norm.slice(2, 4), 16),
    parseInt(norm.slice(4, 6), 16)
  ]
}

export interface ButtonMaterialTier {
  id: ButtonMaterial
  level: number
  label: string
  short: string
  desc: string
}

export const BUTTON_MATERIAL_TIERS: ButtonMaterialTier[] = [
  { id: 'solid', level: 0, label: '曜石实体', short: '不透', desc: '100% 不透明深色实体按键，沉稳扎实' },
  { id: 'ceramic', level: 25, label: '釉面半透', short: '微透', desc: '高密烟熏烤瓷质感，轻微透出背景色' },
  { id: 'matte', level: 50, label: '柔雾磨砂', short: '柔雾', desc: '经典深雾磨砂玻璃，通透与清晰均衡' },
  { id: 'frosted', level: 75, label: '清透冰玻', short: '冰玻', desc: '轻盈清透晶玻质感，高透折射与柔亮棱边' },
  { id: 'liquid', level: 100, label: '液态高透', short: '高透玻璃', desc: 'Apple 风格超清液态玻璃，极净透底与立体折射高光边' }
]

const LEGACY_TIER_LEVEL: Record<ButtonMaterial, number> = {
  solid: 0,
  ceramic: 25,
  matte: 50,
  frosted: 75,
  liquid: 100
}

export function clampMaterialLevel(value: number): number {
  if (!Number.isFinite(value)) return 50
  return Math.max(0, Math.min(100, Math.round(value)))
}

export function resolveButtonMaterialLevel(
  settings: Pick<AppSettings, 'buttonMaterial' | 'buttonMaterialLevel'>
): number {
  if (typeof settings.buttonMaterialLevel === 'number' && Number.isFinite(settings.buttonMaterialLevel)) {
    return clampMaterialLevel(settings.buttonMaterialLevel)
  }
  return LEGACY_TIER_LEVEL[settings.buttonMaterial ?? 'matte'] ?? 50
}

export function resolveButtonMaterialTier(level: number): ButtonMaterialTier {
  const lv = clampMaterialLevel(level)
  if (lv <= 12) return BUTTON_MATERIAL_TIERS[0]
  if (lv <= 37) return BUTTON_MATERIAL_TIERS[1]
  if (lv <= 62) return BUTTON_MATERIAL_TIERS[2]
  if (lv <= 87) return BUTTON_MATERIAL_TIERS[3]
  return BUTTON_MATERIAL_TIERS[4]
}

interface OpticalAnchor {
  pos: number
  baseAlpha: number
  baseHoverAlpha: number
  baseActiveAlpha: number
  surfAlpha: number
  panelAlpha: number
  sheenTop: number
  sheenUpper: number
  sheenMid: number
  sheenBot: number
  hoverSheenTop: number
  hoverSheenMid: number
  hoverSheenBot: number
  activeSheenTop: number
  activeSheenMid: number
  activeSheenBot: number
  surfSheenTop: number
  surfSheenMid: number
  surfSheenBot: number
  panelSheenTop: number
  panelSheenMid: number
  panelSheenBot: number
  borderAlpha: number
  borderHoverAlpha: number
  blurPx: number
  panelBlurPx: number
  saturatePct: number
  brightness: number
  contrast: number
  dropShadowAlpha: number
  dropHoverShadowAlpha: number
  insetTopAlpha: number
  insetHoverTopAlpha: number
  insetBotAlpha: number
  insetLeftAlpha: number
  insetRightAlpha: number
  innerGlowAlpha: number
  rimOpacity: number
}

const ANCHORS: OpticalAnchor[] = [
  {
    pos: 0,
    baseAlpha: 1,
    baseHoverAlpha: 1,
    baseActiveAlpha: 1,
    surfAlpha: 1,
    panelAlpha: 0.94,
    sheenTop: 0.03,
    sheenUpper: 0.01,
    sheenMid: 0,
    sheenBot: 0,
    hoverSheenTop: 0.1,
    hoverSheenMid: 0.07,
    hoverSheenBot: 0.08,
    activeSheenTop: 0.16,
    activeSheenMid: 0.12,
    activeSheenBot: 0.13,
    surfSheenTop: 0,
    surfSheenMid: 0,
    surfSheenBot: 0,
    panelSheenTop: 0.03,
    panelSheenMid: 0,
    panelSheenBot: 0.01,
    borderAlpha: 0.15,
    borderHoverAlpha: 0.3,
    blurPx: 0,
    panelBlurPx: 0,
    saturatePct: 100,
    brightness: 1,
    contrast: 1,
    dropShadowAlpha: 0.46,
    dropHoverShadowAlpha: 0.56,
    insetTopAlpha: 0.1,
    insetHoverTopAlpha: 0.18,
    insetBotAlpha: 0,
    insetLeftAlpha: 0,
    insetRightAlpha: 0,
    innerGlowAlpha: 0,
    rimOpacity: 0
  },
  {
    pos: 25,
    baseAlpha: 0.8,
    baseHoverAlpha: 0.86,
    baseActiveAlpha: 0.88,
    surfAlpha: 0.82,
    panelAlpha: 0.72,
    sheenTop: 0.06,
    sheenUpper: 0.025,
    sheenMid: 0.012,
    sheenBot: 0.022,
    hoverSheenTop: 0.13,
    hoverSheenMid: 0.075,
    hoverSheenBot: 0.085,
    activeSheenTop: 0.2,
    activeSheenMid: 0.13,
    activeSheenBot: 0.14,
    surfSheenTop: 0.03,
    surfSheenMid: 0.01,
    surfSheenBot: 0.015,
    panelSheenTop: 0.06,
    panelSheenMid: 0.015,
    panelSheenBot: 0.025,
    borderAlpha: 0.17,
    borderHoverAlpha: 0.32,
    blurPx: 10,
    panelBlurPx: 14,
    saturatePct: 116,
    brightness: 1,
    contrast: 1,
    dropShadowAlpha: 0.38,
    dropHoverShadowAlpha: 0.46,
    insetTopAlpha: 0.16,
    insetHoverTopAlpha: 0.25,
    insetBotAlpha: 0.02,
    insetLeftAlpha: 0,
    insetRightAlpha: 0,
    innerGlowAlpha: 0,
    rimOpacity: 0.08
  },
  {
    pos: 50,
    baseAlpha: 0.22,
    baseHoverAlpha: 0.28,
    baseActiveAlpha: 0.32,
    surfAlpha: 0.46,
    panelAlpha: 0.36,
    sheenTop: 0.125,
    sheenUpper: 0.075,
    sheenMid: 0.065,
    sheenBot: 0.08,
    hoverSheenTop: 0.21,
    hoverSheenMid: 0.13,
    hoverSheenBot: 0.15,
    activeSheenTop: 0.26,
    activeSheenMid: 0.17,
    activeSheenBot: 0.19,
    surfSheenTop: 0.06,
    surfSheenMid: 0.02,
    surfSheenBot: 0.03,
    panelSheenTop: 0.09,
    panelSheenMid: 0.025,
    panelSheenBot: 0.04,
    borderAlpha: 0.2,
    borderHoverAlpha: 0.36,
    blurPx: 16,
    panelBlurPx: 20,
    saturatePct: 145,
    brightness: 1.01,
    contrast: 1.01,
    dropShadowAlpha: 0.26,
    dropHoverShadowAlpha: 0.33,
    insetTopAlpha: 0.26,
    insetHoverTopAlpha: 0.4,
    insetBotAlpha: 0.06,
    insetLeftAlpha: 0.06,
    insetRightAlpha: 0.03,
    innerGlowAlpha: 0.02,
    rimOpacity: 0.32
  },
  {
    pos: 75,
    baseAlpha: 0.02,
    baseHoverAlpha: 0.035,
    baseActiveAlpha: 0.05,
    surfAlpha: 0.05,
    panelAlpha: 0.05,
    sheenTop: 0.135,
    sheenUpper: 0.03,
    sheenMid: 0.012,
    sheenBot: 0.045,
    hoverSheenTop: 0.21,
    hoverSheenMid: 0.055,
    hoverSheenBot: 0.095,
    activeSheenTop: 0.26,
    activeSheenMid: 0.085,
    activeSheenBot: 0.13,
    surfSheenTop: 0.09,
    surfSheenMid: 0.012,
    surfSheenBot: 0.035,
    panelSheenTop: 0.11,
    panelSheenMid: 0.018,
    panelSheenBot: 0.045,
    borderAlpha: 0.28,
    borderHoverAlpha: 0.48,
    blurPx: 6.5,
    panelBlurPx: 6.5,
    saturatePct: 192,
    brightness: 1.07,
    contrast: 1.03,
    dropShadowAlpha: 0.2,
    dropHoverShadowAlpha: 0.26,
    insetTopAlpha: 0.62,
    insetHoverTopAlpha: 0.78,
    insetBotAlpha: 0.22,
    insetLeftAlpha: 0.24,
    insetRightAlpha: 0.12,
    innerGlowAlpha: 0.055,
    rimOpacity: 0.72
  },
  {
    // Authentic Apple iOS 26 / macOS Tahoe Liquid Glass: ultra-clear center, vivid optical lens boost, luminous diagonal specular caustics
    pos: 100,
    baseAlpha: 0,
    baseHoverAlpha: 0,
    baseActiveAlpha: 0,
    surfAlpha: 0,
    panelAlpha: 0.012,
    sheenTop: 0.12,
    sheenUpper: 0.014,
    sheenMid: 0.002,
    sheenBot: 0.042,
    hoverSheenTop: 0.2,
    hoverSheenMid: 0.032,
    hoverSheenBot: 0.095,
    activeSheenTop: 0.26,
    activeSheenMid: 0.055,
    activeSheenBot: 0.135,
    surfSheenTop: 0.085,
    surfSheenMid: 0.004,
    surfSheenBot: 0.032,
    panelSheenTop: 0.088,
    panelSheenMid: 0.004,
    panelSheenBot: 0.034,
    borderAlpha: 0.28,
    borderHoverAlpha: 0.56,
    blurPx: 2.8,
    panelBlurPx: 3.2,
    saturatePct: 230,
    brightness: 1.12,
    contrast: 1.06,
    dropShadowAlpha: 0.16,
    dropHoverShadowAlpha: 0.22,
    insetTopAlpha: 0.88,
    insetHoverTopAlpha: 0.98,
    insetBotAlpha: 0.4,
    insetLeftAlpha: 0.4,
    insetRightAlpha: 0.22,
    innerGlowAlpha: 0.075,
    rimOpacity: 1
  }
]

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t
}

function f(n: number, digits = 3): string {
  return Number(n.toFixed(digits)).toString()
}

function sampleAnchor(level: number): OpticalAnchor {
  const lv = clampMaterialLevel(level)
  for (let i = 0; i < ANCHORS.length - 1; i++) {
    const a = ANCHORS[i]
    const b = ANCHORS[i + 1]
    if (lv >= a.pos && lv <= b.pos) {
      const t = (lv - a.pos) / (b.pos - a.pos)
      return {
        pos: lv,
        baseAlpha: lerp(a.baseAlpha, b.baseAlpha, t),
        baseHoverAlpha: lerp(a.baseHoverAlpha, b.baseHoverAlpha, t),
        baseActiveAlpha: lerp(a.baseActiveAlpha, b.baseActiveAlpha, t),
        surfAlpha: lerp(a.surfAlpha, b.surfAlpha, t),
        panelAlpha: lerp(a.panelAlpha, b.panelAlpha, t),
        sheenTop: lerp(a.sheenTop, b.sheenTop, t),
        sheenUpper: lerp(a.sheenUpper, b.sheenUpper, t),
        sheenMid: lerp(a.sheenMid, b.sheenMid, t),
        sheenBot: lerp(a.sheenBot, b.sheenBot, t),
        hoverSheenTop: lerp(a.hoverSheenTop, b.hoverSheenTop, t),
        hoverSheenMid: lerp(a.hoverSheenMid, b.hoverSheenMid, t),
        hoverSheenBot: lerp(a.hoverSheenBot, b.hoverSheenBot, t),
        activeSheenTop: lerp(a.activeSheenTop, b.activeSheenTop, t),
        activeSheenMid: lerp(a.activeSheenMid, b.activeSheenMid, t),
        activeSheenBot: lerp(a.activeSheenBot, b.activeSheenBot, t),
        surfSheenTop: lerp(a.surfSheenTop, b.surfSheenTop, t),
        surfSheenMid: lerp(a.surfSheenMid, b.surfSheenMid, t),
        surfSheenBot: lerp(a.surfSheenBot, b.surfSheenBot, t),
        panelSheenTop: lerp(a.panelSheenTop, b.panelSheenTop, t),
        panelSheenMid: lerp(a.panelSheenMid, b.panelSheenMid, t),
        panelSheenBot: lerp(a.panelSheenBot, b.panelSheenBot, t),
        borderAlpha: lerp(a.borderAlpha, b.borderAlpha, t),
        borderHoverAlpha: lerp(a.borderHoverAlpha, b.borderHoverAlpha, t),
        blurPx: lerp(a.blurPx, b.blurPx, t),
        panelBlurPx: lerp(a.panelBlurPx, b.panelBlurPx, t),
        saturatePct: lerp(a.saturatePct, b.saturatePct, t),
        brightness: lerp(a.brightness, b.brightness, t),
        contrast: lerp(a.contrast, b.contrast, t),
        dropShadowAlpha: lerp(a.dropShadowAlpha, b.dropShadowAlpha, t),
        dropHoverShadowAlpha: lerp(a.dropHoverShadowAlpha, b.dropHoverShadowAlpha, t),
        insetTopAlpha: lerp(a.insetTopAlpha, b.insetTopAlpha, t),
        insetHoverTopAlpha: lerp(a.insetHoverTopAlpha, b.insetHoverTopAlpha, t),
        insetBotAlpha: lerp(a.insetBotAlpha, b.insetBotAlpha, t),
        insetLeftAlpha: lerp(a.insetLeftAlpha, b.insetLeftAlpha, t),
        insetRightAlpha: lerp(a.insetRightAlpha, b.insetRightAlpha, t),
        innerGlowAlpha: lerp(a.innerGlowAlpha, b.innerGlowAlpha, t),
        rimOpacity: lerp(a.rimOpacity, b.rimOpacity, t)
      }
    }
  }
  return ANCHORS[ANCHORS.length - 1]
}

function buildCrystalBg(
  topA: number,
  upperA: number,
  midA: number,
  botA: number,
  baseRgb: string,
  baseAlpha: number,
  tintLayer?: string
): string {
  const sheen = `linear-gradient(154deg, rgba(255, 255, 255, ${f(topA)}) 0%, rgba(255, 255, 255, ${f(upperA)}) 22%, rgba(255, 255, 255, ${f(midA)}) 56%, rgba(255, 255, 255, ${f(botA)}) 100%)`
  const layers = [sheen]
  if (tintLayer) layers.push(tintLayer)
  if (baseAlpha > 0.002) layers.push(`rgba(${baseRgb}, ${f(baseAlpha)})`)
  return layers.join(', ')
}

function buildLayeredBg(
  topA: number,
  midA: number,
  botA: number,
  baseRgb: string,
  baseAlpha: number,
  tintLayer?: string
): string {
  const sheen = `linear-gradient(152deg, rgba(255, 255, 255, ${f(topA)}) 0%, rgba(255, 255, 255, ${f(midA)}) 46%, rgba(255, 255, 255, ${f(botA)}) 100%)`
  const layers = [sheen]
  if (tintLayer) layers.push(tintLayer)
  if (baseAlpha > 0.002) layers.push(`rgba(${baseRgb}, ${f(baseAlpha)})`)
  return layers.join(', ')
}

function formatOpticalFilter(
  blurPx: number,
  saturatePct: number,
  brightness: number,
  contrast: number,
  colorMode: GlassColorMode
): string {
  if (blurPx < 0.35) return 'none'
  const parts: string[] = [`blur(${f(blurPx, 1)}px)`]
  if (colorMode === 'clear') {
    // Strip chromatic color bleed from behind the glass -> pure colorless crystal transparency
    parts.push('grayscale(100%)', 'saturate(0%)')
  } else if (colorMode === 'tinted') {
    parts.push(`saturate(${Math.round(Math.min(150, Math.max(110, saturatePct * 0.68)))}%)`)
  } else {
    parts.push(`saturate(${Math.round(saturatePct)}%)`)
  }
  if (brightness > 1.005 || brightness < 0.995) parts.push(`brightness(${f(brightness, 2)})`)
  if (contrast > 1.005) parts.push(`contrast(${f(contrast, 2)})`)
  return parts.join(' ')
}

export interface MaterialVarsOptions {
  colorMode?: GlassColorMode
  tintColor?: string
  resolvedTheme?: 'dark' | 'light'
}

/**
 * Generates smooth continuous CSS variables for any global button/glass material level 0..100,
 * glass color mode ('clear' | 'ambient' | 'tinted'), and theme ('dark' | 'light').
 */
export function computeButtonMaterialVars(
  level: number,
  options: MaterialVarsOptions = {}
): React.CSSProperties {
  const lv = clampMaterialLevel(level)
  const s = sampleAnchor(lv)
  const colorMode: GlassColorMode = options.colorMode ?? 'ambient'
  const isLight = options.resolvedTheme === 'light'
  const [tr, tg, tb] = parseHexToRgbTuple(options.tintColor)
  const tintRgb = `${tr}, ${tg}, ${tb}`

  const clarity = lv / 100
  // Exact 1:1 optical parity between Light Mode & Dark Mode across 0..100:
  // Level 100 uses identical crisp 2.8px/3.2px crystal refraction & 230% saturation (no milky fog!)
  const effectiveBlur = s.blurPx
  const effectivePanelBlur = s.panelBlurPx
  const blurValue = formatOpticalFilter(
    effectiveBlur,
    s.saturatePct,
    s.brightness,
    s.contrast,
    colorMode
  )
  const circleBlurValue = blurValue
  const panelBlurValue = formatOpticalFilter(
    effectivePanelBlur,
    s.saturatePct,
    s.brightness,
    s.contrast,
    colorMode
  )

  const tintActive = colorMode === 'tinted'
  const mkTint = (alpha: number) =>
    tintActive && alpha > 0.004
      ? `linear-gradient(154deg, rgba(${tintRgb}, ${f(alpha * 1.18)}) 0%, rgba(${tintRgb}, ${f(alpha * 0.72)}) 55%, rgba(${tintRgb}, ${f(alpha * 1.04)}) 100%)`
      : undefined

  // Tint intensity stays refined across 0..100 (richer in translucent zone, clean colored ceramic at solid)
  const btnTintAlpha = isLight ? lerp(0.18, 0.2, clarity) : lerp(0.28, 0.22, clarity)
  const hoverTintAlpha = btnTintAlpha * 1.24
  const surfTintAlpha = isLight ? lerp(0.15, 0.16, clarity) : lerp(0.24, 0.19, clarity)
  const panelTintAlpha = isLight ? lerp(0.14, 0.14, clarity) : lerp(0.22, 0.18, clarity)

  const btnBaseRgb = isLight ? '252, 253, 255' : colorMode === 'clear' ? '26, 27, 30' : '28, 32, 41'
  const btnHoverRgb = isLight ? '255, 255, 255' : colorMode === 'clear' ? '38, 39, 43' : '36, 42, 54'
  const btnActiveRgb = isLight ? '255, 255, 255' : colorMode === 'clear' ? '48, 50, 55' : '46, 54, 70'
  const surfBaseRgb = isLight ? '250, 252, 255' : colorMode === 'clear' ? '22, 23, 26' : '21, 24, 32'
  const panelBaseRgb = isLight ? '248, 250, 254' : colorMode === 'clear' ? '18, 19, 22' : '15, 18, 28'

  // Exact 1:1 transparency parity with Dark Mode:
  // Level 0 = opaque porcelain white; Level 50 = balanced frost; Level 100 = ultra-clear water glass (~0.01..0.03)!
  const effBaseAlpha = isLight
    ? s.baseAlpha * 0.96 + 0.01
    : colorMode === 'clear'
      ? s.baseAlpha * 0.88
      : s.baseAlpha
  const effHoverAlpha = isLight
    ? s.baseHoverAlpha * 0.88 + 0.08
    : colorMode === 'clear'
      ? s.baseHoverAlpha * 0.9
      : s.baseHoverAlpha
  const effActiveAlpha = isLight ? s.baseActiveAlpha * 0.82 + 0.16 : s.baseActiveAlpha
  const effSurfAlpha = isLight
    ? s.surfAlpha * 0.96 + 0.015
    : colorMode === 'clear'
      ? s.surfAlpha * 0.86
      : s.surfAlpha
  const effPanelAlpha = isLight
    ? s.panelAlpha * 0.96 + 0.025
    : colorMode === 'clear'
      ? s.panelAlpha * 0.85
      : s.panelAlpha

  const buildShadow = (
    dropA: number,
    topA: number,
    botA: number,
    leftA: number,
    rightA: number,
    glowA: number,
    yBlur: number
  ) => {
    const shadowRgb = isLight ? '15, 23, 42' : '0, 0, 0'
    const effDropA = isLight ? Math.max(0.08, dropA * 0.28) : dropA
    const effTopA = isLight ? 0.96 : topA
    const parts = [
      `0 ${Math.round(yBlur * 0.34)}px ${yBlur}px rgba(${shadowRgb}, ${f(effDropA)})`,
      `0 1px 3px rgba(${shadowRgb}, ${f(isLight ? 0.08 : Math.min(0.28, effDropA * 0.65))})`,
      `inset 0 1.2px ${lv >= 72 ? '0.8px' : '0'} rgba(255, 255, 255, ${f(effTopA)})`
    ]
    if (isLight) {
      parts.push(`0 0 0 0.75px rgba(15, 23, 42, ${f(lerp(0.11, 0.13, clarity))})`)
      parts.push(`inset 0 -1px 1.2px rgba(15, 23, 42, ${f(lerp(0.05, 0.08, clarity))})`)
    } else {
      if (botA > 0.005) {
        parts.push(`inset 0 -1px ${lv >= 72 ? '1px' : '0'} rgba(255, 255, 255, ${f(botA)})`)
      }
      if (leftA > 0.005) {
        parts.push(`inset 1px 0.5px 1px rgba(255, 255, 255, ${f(leftA)})`)
      }
      if (rightA > 0.005) {
        parts.push(`inset -1px -0.5px 1px rgba(255, 255, 255, ${f(rightA)})`)
      }
    }
    if (glowA > 0.005) {
      const glowRgb = tintActive ? tintRgb : '255, 255, 255'
      parts.push(`inset 0 0 11px rgba(${glowRgb}, ${f(tintActive ? glowA * 1.9 : glowA)})`)
    }
    return parts.join(', ')
  }

  // Primary action pills adapt cleanly to both Dark & Light themes and Tint mode
  let primaryBg: string
  let primaryFg: string
  let primaryBorder: string
  if (isLight) {
    if (lv <= 58) {
      const t = lv / 58
      primaryBg = tintActive
        ? `rgba(${tintRgb}, ${f(lerp(0.94, 0.82, t))})`
        : `rgba(18, 22, 31, ${f(lerp(0.95, 0.82, t))})`
      primaryFg = '#ffffff'
      primaryBorder = tintActive
        ? `rgba(${tintRgb}, ${f(lerp(0.9, 0.55, t))})`
        : `rgba(18, 22, 31, ${f(lerp(0.9, 0.45, t))})`
    } else {
      const t = (lv - 58) / 42
      primaryBg = tintActive
        ? `linear-gradient(154deg, rgba(255, 255, 255, ${f(lerp(0.42, 0.28, t))}) 0%, rgba(${tintRgb}, ${f(lerp(0.46, 0.34, t))}) 100%)`
        : `linear-gradient(154deg, rgba(255, 255, 255, ${f(lerp(0.76, 0.56, t))}) 0%, rgba(255, 255, 255, ${f(lerp(0.48, 0.28, t))}) 100%)`
      primaryFg = tintActive ? '#0f172a' : '#11151d'
      primaryBorder = tintActive
        ? `rgba(${tintRgb}, ${f(lerp(0.55, 0.45, t))})`
        : `rgba(15, 23, 42, ${f(lerp(0.16, 0.14, t))})`
    }
  } else if (lv <= 58) {
    const t = lv / 58
    primaryBg = tintActive
      ? `rgba(${tintRgb}, ${f(lerp(0.94, 0.82, t))})`
      : `rgba(244, 247, 252, ${f(lerp(1, 0.86, t))})`
    primaryFg = tintActive ? '#ffffff' : '#11151d'
    primaryBorder = tintActive
      ? `rgba(255, 255, 255, ${f(lerp(0.42, 0.32, t))})`
      : `rgba(255, 255, 255, ${f(lerp(0.95, 0.48, t))})`
  } else {
    const t = (lv - 58) / 42
    primaryBg = tintActive
      ? `linear-gradient(154deg, rgba(255, 255, 255, ${f(lerp(0.24, 0.16, t))}) 0%, rgba(${tintRgb}, ${f(lerp(0.38, 0.28, t))}) 55%, rgba(${tintRgb}, ${f(lerp(0.28, 0.2, t))}) 100%)`
      : `linear-gradient(154deg, rgba(255, 255, 255, ${f(lerp(0.28, 0.17, t))}) 0%, rgba(255, 255, 255, ${f(lerp(0.11, 0.032, t))}) 34%, rgba(255, 255, 255, ${f(lerp(0.08, 0.015, t))}) 62%, rgba(255, 255, 255, ${f(lerp(0.16, 0.09, t))}) 100%)`
    primaryFg = '#ffffff'
    primaryBorder = tintActive
      ? `rgba(${tintRgb}, ${f(lerp(0.68, 0.56, t))})`
      : `rgba(255, 255, 255, ${f(lerp(0.46, 0.44, t))})`
  }

  const panelShadowRgb = isLight ? '15, 23, 42' : '0, 0, 0'
  const panelGlowRgb = tintActive ? tintRgb : '255, 255, 255'
  const panelShadow = [
    `0 24px 68px rgba(${panelShadowRgb}, ${f(isLight ? lerp(0.16, 0.15, clarity) : lerp(0.76, 0.34, clarity))})`,
    `0 4px 14px rgba(${panelShadowRgb}, ${f(isLight ? 0.07 : 0.24)})`,
    ...(isLight
      ? [
          `0 0 0 1px rgba(15, 23, 42, ${f(lerp(0.1, 0.12, clarity))})`,
          `inset 0 1.5px 1px rgba(255, 255, 255, 0.98)`,
          `inset 0 -1px 1.5px rgba(15, 23, 42, 0.06)`,
          `inset 1px 0 1px rgba(255, 255, 255, 0.84)`
        ]
      : [
          `inset 0 1px 0.8px rgba(255, 255, 255, ${f(lerp(0.16, 0.82, clarity))})`,
          `inset 0 -1px 1.2px rgba(255, 255, 255, ${f(lerp(0.04, 0.32, clarity))})`,
          `inset 1px 0 1.2px rgba(255, 255, 255, ${f(lerp(0.05, 0.36, clarity))})`,
          `inset -1px 0 1.2px rgba(255, 255, 255, ${f(lerp(0.03, 0.2, clarity))})`
        ]),
    `inset 0 0 24px rgba(${panelGlowRgb}, ${f(tintActive ? lerp(0.08, 0.16, clarity) : lerp(0, 0.06, clarity))})`
  ].join(', ')

  const borderColor = tintActive
    ? `rgba(${tintRgb}, ${f(lerp(0.32, 0.52, clarity))})`
    : isLight
      ? `rgba(15, 23, 42, ${f(lerp(0.11, 0.15, clarity))})`
      : `rgba(255, 255, 255, ${f(s.borderAlpha)})`
  const borderHoverColor = tintActive
    ? `rgba(${tintRgb}, ${f(lerp(0.48, 0.7, clarity))})`
    : isLight
      ? `rgba(15, 23, 42, ${f(lerp(0.2, 0.24, clarity))})`
      : `rgba(255, 255, 255, ${f(s.borderHoverAlpha)})`
  const panelBorderColor = tintActive
    ? `rgba(${tintRgb}, ${f(lerp(0.28, 0.46, clarity))})`
    : isLight
      ? `rgba(15, 23, 42, ${f(lerp(0.1, 0.14, clarity))})`
      : `rgba(255, 255, 255, ${f(lerp(0.14, 0.3, clarity))})`

  const vars: Record<string, string> = {
    '--btn-bg': buildCrystalBg(
      s.sheenTop,
      s.sheenUpper,
      s.sheenMid,
      s.sheenBot,
      btnBaseRgb,
      effBaseAlpha,
      mkTint(btnTintAlpha)
    ),
    '--btn-bg-hover': buildLayeredBg(
      s.hoverSheenTop,
      s.hoverSheenMid,
      s.hoverSheenBot,
      btnHoverRgb,
      effHoverAlpha,
      mkTint(hoverTintAlpha)
    ),
    '--btn-bg-active': buildLayeredBg(
      s.activeSheenTop,
      s.activeSheenMid,
      s.activeSheenBot,
      btnActiveRgb,
      effActiveAlpha,
      mkTint(hoverTintAlpha * 1.15)
    ),
    '--btn-surface-bg': buildCrystalBg(
      s.surfSheenTop,
      s.surfSheenTop * 0.18,
      s.surfSheenMid,
      s.surfSheenBot,
      surfBaseRgb,
      effSurfAlpha,
      mkTint(surfTintAlpha)
    ),
    '--btn-border': borderColor,
    '--btn-border-hover': borderHoverColor,
    '--btn-blur': blurValue,
    '--btn-blur-circle': circleBlurValue,
    '--btn-shadow': buildShadow(
      s.dropShadowAlpha,
      s.insetTopAlpha,
      s.insetBotAlpha,
      s.insetLeftAlpha,
      s.insetRightAlpha,
      s.innerGlowAlpha,
      Math.round(lerp(18, 28, clarity))
    ),
    '--btn-shadow-hover': buildShadow(
      s.dropHoverShadowAlpha,
      s.insetHoverTopAlpha,
      s.insetBotAlpha * 1.25,
      s.insetLeftAlpha * 1.25,
      s.insetRightAlpha * 1.3,
      s.innerGlowAlpha * 1.35,
      Math.round(lerp(24, 36, clarity))
    ),
    '--btn-primary-bg': primaryBg,
    '--btn-primary-fg': primaryFg,
    '--btn-primary-border': primaryBorder,
    '--btn-rim-opacity': f(s.rimOpacity, 2),
    '--glass-panel-bg': buildCrystalBg(
      s.panelSheenTop,
      s.panelSheenTop * 0.22,
      s.panelSheenMid,
      s.panelSheenBot,
      panelBaseRgb,
      effPanelAlpha,
      mkTint(panelTintAlpha)
    ),
    '--glass-panel-border': panelBorderColor,
    '--glass-panel-blur': panelBlurValue,
    '--glass-panel-shadow': panelShadow,
    '--glass-tint-rgb': tintRgb,
    '--light-card-bg': `rgba(255, 255, 255, ${f(s.panelAlpha * 0.88 + 0.045)})`,
    '--light-card-hover-bg': `rgba(255, 255, 255, ${f(s.panelAlpha * 0.74 + 0.15)})`,
    '--light-card-active-bg': `rgba(255, 255, 255, ${f(s.panelAlpha * 0.62 + 0.28)})`,
    '--light-card-border': `rgba(15, 23, 42, ${f(lerp(0.11, 0.15, clarity))})`,
    '--lg-glow-strength': f(lerp(0.28, 1.0, clarity), 2)
  }

  return vars as React.CSSProperties
}
