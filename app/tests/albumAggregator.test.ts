import { describe, expect, it } from 'vitest'
import { buildRankedAlbumShelf, MAX_DEFAULT_SHELF_ALBUMS } from '../src/main/domain/albumAggregator'
import type { Album, Track } from '../src/shared/types'

function makeTrack(id: string, albumId: string, albumTitle: string, artist = 'Artist'): Track {
  return {
    id,
    source: 'netease',
    title: `Song ${id}`,
    artist,
    albumId,
    albumTitle,
    duration: 200
  }
}

describe('buildRankedAlbumShelf', () => {
  it('merges collected albums and liked tracks without boosting collected albums over higher play counts', () => {
    const collectedAlbums: Album[] = [
      {
        id: 'al-collected',
        source: 'netease',
        title: 'Explicitly Collected Album',
        artist: 'Singer A',
        trackCount: 10,
        totalPlayCount: 0,
        collectedTrackCount: 0,
        isExplicitlyCollected: true
      }
    ]

    const likedTracks: Track[] = [
      makeTrack('t1', 'al-liked-only', 'Liked Only Album', 'Singer B'),
      makeTrack('t2', 'al-liked-only', 'Liked Only Album', 'Singer B'),
      makeTrack('t3', 'al-collected', 'Explicitly Collected Album', 'Singer A')
    ]

    const playCountMap = new Map<string, number>([
      ['t1', 30],
      ['t2', 25], // sum = 55
      ['t3', 10] // sum = 10
    ])

    const result = buildRankedAlbumShelf({
      source: 'netease',
      collectedAlbums,
      likedTracks,
      playCountMap
    })

    expect(result.totalCount).toBe(2)
    expect(result.visibleAlbums[0].id).toBe('al-liked-only')
    expect(result.visibleAlbums[0].totalPlayCount).toBe(55)
    expect(result.visibleAlbums[1].id).toBe('al-collected')
    expect(result.visibleAlbums[1].totalPlayCount).toBe(10)
    expect(result.visibleAlbums[1].isExplicitlyCollected).toBe(true)
  })

  it('caps default visible albums at 30 and puts the remainder into hiddenAlbums', () => {
    const likedTracks: Track[] = []
    const playCountMap = new Map<string, number>()

    for (let i = 1; i <= 42; i++) {
      const trackId = `track-${i}`
      likedTracks.push(makeTrack(trackId, `album-${i}`, `Album ${i}`))
      playCountMap.set(trackId, i * 3)
    }

    const result = buildRankedAlbumShelf({
      source: 'qq',
      collectedAlbums: [],
      likedTracks,
      playCountMap
    })

    expect(result.maxDefaultCount).toBe(MAX_DEFAULT_SHELF_ALBUMS)
    expect(result.totalCount).toBe(42)
    expect(result.visibleAlbums).toHaveLength(30)
    expect(result.hiddenAlbums).toHaveLength(12)
    // Highest play count (album-42: 126) should be first
    expect(result.visibleAlbums[0].id).toBe('album-42')
    expect(result.visibleAlbums[0].totalPlayCount).toBe(126)
    // 31st highest (album-12: 36) should be first in hiddenAlbums
    expect(result.hiddenAlbums[0].id).toBe('album-12')
  })

  it('deduplicates Apple Music collected albums against synthetic track-derived album IDs and compilations', () => {
    const collectedAlbums: Album[] = [
      {
        id: '1440857781',
        source: 'apple',
        title: '陶喆同名专辑',
        artist: '陶喆',
        coverUrl: 'https://is1-ssl.mzstatic.com/image/thumb/Music124/v4/aa/bb/cc/800x800bb.jpg',
        trackCount: 15,
        totalPlayCount: 0,
        collectedTrackCount: 0,
        isExplicitlyCollected: true
      },
      {
        id: '1440999001',
        source: 'apple',
        title: 'The Very Best of Jazz',
        artist: '群星',
        coverUrl: 'https://is1-ssl.mzstatic.com/image/thumb/Music125/v4/dd/ee/ff/800x800bb.jpg',
        trackCount: 50,
        totalPlayCount: 0,
        collectedTrackCount: 0,
        isExplicitlyCollected: true
      }
    ]

    const likedTracks: Track[] = [
      {
        id: 'i.song1',
        source: 'apple',
        title: '流沙',
        artist: '陶喆',
        albumId: 'am-al-陶喆同名专辑',
        albumTitle: '陶喆同名专辑',
        coverUrl: 'https://is1-ssl.mzstatic.com/image/thumb/Music124/v4/aa/bb/cc/600x600bb.jpg',
        duration: 240
      },
      {
        id: 'i.song2',
        source: 'apple',
        title: 'Cheek to Cheek',
        artist: 'LOUIS ARMSTRONG & Ella Fitzgerald',
        albumId: 'am-al-The Very Best of Jazz',
        albumTitle: 'The Very Best of Jazz',
        coverUrl: 'https://is1-ssl.mzstatic.com/image/thumb/Music125/v4/dd/ee/ff/600x600bb.jpg',
        duration: 310
      }
    ]

    const result = buildRankedAlbumShelf({
      source: 'apple',
      collectedAlbums,
      likedTracks,
      playCountMap: new Map()
    })

    expect(result.totalCount).toBe(2)
    expect(result.visibleAlbums.map((a) => a.id)).toEqual(['1440857781', '1440999001'])
    expect(result.visibleAlbums[0].collectedTrackCount).toBe(1)
    expect(result.visibleAlbums[1].collectedTrackCount).toBe(1)
  })
})
