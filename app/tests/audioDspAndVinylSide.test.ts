import { describe, expect, it } from 'vitest'
import {
  BUILTIN_EQ_PRESETS,
  clampEqGain,
  getBuiltinPresetGains,
  normalizeEqBands,
  resolveCrossfadeDurationSec
} from '../src/shared/audioDsp'
import { DEFAULT_AUDIO_DSP, type Track } from '../src/shared/types'
import {
  computeSleepFadeFactor,
  computeVinylSideInfo,
  isSideAToSideBTransition
} from '../src/shared/vinylSide'

function makeAlbumQueue(count: number, albumId = 'al-1989'): Track[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `tr-${i + 1}`,
    source: 'local',
    title: `Track ${i + 1}`,
    artist: 'Taylor Swift',
    albumId,
    albumTitle: '1989 (Taylor’s Version)',
    duration: 210,
    trackNo: i + 1
  }))
}

describe('audioDsp helpers', () => {
  it('normalizes and clamps 10-band EQ gains safely', () => {
    expect(clampEqGain(24)).toBe(12)
    expect(clampEqGain(-18)).toBe(-12)
    expect(clampEqGain(2.3)).toBe(2.5)
    expect(normalizeEqBands([15, -20, 1.2])).toEqual([12, -12, 1, 0, 0, 0, 0, 0, 0, 0])
    expect(BUILTIN_EQ_PRESETS.length).toBe(6)
    expect(getBuiltinPresetGains('vinyl_warm')?.length).toBe(10)
    expect(getBuiltinPresetGains('nonexistent')).toBeNull()
  })

  it('respects sequential album flow for Crossfade unless explicitly overridden', () => {
    const dsp = { ...DEFAULT_AUDIO_DSP, crossfadeEnabled: true, crossfadeDurationSec: 4, crossfadeAlbums: false }
    expect(
      resolveCrossfadeDurationSec({ dsp, isSequentialAlbum: true, isManualSkip: false })
    ).toBe(0)
    expect(
      resolveCrossfadeDurationSec({ dsp, isSequentialAlbum: false, isManualSkip: false })
    ).toBe(4)
    expect(
      resolveCrossfadeDurationSec({
        dsp: { ...dsp, crossfadeAlbums: true },
        isSequentialAlbum: true,
        isManualSkip: false
      })
    ).toBe(4)
    const manualSkipFade = resolveCrossfadeDurationSec({
      dsp,
      isSequentialAlbum: true,
      isManualSkip: true
    })
    expect(manualSkipFade).toBeGreaterThanOrEqual(0.45)
    expect(manualSkipFade).toBeLessThanOrEqual(1.2)
    expect(
      resolveCrossfadeDurationSec({
        dsp: { ...dsp, crossfadeEnabled: false },
        isSequentialAlbum: false,
        isManualSkip: false
      })
    ).toBe(0)
  })
})

describe('vinylSide & sleep timer fade helpers', () => {
  it('splits >= 6 track uniform album queues into Side A and Side B cleanly', () => {
    const queue = makeAlbumQueue(10)
    const sideA = computeVinylSideInfo(queue, 4, 'albums', false)
    expect(sideA.eligible).toBe(true)
    expect(sideA.side).toBe('A')
    expect(sideA.splitIndex).toBe(5)
    expect(sideA.isLastOfSideA).toBe(true)

    const sideB = computeVinylSideInfo(queue, 5, 'albums', false)
    expect(sideB.eligible).toBe(true)
    expect(sideB.side).toBe('B')
    expect(sideB.isFirstOfSideB).toBe(true)

    expect(isSideAToSideBTransition(queue, 4, 5, 'albums', false)).toBe(true)
    expect(isSideAToSideBTransition(queue, 3, 4, 'albums', false)).toBe(false)
    expect(isSideAToSideBTransition(queue, 4, 5, 'albums', true)).toBe(false)

    // Short EPs (<6 tracks) or mixed playlists are ineligible
    expect(computeVinylSideInfo(makeAlbumQueue(4), 1, 'albums', false).eligible).toBe(false)
    const mixed = [...makeAlbumQueue(4, 'al-a'), ...makeAlbumQueue(4, 'al-b')]
    expect(computeVinylSideInfo(mixed, 3, 'playlists', false).eligible).toBe(false)
  })

  it('computes smooth monotonic sleep fade multiplier over the final 15 seconds', () => {
    expect(computeSleepFadeFactor(30, 15)).toBe(1)
    expect(computeSleepFadeFactor(15, 15)).toBe(1)
    expect(computeSleepFadeFactor(0, 15)).toBe(0)
    const f10 = computeSleepFadeFactor(10, 15)
    const f5 = computeSleepFadeFactor(5, 15)
    expect(f10).toBeLessThan(1)
    expect(f5).toBeLessThan(f10)
    expect(f5).toBeGreaterThan(0)
  })
})
