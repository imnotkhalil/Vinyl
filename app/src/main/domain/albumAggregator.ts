import type { Album, AlbumShelfResult, MusicSource, Track } from '../../shared/types'

export const MAX_DEFAULT_SHELF_ALBUMS = 30

export interface AlbumAggregationInput {
  source: MusicSource
  /** Explicitly collected/saved albums from the platform (no artificial priority boost) */
  collectedAlbums: Album[]
  /** Liked / collected tracks (grouped into albums and merged with collectedAlbums) */
  likedTracks: Track[]
  /** Optional combined play count lookup (platform playCount + local SQLite playCount) */
  playCountMap: Map<string, number>
  /** Maximum visible albums before collapsing behind expand icon (default: 30) */
  maxDefaultCount?: number
}

function normalizeAlbumKey(albumId: string | undefined, title: string, artist: string): string {
  const cleanId = (albumId ?? '').trim()
  if (cleanId && cleanId !== '0' && cleanId !== 'unknown') {
    return `id:${cleanId}`
  }
  return `meta:${title.trim().toLowerCase()}::${artist.trim().toLowerCase()}`
}

interface MutableAlbumBucket {
  key: string
  album: Album
  trackMap: Map<string, Track>
  orderIndex: number
}

/**
 * Merges explicitly collected albums with albums derived from liked tracks.
 * Rules confirmed with user:
 * 1. Merge & deduplicate without prioritizing explicitly collected albums.
 * 2. Rank descending by sum of play counts of collected/liked tracks in each album.
 * 3. Show at most 30 albums by default; hide the remainder behind an expand trigger.
 */
export function buildRankedAlbumShelf(input: AlbumAggregationInput): AlbumShelfResult {
  const maxDefaultCount = input.maxDefaultCount ?? MAX_DEFAULT_SHELF_ALBUMS
  const buckets = new Map<string, MutableAlbumBucket>()
  let nextOrder = 0

  const getOrCreateBucket = (seed: {
    id: string
    title: string
    artist: string
    coverUrl?: string
    year?: number
    genre?: string
    trackCount?: number
    isExplicitlyCollected?: boolean
    extra?: Record<string, string>
  }): MutableAlbumBucket => {
    const key = normalizeAlbumKey(seed.id, seed.title, seed.artist)
    const existing = buckets.get(key)
    if (existing) {
      if (!existing.album.coverUrl && seed.coverUrl) existing.album.coverUrl = seed.coverUrl
      if (!existing.album.year && seed.year) existing.album.year = seed.year
      if (!existing.album.genre && seed.genre) existing.album.genre = seed.genre
      if (seed.isExplicitlyCollected) existing.album.isExplicitlyCollected = true
      if (seed.trackCount && seed.trackCount > existing.album.trackCount) {
        existing.album.trackCount = seed.trackCount
      }
      if (seed.extra) {
        existing.album.extra = { ...(existing.album.extra ?? {}), ...seed.extra }
      }
      return existing
    }

    const bucket: MutableAlbumBucket = {
      key,
      orderIndex: nextOrder++,
      trackMap: new Map(),
      album: {
        id: seed.id || key,
        source: input.source,
        title: seed.title || '未知专辑',
        artist: seed.artist || '未知艺术家',
        coverUrl: seed.coverUrl,
        year: seed.year,
        genre: seed.genre,
        trackCount: seed.trackCount ?? 0,
        totalPlayCount: 0,
        collectedTrackCount: 0,
        isExplicitlyCollected: Boolean(seed.isExplicitlyCollected),
        tracks: [],
        extra: seed.extra
      }
    }
    buckets.set(key, bucket)
    return bucket
  }

  for (const col of input.collectedAlbums) {
    const bucket = getOrCreateBucket({
      id: col.id,
      title: col.title,
      artist: col.artist,
      coverUrl: col.coverUrl,
      year: col.year,
      genre: col.genre,
      trackCount: col.trackCount,
      isExplicitlyCollected: true,
      extra: col.extra
    })
    if (col.tracks) {
      for (const t of col.tracks) {
        bucket.trackMap.set(t.id, t)
      }
    }
  }

  for (const track of input.likedTracks) {
    const bucket = getOrCreateBucket({
      id: track.albumId,
      title: track.albumTitle,
      artist: track.artist,
      coverUrl: track.coverUrl,
      year: track.year,
      genre: track.genre,
      trackCount: 1
    })
    bucket.trackMap.set(track.id, track)
  }

  const rankedBuckets: MutableAlbumBucket[] = []
  for (const bucket of buckets.values()) {
    const tracks = Array.from(bucket.trackMap.values()).sort((a, b) => {
      const noDiff = (a.trackNo ?? 9999) - (b.trackNo ?? 9999)
      if (noDiff !== 0) return noDiff
      return a.title.localeCompare(b.title)
    })

    let totalPlayCount = 0
    for (const track of tracks) {
      const fromId = input.playCountMap.get(track.id) ?? 0
      const fromSongId = track.extra?.songId ? (input.playCountMap.get(track.extra.songId) ?? 0) : 0
      const fromMap = Math.max(fromId, fromSongId)
      const inlineCount = track.playCount ?? 0
      const effective = Math.max(fromMap, inlineCount)
      track.playCount = effective
      totalPlayCount += effective
      if (!bucket.album.year && track.year && track.year >= 1900 && track.year <= 2100) {
        bucket.album.year = track.year
      }
    }

    bucket.album.tracks = tracks
    bucket.album.collectedTrackCount = tracks.length
    bucket.album.trackCount = Math.max(bucket.album.trackCount, tracks.length)
    bucket.album.totalPlayCount = totalPlayCount
    rankedBuckets.push(bucket)
  }

  // Strictly rank by totalPlayCount descending (no boost for explicit collection)
  rankedBuckets.sort((a, b) => {
    if (b.album.totalPlayCount !== a.album.totalPlayCount) {
      return b.album.totalPlayCount - a.album.totalPlayCount
    }
    if (b.album.collectedTrackCount !== a.album.collectedTrackCount) {
      return b.album.collectedTrackCount - a.album.collectedTrackCount
    }
    return a.orderIndex - b.orderIndex
  })

  const sortedAlbums = rankedBuckets.map((b) => b.album)
  const visibleAlbums = sortedAlbums.slice(0, maxDefaultCount)
  const hiddenAlbums = sortedAlbums.slice(maxDefaultCount)

  return {
    source: input.source,
    visibleAlbums,
    hiddenAlbums,
    totalCount: sortedAlbums.length,
    maxDefaultCount
  }
}
