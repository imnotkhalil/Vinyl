import { LIKED_PLAYLIST_COVER_URL } from '../../shared/likedCover'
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
import { buildRankedAlbumShelf } from '../domain/albumAggregator'
import {
  analyzeTasteProfile,
  dedupeTracks,
  getTodayDateLabel,
  seededShuffle,
  trackDedupKey
} from '../domain/exploreTaste'
import { streamProxy } from '../protocol/streamProxy'
import { fetchLrclibLyrics } from './sharedLyrics'
import type { OnlineMusicProvider, ProviderContext } from './types'
import { openWebLoginWindow } from './webLoginFallback'

const SPOTIFY_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36'

function parseSpDc(cookieHeader: string): string {
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=')
    if (idx <= 0) continue
    if (part.slice(0, idx).trim() === 'sp_dc') {
      return part.slice(idx + 1).trim()
    }
  }
  return ''
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function mapSpotifyTrack(raw: any, fallbackAlbum?: Partial<Album>): Track {
  const album = raw?.album ?? {}
  const artists = Array.isArray(raw?.artists)
    ? raw.artists.map((a: { name?: string }) => String(a?.name ?? '')).filter(Boolean)
    : []
  const coverUrl =
    album?.images?.[0]?.url ??
    album?.images?.[1]?.url ??
    fallbackAlbum?.coverUrl ??
    undefined
  const releaseYear = album?.release_date
    ? Number.parseInt(String(album.release_date).slice(0, 4), 10) || undefined
    : fallbackAlbum?.year
  return {
    id: String(raw?.id ?? raw?.uri ?? Math.random()),
    source: 'spotify',
    title: String(raw?.name ?? 'Unknown Track'),
    artist: artists.join(' / ') || fallbackAlbum?.artist || 'Unknown Artist',
    albumId: String(album?.id ?? fallbackAlbum?.id ?? `sp-al-${raw?.id ?? 'unknown'}`),
    albumTitle: String(album?.name ?? fallbackAlbum?.title ?? '未知专辑'),
    trackNo: raw?.track_number ? Number(raw.track_number) : undefined,
    year: releaseYear,
    duration: Number(raw?.duration_ms ?? 0) / 1000,
    coverUrl,
    liked: false,
    extra: {
      previewUrl: raw?.preview_url ? String(raw.preview_url) : '',
      uri: raw?.uri ? String(raw.uri) : '',
      artistId: raw?.artists?.[0]?.id ? String(raw.artists[0].id) : ''
    }
  }
}

export class SpotifyProvider implements OnlineMusicProvider {
  readonly source = 'spotify' as const
  private readonly ctx: ProviderContext
  private cachedAccessToken: { token: string; expiresAt: number } | null = null
  private likedTrackIds = new Set<string>()

  constructor(ctx: ProviderContext) {
    this.ctx = ctx
  }

  private getCred() {
    return this.ctx.vault.get('spotify')
  }

