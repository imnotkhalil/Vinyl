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

function normalizeAlbumText(value: string | undefined): string {
  return (value ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
}

function normalizeCoverFingerprint(url: string | undefined): string {
  const raw = (url ?? '').trim()
  if (!raw) return ''
  // Normalize Apple/CDN artwork size suffixes (e.g. /800x800bb.jpg vs /600x600cc.jpg)
  return raw
    .split('?')[0]
    .replace(/\/\d+x\d+[^/]*\.(jpg|jpeg|png|webp)$/i, '/artwork')
    .toLowerCase()
}

function normalizeAlbumKey(albumId: string | undefined, title: string, artist: string): string {
  const cleanId = (albumId ?? '').trim()
  if (cleanId && cleanId !== '0' && cleanId !== 'unknown') {
    return `id:${cleanId}`
  }
  return `meta:${normalizeAlbumText(title)}::${normalizeAlbumText(artist)}`
}

function isCompilationArtist(artist: string | undefined): boolean {
  const norm = normalizeAlbumText(artist)
  return (
    !norm ||
    norm === '群星' ||
    norm === 'various artists' ||
    norm === 'various' ||
    norm === 'v.a.' ||
    norm === 'va' ||
    norm === '未知艺术家' ||
    norm === 'unknown artist'
  )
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
  const bucketsByTitleArtist = new Map<string, MutableAlbumBucket>()
  const bucketsByTitleCover = new Map<string, MutableAlbumBucket>()
  const bucketsByTitleOnly = new Map<string, MutableAlbumBucket[]>()
  let nextOrder = 0

  const registerBucketIndices = (bucket: MutableAlbumBucket): void => {
    const normTitle = normalizeAlbumText(bucket.album.title)
    const normArtist = normalizeAlbumText(bucket.album.artist)
    const coverFp = normalizeCoverFingerprint(bucket.album.coverUrl)

    if (normTitle && normArtist) {
      const taKey = `${normTitle}::${normArtist}`
      if (!bucketsByTitleArtist.has(taKey)) {
        bucketsByTitleArtist.set(taKey, bucket)
      }
    }
    if (normTitle && coverFp) {
      const tcKey = `${normTitle}::${coverFp}`
      if (!bucketsByTitleCover.has(tcKey)) {
        bucketsByTitleCover.set(tcKey, bucket)
      }
    }
    if (normTitle) {
      const list = bucketsByTitleOnly.get(normTitle)
      if (!list) {
        bucketsByTitleOnly.set(normTitle, [bucket])
      } else if (!list.includes(bucket)) {
        list.push(bucket)
      }
    }
  }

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
    const normTitle = normalizeAlbumText(seed.title)
    const normArtist = normalizeAlbumText(seed.artist)
    const coverFp = normalizeCoverFingerprint(seed.coverUrl)

    let existing = buckets.get(key)
    // Secondary dedupe: merge synthetic/mismatched album IDs (e.g. Apple library vs catalog vs am-al-*)
    if (!existing && normTitle && normArtist) {
      existing = bucketsByTitleArtist.get(`${normTitle}::${normArtist}`)
    }
    if (!existing && normTitle && coverFp) {
      existing = bucketsByTitleCover.get(`${normTitle}::${coverFp}`)
    }
    if (!existing && normTitle) {
      const candidates = bucketsByTitleOnly.get(normTitle)
      if (candidates && candidates.length === 1) {
        const only = candidates[0]
        const onlyCoverFp = normalizeCoverFingerprint(only.album.coverUrl)
        const sameCover = Boolean(coverFp && onlyCoverFp && coverFp === onlyCoverFp)
        const compilationMatch =
          isCompilationArtist(only.album.artist) || isCompilationArtist(seed.artist)
        const syntheticId = seed.id.startsWith('am-al-') || only.album.id.startsWith('am-al-')
        if (sameCover || (compilationMatch && syntheticId)) {
          existing = only
        }
      }
    }

    if (existing) {
      if (
        existing.album.id.startsWith('am-al-') &&
        seed.id &&
        !seed.id.startsWith('am-al-')
      ) {
        existing.album.id = seed.id
      }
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
      buckets.set(key, existing)
      registerBucketIndices(existing)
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
    registerBucketIndices(bucket)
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
  const uniqueBuckets = new Set<MutableAlbumBucket>(buckets.values())
  for (const bucket of uniqueBuckets) {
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
