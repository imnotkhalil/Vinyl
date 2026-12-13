import { describe, expect, it } from 'vitest'
import { buildPaletteFromPixels } from '../src/shared/palette'
import { DEFAULT_PALETTE } from '../src/shared/types'

describe('colorExtractor', () => {
  it('returns default palette for empty pixels', () => {
    expect(buildPaletteFromPixels([])).toEqual(DEFAULT_PALETTE)
  })

  it('produces valid hex colors and adaptive spine contrast for light and dark covers', () => {
    const bluePixels = Array.from({ length: 40 }, () => ({ r: 120, g: 168, b: 214 }))
    const bluePalette = buildPaletteFromPixels(bluePixels)
    expect(bluePalette.bgPrimary).toMatch(/^#[0-9a-f]{6}$/)
    expect(bluePalette.meshColors).toHaveLength(5)
    for (const c of bluePalette.meshColors) {
      expect(c).toMatch(/^#[0-9a-f]{6}$/)
    }
    expect(bluePalette.spineBg).toMatch(/^#[0-9a-f]{6}$/)
    expect(bluePalette.spineBgEnd).toMatch(/^#[0-9a-f]{6}$/)
    expect(bluePalette.vinylTint).toMatch(/^#[0-9a-f]{6}$/)
    expect(bluePalette.vinylLabelBg).toMatch(/^#[0-9a-f]{6}$/)
    expect(bluePalette.accent).toMatch(/^#[0-9a-f]{6}$/)

    const whitePixels = Array.from({ length: 40 }, () => ({ r: 238, g: 236, b: 232 }))
    const lightPalette = buildPaletteFromPixels(whitePixels)
    expect(lightPalette.spineText).toContain('18, 22, 28')

    const darkPixels = Array.from({ length: 40 }, () => ({ r: 22, g: 28, b: 44 }))
    const darkPalette = buildPaletteFromPixels(darkPixels)
    expect(darkPalette.spineText).toContain('255, 255, 255')
  })
})