  private async getAccessToken(cookieOverride?: string): Promise<string | null> {
    const now = Date.now()
    if (!cookieOverride && this.cachedAccessToken && now < this.cachedAccessToken.expiresAt - 30_000) {
      return this.cachedAccessToken.token
    }
    const cred = this.getCred()
    const cookie = cookieOverride ?? cred?.cookie ?? ''
    const spDc = parseSpDc(cookie)
    if (!spDc) {
      if (!cookieOverride && cred?.token) return cred.token
      return null
    }

    try {
      const res = await fetch(
        'https://open.spotify.com/get_access_token?reason=transport&productType=web_player',
        {
          headers: {
            'User-Agent': SPOTIFY_UA,
            Cookie: `sp_dc=${spDc}`,
            Accept: 'application/json'
          }
        }
      )
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const json = (await res.json().catch(() => null)) as any
      if (json?.accessToken && !json?.isAnonymous) {
        const expiresAt = Number(json.accessTokenExpirationTimestampMs ?? now + 45 * 60_000)
        this.cachedAccessToken = { token: String(json.accessToken), expiresAt }
        return this.cachedAccessToken.token
      }
    } catch {
      // ignore
    }
    return !cookieOverride && cred?.token ? cred.token : null
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private async apiGet(path: string, tokenOverride?: string): Promise<any> {
    const token = tokenOverride ?? (await this.getAccessToken())
    if (!token) return null
    const url = path.startsWith('http') ? path : `https://api.spotify.com/v1${path}`
    const res = await fetch(url, {
      headers: {
        Authorization: `Bearer ${token}`,
        'User-Agent': SPOTIFY_UA,
        Accept: 'application/json'
      }
    })
    if (res.status === 401 && !tokenOverride) {
      this.cachedAccessToken = null
    }
    if (!res.ok) return null
    return res.json().catch(() => null)
  }

  async getAuthStatus(): Promise<AuthStatus> {
    const cred = this.getCred()
    if (!cred?.cookie && !cred?.token) {
      return { source: 'spotify', loggedIn: false }
    }
    return {
      source: 'spotify',
      loggedIn: true,
      profile: cred.profile,
      loginMethod: cred.loginMethod,
      updatedAt: cred.updatedAt
    }
  }

  async startQrLogin(): Promise<QrLoginSession> {
    throw new Error('Spotify 不支持原生二维码，请点击下方「官方窗口登录」完成认证')
  }

  async pollQrLogin(): Promise<QrPollResult> {
    return { status: 'error', message: '请使用官方窗口登录 Spotify' }
  }

  async openWebLoginFallback(): Promise<AuthStatus> {
    const captured = await openWebLoginWindow({
      source: 'spotify',
      title: 'Spotify 官方账号登录',
      url: 'https://accounts.spotify.com/login?continue=https%3A%2F%2Fopen.spotify.com%2F',
      cookieDomains: ['spotify.com', '.spotify.com', 'open.spotify.com'],
      isAuthenticated: (map) => Boolean(map.get('sp_dc')),
      parent: this.ctx.getMainWindow()
    })

    const accessToken = (await this.getAccessToken(captured.cookieHeader)) ?? ''
    const me = accessToken ? await this.apiGet('/me', accessToken) : null
    const profile: AuthUserProfile = {
      userId: String(me?.id ?? 'spotify-user'),
      nickname: String(me?.display_name ?? me?.id ?? 'Spotify 用户'),
      avatarUrl: me?.images?.[0]?.url ? String(me.images[0].url) : undefined
    }
    const now = Date.now()
    this.ctx.vault.set({
      source: 'spotify',
      cookie: captured.cookieHeader,
      token: accessToken,
      profile,
      loginMethod: 'web-fallback',
      updatedAt: now
    })
    this.ctx.emitLibraryChanged('spotify')
    return {
      source: 'spotify',
      loggedIn: true,
      profile,
      loginMethod: 'web-fallback',
      updatedAt: now
    }
  }

  async logout(): Promise<void> {
    this.cachedAccessToken = null
    this.likedTrackIds.clear()
    this.ctx.vault.delete('spotify')
    this.ctx.emitLibraryChanged('spotify')
  }

  async getPlaylists(): Promise<Playlist[]> {
    const token = await this.getAccessToken()
    if (!token) return []
    const [likedJson, listJson] = await Promise.all([
      this.apiGet('/me/tracks?limit=1', token),
      this.apiGet('/me/playlists?limit=50', token)
    ])
    const out: Playlist[] = []
    const likedTotal = Number(likedJson?.total ?? 0)
    out.push({
      id: 'sp-liked',
      source: 'spotify',
      title: '我喜欢的歌曲',
      creator: this.getCred()?.profile?.nickname || 'Spotify',
      coverUrl: LIKED_PLAYLIST_COVER_URL,
      trackCount: likedTotal,
      isLikedPlaylist: true,
      canEdit: false
    })
    const items = Array.isArray(listJson?.items) ? listJson.items : []
    for (const p of items) {
      if (!p?.id) continue
      out.push({
        id: String(p.id),
        source: 'spotify',
        title: String(p.name ?? '未命名歌单'),
        creator: String(p.owner?.display_name ?? ''),
        coverUrl: p.images?.[0]?.url ? String(p.images[0].url) : undefined,
        trackCount: Number(p.tracks?.total ?? 0),
        isLikedPlaylist: false,
        canEdit: false
      })
    }
    return out
  }

  async getPlaylistTracks(playlistId: string): Promise<Track[]> {
    const token = await this.getAccessToken()
    if (!token) return []
    const localCounts = this.ctx.db.getPlayCountMap('spotify')
    const endpoint =
      playlistId === 'sp-liked'
        ? '/me/tracks?limit=50'
        : `/playlists/${encodeURIComponent(playlistId)}/tracks?limit=100`
    const json = await this.apiGet(endpoint, token)
    const items = Array.isArray(json?.items) ? json.items : []
    const isLiked = playlistId === 'sp-liked'
    return items
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .map((it: any) => it?.track)
      .filter((t: unknown) => Boolean(t))
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .map((raw: any) => {
        const t = mapSpotifyTrack(raw)
        t.playCount = localCounts.get(t.id) ?? 0
        t.liked = isLiked ? true : this.likedTrackIds.has(t.id)
        if (isLiked) this.likedTrackIds.add(t.id)
        return t
      })
  }

  async getAlbumShelf(): Promise<AlbumShelfResult> {
    const token = await this.getAccessToken()
    if (!token) {
      return {
        source: 'spotify',
        visibleAlbums: [],
        hiddenAlbums: [],
        totalCount: 0,
        maxDefaultCount: 30
      }
    }

    const playCountMap = this.ctx.db.getPlayCountMap('spotify')
    const [savedAlbumsJson, likedTracks] = await Promise.all([
      this.apiGet('/me/albums?limit=50', token),
      this.getPlaylistTracks('sp-liked')
    ])

    const collectedAlbums: Album[] = (Array.isArray(savedAlbumsJson?.items) ? savedAlbumsJson.items : [])
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .map((entry: any) => entry?.album)
      .filter(Boolean)
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .map((al: any) => {
        const artist = Array.isArray(al.artists)
          ? al.artists.map((a: { name?: string }) => String(a?.name ?? '')).filter(Boolean).join(' / ')
          : 'Unknown Artist'
        const year = al.release_date
          ? Number.parseInt(String(al.release_date).slice(0, 4), 10) || undefined
          : undefined
        return {
          id: String(al.id),
          source: 'spotify' as const,
          title: String(al.name ?? '未知专辑'),
          artist,
          coverUrl: al.images?.[0]?.url ? String(al.images[0].url) : undefined,
          year,
          trackCount: Number(al.total_tracks ?? 0),
          totalPlayCount: 0,
          collectedTrackCount: Number(al.total_tracks ?? 0),
          isExplicitlyCollected: true
        }
      })

    return buildRankedAlbumShelf({
      source: 'spotify',
      collectedAlbums,
      likedTracks,
      playCountMap
    })
  }

  async getAlbumDetail(albumId: string, hintAlbum?: Album): Promise<Album | null> {
    const json = await this.apiGet(`/albums/${encodeURIComponent(albumId)}`)
    if (!json?.id) return hintAlbum ?? null
    const localCounts = this.ctx.db.getPlayCountMap('spotify')
    const artist = Array.isArray(json.artists)
      ? json.artists.map((a: { name?: string }) => String(a?.name ?? '')).filter(Boolean).join(' / ')
      : hintAlbum?.artist || 'Unknown Artist'
    const year = json.release_date
      ? Number.parseInt(String(json.release_date).slice(0, 4), 10) || undefined
      : hintAlbum?.year
    const coverUrl = json.images?.[0]?.url ? String(json.images[0].url) : hintAlbum?.coverUrl
    const base: Partial<Album> = {
      id: String(json.id),
      title: String(json.name ?? hintAlbum?.title ?? '未知专辑'),
      artist,
      coverUrl,
      year
    }
    const tracks: Track[] = (Array.isArray(json.tracks?.items) ? json.tracks.items : []).map(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (raw: any) => {
        const t = mapSpotifyTrack(raw, base)
        t.playCount = localCounts.get(t.id) ?? 0
        t.liked = this.likedTrackIds.has(t.id)
        return t
      }
    )
    return {
      id: String(json.id),
      source: 'spotify',
      title: base.title!,
      artist,
      coverUrl,
      year,
      trackCount: tracks.length,
      totalPlayCount: tracks.reduce((s, t) => s + (t.playCount ?? 0), 0),
      collectedTrackCount: tracks.length,
      isExplicitlyCollected: hintAlbum?.isExplicitlyCollected,
      tracks
    }
  }

  async search(keyword: string): Promise<SearchResult> {
    const q = keyword.trim()
    if (!q) return { source: 'spotify', keyword: q, tracks: [], albums: [], artists: [] }
    const json = await this.apiGet(
      `/search?q=${encodeURIComponent(q)}&type=track,album,artist&limit=24`
    )
    const tracks: Track[] = (Array.isArray(json?.tracks?.items) ? json.tracks.items : []).map(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (t: any) => mapSpotifyTrack(t)
    )
    const albums: Album[] = (Array.isArray(json?.albums?.items) ? json.albums.items : []).map(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (al: any) => ({
        id: String(al.id),
        source: 'spotify' as const,
        title: String(al.name ?? '未知专辑'),
        artist: Array.isArray(al.artists)
          ? al.artists.map((a: { name?: string }) => String(a?.name ?? '')).filter(Boolean).join(' / ')
          : '',
        coverUrl: al.images?.[0]?.url ? String(al.images[0].url) : undefined,
        year: al.release_date ? Number.parseInt(String(al.release_date).slice(0, 4), 10) || undefined : undefined,
        trackCount: Number(al.total_tracks ?? 0),
        totalPlayCount: 0,
        collectedTrackCount: 0
      })
    )
    const artists: ArtistSummary[] = (
      Array.isArray(json?.artists?.items) ? json.artists.items : []
    ).map(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (ar: any) => ({
        id: String(ar.id),
        source: 'spotify' as const,
        name: String(ar.name ?? ''),
        avatarUrl: ar.images?.[0]?.url ? String(ar.images[0].url) : undefined,
        albumCount: 0
      })
    )
    return { source: 'spotify', keyword: q, tracks, albums, artists }
  }

  async resolveStreamUrl(track: Track, requestedQuality: AudioQuality): Promise<StreamResolution> {
    let previewUrl = track.extra?.previewUrl || ''
    if (!previewUrl && track.id) {
      const detail = await this.apiGet(`/tracks/${encodeURIComponent(track.id)}`)
      if (detail?.preview_url) previewUrl = String(detail.preview_url)
    }
    if (previewUrl) {
      const proxyUrl = streamProxy.register(previewUrl, { 'User-Agent': SPOTIFY_UA }, 'audio/mpeg')
      return {
        url: proxyUrl,
        actualQuality: 'standard',
        requestedQuality,
        format: 'mp3',
        isPreviewOnly: true,
        notice: 'Spotify Web API 受 DRM 限制，当前播放官方预览流'
      }
    }
    return {
      url: '',
      actualQuality: requestedQuality,
      requestedQuality,
      notice: 'Spotify 完整音频流受 Widevine DRM 保护，该曲目暂未提供公开预览音频'
    }
  }

  async getLyrics(track: Track): Promise<LyricResult> {
    return fetchLrclibLyrics(track)
  }

  async getArtistDetail(artistName: string, hintId?: string): Promise<ArtistDetail | null> {
    let artistId = hintId || ''
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let artistObj: any = null
    if (artistId) {
      artistObj = await this.apiGet(`/artists/${encodeURIComponent(artistId)}`)
    }
    if (!artistObj?.id) {
      const s = await this.apiGet(
        `/search?q=${encodeURIComponent(artistName)}&type=artist&limit=3`
      )
      artistObj = s?.artists?.items?.[0] ?? null
      artistId = artistObj?.id ? String(artistObj.id) : ''
    }
    if (!artistObj?.id) return null

    const [topJson, albJson] = await Promise.all([
      this.apiGet(`/artists/${encodeURIComponent(artistId)}/top-tracks?market=US`),
      this.apiGet(`/artists/${encodeURIComponent(artistId)}/albums?include_groups=album,single&limit=40`)
    ])
    const hotTracks: Track[] = (Array.isArray(topJson?.tracks) ? topJson.tracks : []).map(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (t: any) => mapSpotifyTrack(t)
    )
    const albums: Album[] = (Array.isArray(albJson?.items) ? albJson.items : []).map(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (al: any) => ({
        id: String(al.id),
        source: 'spotify' as const,
        title: String(al.name ?? '未知专辑'),
        artist: String(artistObj.name ?? artistName),
        coverUrl: al.images?.[0]?.url ? String(al.images[0].url) : undefined,
        year: al.release_date ? Number.parseInt(String(al.release_date).slice(0, 4), 10) || undefined : undefined,
        trackCount: Number(al.total_tracks ?? 0),
        totalPlayCount: 0,
        collectedTrackCount: 0
      })
    )
    return {
      id: artistId,
      source: 'spotify',
      name: String(artistObj.name ?? artistName),
      avatarUrl: artistObj.images?.[0]?.url ? String(artistObj.images[0].url) : undefined,
      bio: Array.isArray(artistObj.genres) && artistObj.genres.length > 0
        ? `风格标签：${artistObj.genres.slice(0, 5).join(' · ')}`
        : '',
      hotTracks,
      albums
    }
  }

  async getExploreFeed(refreshSeed = 0): Promise<ExploreFeed> {
    const token = await this.getAccessToken()
    const [likedTracks, topJson] = await Promise.all([
      token ? this.getPlaylistTracks('sp-liked') : Promise.resolve([]),
      token ? this.apiGet('/me/top/tracks?limit=30&time_range=short_term', token) : Promise.resolve(null)
    ])
    const topTracks: Track[] = (Array.isArray(topJson?.items) ? topJson.items : []).map(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (t: any) => mapSpotifyTrack(t)
    )
    const pool = dedupeTracks([...topTracks, ...likedTracks])
    const dateLabel = getTodayDateLabel()
    const seed = `spotify-${dateLabel}-${refreshSeed}`
    const daily30 = seededShuffle(pool, `${seed}-daily`).slice(0, 30)
    const guessYouLike = seededShuffle(pool, `${seed}-guess`).slice(0, 12)
    const top30Days = topTracks.slice(0, 30)
    const used = new Set(daily30.map(trackDedupKey))
    const similarTracks = seededShuffle(
      pool.filter((t) => !used.has(trackDedupKey(t))),
      `${seed}-sim`
    ).slice(0, 20)
    return {
      source: 'spotify',
      dateLabel,
      tasteProfile: analyzeTasteProfile(pool, this.ctx.db.getPlayCountMap('spotify')),
      daily30,
      guessYouLike,
      top30Days,
      similarTracks,
      similarPlaylists: [],
      generatedAt: Date.now()
    }
  }
}
