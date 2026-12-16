import { getAppleMusicToken } from '../domain/appleMotionCover'
import { buildRankedAlbumShelf } from '../domain/albumAggregator'
import {
  analyzeTasteProfile,
  dedupeTracks,
  getTodayDateLabel,
  seededShuffle,
  trackDedupKey
} from '../domain/exploreTaste'
import { streamProxy } from '../protocol/streamProxy'
import type {
  Album,
  AlbumShelfResult,
  ArtistDetail,
  ArtistSummary,
  AudioQuality,
  AuthStatus,
  AuthUserProfile,
  ExploreFeed,
  LyricResult,
  Playlist,
  QrLoginSession,
  QrPollResult,
  SearchResult,
  StreamResolution,
  Track
} from '../../shared/types'
import { fetchLrclibLyrics } from './sharedLyrics'
import type { OnlineMusicProvider, ProviderContext } from './types'
import { openWebLoginWindow } from './webLoginFallback'

const APPLE_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36'

function formatAppleArtwork(url?: string, size = 800): string | undefined {
  if (!url) return undefined
  return url
    .replace('{w}', String(size))
    .replace('{h}', String(size))
    .replace('{f}', 'jpg')
}

function extractMediaUserToken(cookieHeader: string): string {
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=')
    if (idx <= 0) continue
    const k = part.slice(0, idx).trim()
    if (k === 'media-user-token') {
      const raw = part.slice(idx + 1).trim()
      try {
        return decodeURIComponent(raw)
      } catch {
        return raw
      }
    }
  }
  return ''
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function mapAppleTrack(raw: any, fallbackAlbum?: Partial<Album>): Track {
  const attr = raw?.attributes ?? {}
  const previewUrl = Array.isArray(attr.previews) && attr.previews[0]?.url
    ? String(attr.previews[0].url)
    : ''
  const year = attr.releaseDate
    ? Number.parseInt(String(attr.releaseDate).slice(0, 4), 10) || undefined
    : fallbackAlbum?.year
  const catalogId = String(attr.playParams?.catalogId ?? raw?.id ?? '')
  return {
    id: String(raw?.id ?? catalogId ?? Math.random()),
    source: 'apple',
    title: String(attr.name ?? 'Unknown Track'),
    artist: String(attr.artistName ?? fallbackAlbum?.artist ?? 'Unknown Artist'),
    albumId: String(
      fallbackAlbum?.id ??
        attr.playParams?.purchasedId ??
        raw?.relationships?.albums?.data?.[0]?.id ??
        `am-al-${attr.albumName || raw?.id}`
    ),
    albumTitle: String(attr.albumName ?? fallbackAlbum?.title ?? '未知专辑'),
    trackNo: attr.trackNumber ? Number(attr.trackNumber) : undefined,
    year,
    genre: Array.isArray(attr.genreNames) ? String(attr.genreNames[0] ?? '') : undefined,
    duration: Number(attr.durationInMillis ?? 0) / 1000,
    coverUrl: formatAppleArtwork(attr.artwork?.url, 800) ?? fallbackAlbum?.coverUrl,
    liked: false,
    extra: {
      previewUrl,
      catalogId
    }
  }
}

export class AppleMusicProvider implements OnlineMusicProvider {
  readonly source = 'apple' as const
  private readonly ctx: ProviderContext
  private storefront = 'cn'

  constructor(ctx: ProviderContext) {
    this.ctx = ctx
  }

  private getCred() {
    return this.ctx.vault.get('apple')
  }

  private getUserToken(): string {
    const cred = this.getCred()
    if (!cred) return ''
    return cred.token || extractMediaUserToken(cred.cookie ?? '')
  }

  private storefrontResolved = false

  async ensureStorefront(): Promise<string> {
    if (this.storefrontResolved) return this.storefront
    const userToken = this.getUserToken()
    if (!userToken) return this.storefront
    try {
      const json = await this.ampGet('/v1/me/storefront', true)
      const id = json?.data?.[0]?.id
      if (typeof id === 'string' && /^[a-z]{2}$/i.test(id)) {
        this.storefront = id.toLowerCase()
        this.storefrontResolved = true
      }
    } catch {
      // keep default storefront
    }
    return this.storefront
  }

