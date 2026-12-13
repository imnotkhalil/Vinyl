import type { ShelfTab, Track } from './types'

export interface VinylSideInfo {
  eligible: boolean
  side: 'A' | 'B'
  splitIndex: number
  sideACount: number
  sideBCount: number
  isLastOfSideA: boolean
  isFirstOfSideB: boolean
}

export const MIN_ALBUM_TRACKS_FOR_AB_SIDE = 6

export function isUniformAlbumQueue(queue: Track[]): boolean {
  if (queue.length < MIN_ALBUM_TRACKS_FOR_AB_SIDE) return false
  const first = queue[0]
  if (!first?.albumId) return false
  for (let i = 1; i < queue.length; i++) {
    if (queue[i].albumId !== first.albumId || queue[i].source !== first.source) {
      return false
    }
  }
  return true
}

export function computeVinylSideInfo(
  queue: Track[],
  queueIndex: number,
  playbackOriginTab: ShelfTab = 'albums',
  shuffle = false
): VinylSideInfo {
  const uniform = isUniformAlbumQueue(queue)
  const eligible = uniform && !shuffle && playbackOriginTab !== 'explore'
  const splitIndex = Math.ceil(queue.length / 2)
  if (!eligible || queueIndex < 0 || queueIndex >= queue.length) {
    return {
      eligible: false,
      side: 'A',
      splitIndex,
      sideACount: queue.length,
      sideBCount: 0,
      isLastOfSideA: false,
      isFirstOfSideB: false
    }
  }
  const side: 'A' | 'B' = queueIndex < splitIndex ? 'A' : 'B'
  return {
    eligible: true,
    side,
    splitIndex,
    sideACount: splitIndex,
    sideBCount: queue.length - splitIndex,
    isLastOfSideA: queueIndex === splitIndex - 1,
    isFirstOfSideB: queueIndex === splitIndex
  }
}

export function isSideAToSideBTransition(
  queue: Track[],
  fromIndex: number,
  toIndex: number,
  playbackOriginTab: ShelfTab = 'albums',
  shuffle = false
): boolean {
  const fromInfo = computeVinylSideInfo(queue, fromIndex, playbackOriginTab, shuffle)
  if (!fromInfo.eligible) return false
  return fromInfo.side === 'A' && toIndex >= fromInfo.splitIndex
}

export function computeSleepFadeFactor(remainingSec: number, fadeWindowSec = 15): number {
  if (remainingSec <= 0) return 0
  if (remainingSec >= fadeWindowSec) return 1
  const t = remainingSec / fadeWindowSec
  // Smooth equal-power ease-out curve
  return Math.max(0, Math.min(1, t * t))
}