  async getPlaybackTokens(): Promise<{
    developerToken: string
    musicUserToken: string
    storefront: string
  } | null> {
    const musicUserToken = this.getUserToken()
    if (!musicUserToken) return null
    const developerToken = await getAppleMusicToken(this.ctx.cache)
    if (!developerToken) return null
    const storefront = await this.ensureStorefront()
    return { developerToken, musicUserToken, storefront }
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private async ampGet(path: string, requireUser = false, userTokenOverride?: string): Promise<any> {
    const devToken = await getAppleMusicToken(this.ctx.cache)
    if (!devToken) return null
    const userToken = userTokenOverride ?? this.getUserToken()
    if (requireUser && !userToken) return null

    const headers: Record<string, string> = {
      Authorization: `Bearer ${devToken}`,
      Origin: 'https://music.apple.com',
      Referer: 'https://music.apple.com/',
      'User-Agent': APPLE_UA,
      Accept: 'application/json'
    }
    if (userToken) {
      headers['Music-User-Token'] = userToken
    }
    const url = path.startsWith('http') ? path : `https://amp-api.music.apple.com${path}`
    const res = await fetch(url, { headers })
    if (!res.ok) return null
    return res.json().catch(() => null)
  }

  async getAuthStatus(): Promise<AuthStatus> {
    const cred = this.getCred()
    if (!cred?.token && !cred?.cookie) {
      return { source: 'apple', loggedIn: false }
    }
    return {
      source: 'apple',
      loggedIn: true,
      profile: cred.profile,
      loginMethod: cred.loginMethod,
      updatedAt: cred.updatedAt
    }
  }

  async startQrLogin(): Promise<QrLoginSession> {
    throw new Error('Apple Music 需通过 Apple ID 认证，请点击下方「官方窗口登录」')
  }

  async pollQrLogin(): Promise<QrPollResult> {
    return { status: 'error', message: '请使用官方窗口登录 Apple Music' }
  }

  async openWebLoginFallback(): Promise<AuthStatus> {
    const captured = await openWebLoginWindow({
      source: 'apple',
      title: 'Apple Music 官方登录',
      url: 'https://music.apple.com/',
      cookieDomains: ['music.apple.com', '.apple.com', '.music.apple.com'],
      isAuthenticated: (map) => Boolean(map.get('media-user-token')),
      parent: this.ctx.getMainWindow()
    })

    const mediaUserToken =
      captured.cookieMap.get('media-user-token') || extractMediaUserToken(captured.cookieHeader)
    const sfJson = await this.ampGet('/v1/me/storefront', true, mediaUserToken)
    const detectedSf = sfJson?.data?.[0]?.id
    if (typeof detectedSf === 'string' && detectedSf) {
      this.storefront = detectedSf
    }
    const sfName = sfJson?.data?.[0]?.attributes?.name
    const profile: AuthUserProfile = {
      userId: `apple-${this.storefront}`,
      nickname: sfName ? `Apple Music (${sfName})` : 'Apple Music 会员'
    }
    const now = Date.now()
    this.ctx.vault.set({
      source: 'apple',
      cookie: captured.cookieHeader,
      token: mediaUserToken,
      profile,
      loginMethod: 'web-fallback',
      updatedAt: now
    })
    this.ctx.emitLibraryChanged('apple')
    return {
      source: 'apple',
      loggedIn: true,
      profile,
      loginMethod: 'web-fallback',
      updatedAt: now
    }
  }

  async logout(): Promise<void> {
    this.ctx.vault.delete('apple')
    this.ctx.emitLibraryChanged('apple')
  }

  async getPlaylists(): Promise<Playlist[]> {
    const json = await this.ampGet('/v1/me/library/playlists?limit=100', true)
    const data = Array.isArray(json?.data) ? json.data : []
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return data.map((p: any) => ({
      id: String(p.id),
      source: 'apple' as const,
      title: String(p.attributes?.name ?? '未命名歌单'),
      creator: 'Apple Music',
      coverUrl: formatAppleArtwork(p.attributes?.artwork?.url, 600),
      trackCount: 0,
      isLikedPlaylist: false,
      canEdit: false
    }))
  }

  async getPlaylistTracks(playlistId: string): Promise<Track[]> {
    const json = await this.ampGet(
      `/v1/me/library/playlists/${encodeURIComponent(playlistId)}/tracks?limit=100`,
      true
    )
    const data = Array.isArray(json?.data) ? json.data : []
    const localCounts = this.ctx.db.getPlayCountMap('apple')
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return data.map((raw: any) => {
      const t = mapAppleTrack(raw)
      t.playCount = localCounts.get(t.id) ?? 0
      return t
    })
  }

  async getAlbumShelf(): Promise<AlbumShelfResult> {
    const json = await this.ampGet('/v1/me/library/albums?limit=100', true)
    const data = Array.isArray(json?.data) ? json.data : []
    const collectedAlbums: Album[] = data.map(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (al: any) => ({
        id: String(al.id),
        source: 'apple' as const,
        title: String(al.attributes?.name ?? '未知专辑'),
        artist: String(al.attributes?.artistName ?? '未知艺术家'),
        coverUrl: formatAppleArtwork(al.attributes?.artwork?.url, 800),
        year: al.attributes?.releaseDate
          ? Number.parseInt(String(al.attributes.releaseDate).slice(0, 4), 10) || undefined
          : undefined,
        genre: Array.isArray(al.attributes?.genreNames)
          ? String(al.attributes.genreNames[0] ?? '')
          : undefined,
        trackCount: Number(al.attributes?.trackCount ?? 0),
        totalPlayCount: 0,
        collectedTrackCount: Number(al.attributes?.trackCount ?? 0),
        isExplicitlyCollected: true
      })
    )

    return buildRankedAlbumShelf({
      source: 'apple',
      collectedAlbums,
      likedTracks: [],
      playCountMap: this.ctx.db.getPlayCountMap('apple')
    })
  }

  async getAlbumDetail(albumId: string, hintAlbum?: Album): Promise<Album | null> {
    const isLibraryId = albumId.startsWith('l.')
    const endpoint = isLibraryId
      ? `/v1/me/library/albums/${encodeURIComponent(albumId)}?include=tracks`
      : `/v1/catalog/${this.storefront}/albums/${encodeURIComponent(albumId)}`
    const json = await this.ampGet(endpoint, isLibraryId)
    const al = json?.data?.[0]
    if (!al) return hintAlbum ?? null
    const attr = al.attributes ?? {}
    const coverUrl = formatAppleArtwork(attr.artwork?.url, 800) ?? hintAlbum?.coverUrl
    const year = attr.releaseDate
      ? Number.parseInt(String(attr.releaseDate).slice(0, 4), 10) || undefined
      : hintAlbum?.year
    const base: Partial<Album> = {
      id: String(al.id),
      title: String(attr.name ?? hintAlbum?.title ?? '未知专辑'),
      artist: String(attr.artistName ?? hintAlbum?.artist ?? '未知艺术家'),
      coverUrl,
      year
    }
    const localCounts = this.ctx.db.getPlayCountMap('apple')
    const rawTracks = Array.isArray(al.relationships?.tracks?.data)
      ? al.relationships.tracks.data
      : []
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const tracks: Track[] = rawTracks.map((raw: any) => {
      const t = mapAppleTrack(raw, base)
      t.playCount = localCounts.get(t.id) ?? 0
      return t
    })
    return {
      id: String(al.id),
      source: 'apple',
      title: base.title!,
      artist: base.artist!,
      coverUrl,
      year,
      genre: Array.isArray(attr.genreNames) ? String(attr.genreNames[0] ?? '') : hintAlbum?.genre,
      trackCount: tracks.length,
      totalPlayCount: tracks.reduce((s, t) => s + (t.playCount ?? 0), 0),
      collectedTrackCount: tracks.length,
      isExplicitlyCollected: hintAlbum?.isExplicitlyCollected,
      tracks
    }
  }

  async search(keyword: string): Promise<SearchResult> {
    const q = keyword.trim()
    if (!q) return { source: 'apple', keyword: q, tracks: [], albums: [], artists: [] }
    const json = await this.ampGet(
      `/v1/catalog/${this.storefront}/search?term=${encodeURIComponent(q)}&types=songs,albums,artists&limit=20`,
      false
    )
    const results = json?.results ?? {}
    const tracks: Track[] = (Array.isArray(results.songs?.data) ? results.songs.data : []).map(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (s: any) => mapAppleTrack(s)
    )
    const albums: Album[] = (Array.isArray(results.albums?.data) ? results.albums.data : []).map(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (al: any) => ({
        id: String(al.id),
        source: 'apple' as const,
        title: String(al.attributes?.name ?? '未知专辑'),
        artist: String(al.attributes?.artistName ?? ''),
        coverUrl: formatAppleArtwork(al.attributes?.artwork?.url, 800),
        year: al.attributes?.releaseDate
          ? Number.parseInt(String(al.attributes.releaseDate).slice(0, 4), 10) || undefined
          : undefined,
        trackCount: Number(al.attributes?.trackCount ?? 0),
        totalPlayCount: 0,
        collectedTrackCount: 0
      })
    )
    const artists: ArtistSummary[] = (
      Array.isArray(results.artists?.data) ? results.artists.data : []
    ).map(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (ar: any) => ({
        id: String(ar.id),
        source: 'apple' as const,
        name: String(ar.attributes?.name ?? ''),
        avatarUrl: formatAppleArtwork(ar.attributes?.artwork?.url, 400),
        albumCount: 0
      })
    )
    return { source: 'apple', keyword: q, tracks, albums, artists }
  }

  async resolveStreamUrl(track: Track, requestedQuality: AudioQuality): Promise<StreamResolution> {
    let previewUrl = track.extra?.previewUrl || ''
    const catalogId = track.extra?.catalogId || (!track.id.startsWith('i.') ? track.id : '')
    if (!previewUrl && catalogId) {
      const json = await this.ampGet(
        `/v1/catalog/${this.storefront}/songs/${encodeURIComponent(catalogId)}`,
        false
      )
      const p = json?.data?.[0]?.attributes?.previews?.[0]?.url
      if (p) previewUrl = String(p)
    }
    if (previewUrl) {
      const proxyUrl = streamProxy.register(previewUrl, { 'User-Agent': APPLE_UA }, 'audio/mp4')
      return {
        url: proxyUrl,
        actualQuality: 'high',
        requestedQuality,
        format: 'm4a',
        isPreviewOnly: true,
        notice: '当前播放 Apple Music 官方预览片段（已登录 QQ/网易云/本地曲库时会自动匹配完整版）'
      }
    }
    return {
      url: '',
      actualQuality: requestedQuality,
      requestedQuality,
      notice: 'Apple Music 完整流受 FairPlay DRM 保护，未找到该曲目的公开预览音频'
    }
  }

  async getLyrics(track: Track): Promise<LyricResult> {
    return fetchLrclibLyrics(track)
  }

  async getArtistDetail(artistName: string): Promise<ArtistDetail | null> {
    const res = await this.search(artistName)
    const ar = res.artists?.[0]
    if (!ar && res.tracks.length === 0) return null
    return {
      id: ar?.id ?? `am-ar-${artistName}`,
      source: 'apple',
      name: ar?.name ?? artistName,
      avatarUrl: ar?.avatarUrl,
      bio: '',
      hotTracks: res.tracks,
      albums: res.albums
    }
  }

  async getExploreFeed(refreshSeed = 0): Promise<ExploreFeed> {
    const json = await this.ampGet(
      `/v1/catalog/${this.storefront}/charts?types=songs&limit=30`,
      false
    )
    const chartSongs: Track[] = (
      Array.isArray(json?.results?.songs?.[0]?.data) ? json.results.songs[0].data : []
    ).map(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (s: any) => mapAppleTrack(s)
    )
    const pool = dedupeTracks(chartSongs)
    const dateLabel = getTodayDateLabel()
    const seed = `apple-${dateLabel}-${refreshSeed}`
    const daily30 = seededShuffle(pool, `${seed}-daily`).slice(0, 30)
    const guessYouLike = seededShuffle(pool, `${seed}-guess`).slice(0, 12)
    const used = new Set(daily30.map(trackDedupKey))
    return {
      source: 'apple',
      dateLabel,
      tasteProfile: analyzeTasteProfile(pool, this.ctx.db.getPlayCountMap('apple')),
      daily30,
      guessYouLike,
      top30Days: chartSongs.slice(0, 30),
      similarTracks: seededShuffle(
        pool.filter((t) => !used.has(trackDedupKey(t))),
        `${seed}-sim`
      ).slice(0, 15),
      similarPlaylists: [],
      generatedAt: Date.now()
    }
  }
}
