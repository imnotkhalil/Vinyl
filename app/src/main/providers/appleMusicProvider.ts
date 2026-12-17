import { LIKED_PLAYLIST_COVER_URL } from '../../shared/likedCover'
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
  LyricLine,
  LyricResult,
  LyricWord,
  Playlist,
  QrLoginSession,
  QrPollResult,
  SearchResult,
  StreamResolution,
  Track
} from '../../shared/types'
import type { AppleMusicCompanion } from './appleMusicCompanion'
import { fetchLrclibLyrics } from './sharedLyrics'
import type { OnlineMusicProvider, ProviderContext } from './types'
import { openWebLoginWindow } from './webLoginFallback'

const APPLE_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36'
const COMPANION_COOKIE_MARKER = 'companion-webview2=1'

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

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, h) => String.fromCharCode(Number.parseInt(h, 16)))
}

function parseTtmlTimestamp(raw?: string): number {
  if (!raw) return 0
  const s = raw.trim()
  if (!s) return 0
  if (s.endsWith('ms')) return Number.parseFloat(s.slice(0, -2)) / 1000 || 0
  if (s.endsWith('s')) return Number.parseFloat(s.slice(0, -1)) || 0
  const parts = s.split(':').map((p) => Number.parseFloat(p))
  if (parts.some((n) => !Number.isFinite(n))) return 0
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2]
  if (parts.length === 2) return parts[0] * 60 + parts[1]
  return parts[0] || 0
}

/**
 * Parse Apple Music official `syllable-lyrics` TTML XML into Vinyl's `LyricLine[]`
 * (preserving word-by-word karaoke timestamps and optional translations).
 */
function parseAppleTtml(ttml: string): LyricLine[] {
  if (!ttml || !ttml.includes('<p')) return []
  const lines: LyricLine[] = []
  const isWordTimed = /itunes:timing\s*=\s*["']Word["']/i.test(ttml)
  const pRegex = /<p\b([^>]*)>([\s\S]*?)<\/p>/gi
  let pMatch: RegExpExecArray | null

  while ((pMatch = pRegex.exec(ttml)) !== null) {
    const attrs = pMatch[1] || ''
    const inner = pMatch[2] || ''
    const beginM = /\bbegin\s*=\s*["']([^"']+)["']/i.exec(attrs)
    const endM = /\bend\s*=\s*["']([^"']+)["']/i.exec(attrs)
    if (!beginM) continue

    const lineStart = parseTtmlTimestamp(beginM[1])
    const lineEnd = endM ? parseTtmlTimestamp(endM[1]) : undefined

    // Extract optional translation spans (ttm:role="x-translation")
    let translation = ''
    const withoutTrans = inner.replace(
      /<span\b[^>]*ttm:role\s*=\s*["']x-translation["'][^>]*>([\s\S]*?)<\/span>/gi,
      (_m, body) => {
        const clean = decodeXmlEntities(String(body).replace(/<[^>]+>/g, '')).trim()
        if (clean) translation = translation ? `${translation} ${clean}` : clean
        return ''
      }
    )

    // Remove background vocal spans from main text to avoid duplicated karaoke lines
    const mainXml = withoutTrans.replace(
      /<span\b[^>]*ttm:role\s*=\s*["']x-bg["'][^>]*>[\s\S]*?<\/span>/gi,
      ''
    )

    const words: LyricWord[] = []
    if (isWordTimed) {
      const spanRegex = /<span\b([^>]*)>([\s\S]*?)<\/span>(\s*)/gi
      let sMatch: RegExpExecArray | null
      while ((sMatch = spanRegex.exec(mainXml)) !== null) {
        const sAttrs = sMatch[1] || ''
        const sBegin = /\bbegin\s*=\s*["']([^"']+)["']/i.exec(sAttrs)
        const sEnd = /\bend\s*=\s*["']([^"']+)["']/i.exec(sAttrs)
        if (!sBegin) continue
        const wStart = parseTtmlTimestamp(sBegin[1])
        const wEnd = sEnd ? parseTtmlTimestamp(sEnd[1]) : wStart + 0.25
        const rawTxt = decodeXmlEntities((sMatch[2] || '').replace(/<[^>]+>/g, ''))
        const trailingSpace = sMatch[3] && /\s/.test(sMatch[3]) ? ' ' : ''
        const wText = `${rawTxt}${trailingSpace}`
        if (!wText) continue
        words.push({
          time: wStart,
          duration: Math.max(0.05, wEnd - wStart),
          text: wText
        })
      }
    }

    const plainText =
      words.length > 0
        ? words.map((w) => w.text).join('').trim()
        : decodeXmlEntities(mainXml.replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim()

    if (!plainText) continue
    lines.push({
      time: lineStart,
      endTime: lineEnd && lineEnd > lineStart ? lineEnd : undefined,
      text: plainText,
      translation: translation || undefined,
      words: words.length > 0 ? words : undefined
    })
  }

  lines.sort((a, b) => a.time - b.time)
  return lines
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function mapAppleTrack(raw: any, fallbackAlbum?: Partial<Album>): Track {
  const attr = raw?.attributes ?? {}
  const catalogRel = raw?.relationships?.catalog?.data?.[0]
  const catalogAttr = catalogRel?.attributes ?? {}

  const previewUrl =
    (Array.isArray(attr.previews) && attr.previews[0]?.url ? String(attr.previews[0].url) : '') ||
    (Array.isArray(catalogAttr.previews) && catalogAttr.previews[0]?.url
      ? String(catalogAttr.previews[0].url)
      : '')

  const releaseDate = attr.releaseDate || catalogAttr.releaseDate
  const year = releaseDate
    ? Number.parseInt(String(releaseDate).slice(0, 4), 10) || undefined
    : fallbackAlbum?.year

  const catalogId = String(
    attr.playParams?.catalogId ??
      catalogRel?.id ??
      (raw?.id && !String(raw.id).startsWith('i.') ? raw.id : '')
  )

  const albumRelId =
    raw?.relationships?.albums?.data?.[0]?.id ??
    catalogRel?.relationships?.albums?.data?.[0]?.id

  const artistRelId =
    raw?.relationships?.artists?.data?.[0]?.id ??
    catalogRel?.relationships?.artists?.data?.[0]?.id

  return {
    id: String(raw?.id ?? catalogId ?? Math.random()),
    source: 'apple',
    title: String(attr.name ?? catalogAttr.name ?? 'Unknown Track'),
    artist: String(attr.artistName ?? catalogAttr.artistName ?? fallbackAlbum?.artist ?? 'Unknown Artist'),
    albumId: String(
      fallbackAlbum?.id ??
        albumRelId ??
        attr.playParams?.purchasedId ??
        `am-al-${attr.albumName || raw?.id}`
    ),
    albumTitle: String(attr.albumName ?? catalogAttr.albumName ?? fallbackAlbum?.title ?? '未知专辑'),
    trackNo: attr.trackNumber ? Number(attr.trackNumber) : undefined,
    year,
    genre: Array.isArray(attr.genreNames)
      ? String(attr.genreNames[0] ?? '')
      : Array.isArray(catalogAttr.genreNames)
        ? String(catalogAttr.genreNames[0] ?? '')
        : undefined,
    duration: Number(attr.durationInMillis ?? catalogAttr.durationInMillis ?? 0) / 1000,
    coverUrl:
      formatAppleArtwork(attr.artwork?.url, 800) ??
      formatAppleArtwork(catalogAttr.artwork?.url, 800) ??
      fallbackAlbum?.coverUrl,
    liked: false,
    extra: {
      previewUrl,
      catalogId,
      artistId: artistRelId ? String(artistRelId) : ''
    }
  }
}

export class AppleMusicProvider implements OnlineMusicProvider {
  readonly source = 'apple' as const
  private readonly ctx: ProviderContext
  private readonly companion: AppleMusicCompanion | null
  private storefront = 'cn'
  private storefrontResolved = false

  constructor(ctx: ProviderContext, companion?: AppleMusicCompanion | null) {
    this.ctx = ctx
    this.companion = companion ?? null
  }

  private getCred() {
    return this.ctx.vault.get('apple')
  }

  private getUserToken(): string {
    const cred = this.getCred()
    if (!cred) return ''
    if (cred.token === 'companion-webview2') return ''
    return cred.token || extractMediaUserToken(cred.cookie ?? '')
  }

  isCompanionEnabled(): boolean {
    return Boolean(this.companion?.isSupported())
  }

  isCompanionLoggedIn(): boolean {
    const cred = this.getCred()
    return Boolean(this.isCompanionEnabled() && cred && cred.cookie === COMPANION_COOKIE_MARKER)
  }

  async ensureStorefront(): Promise<string> {
    if (this.storefrontResolved) return this.storefront
    if (this.isCompanionLoggedIn() && this.companion) {
      const acct = await this.companion.getAccountStatus().catch(() => null)
      if (acct?.storefront && /^[a-z]{2}$/i.test(acct.storefront)) {
        this.storefront = acct.storefront.toLowerCase()
        this.storefrontResolved = true
        return this.storefront
      }
    }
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
    // Primary on Windows: run authenticated API calls inside the live WebView2 `music.apple.com` session
    if (!userTokenOverride && this.isCompanionLoggedIn() && this.companion) {
      const [cleanPath, qs] = path.replace(/^\/+/, '').split('?')
      const query: Record<string, string> = {}
      if (qs) {
        for (const pair of qs.split('&')) {
          const [k, v] = pair.split('=')
          if (k) query[decodeURIComponent(k)] = v ? decodeURIComponent(v) : ''
        }
      }
      const data = await this.companion.apiCall(cleanPath, query)
      if (data) return data
      if (requireUser) return null
    }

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
    // Migrate legacy Electron-only Apple sessions cleanly to the new WebView2 companion
    if (this.isCompanionEnabled() && cred.cookie !== COMPANION_COOKIE_MARKER) {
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
    throw new Error('Apple Music 需通过 Apple ID 认证，请点击下方「全屏打开官网登录」')
  }

  async pollQrLogin(): Promise<QrPollResult> {
    return { status: 'error', message: '请使用官方窗口登录 Apple Music' }
  }

  async openWebLoginFallback(): Promise<AuthStatus> {
    // Primary on Windows: open native Edge WebView2 `music.apple.com` login window (Folia architecture)
    if (this.isCompanionEnabled() && this.companion) {
      const acct = await this.companion.openLoginWindow()
      if (acct.storefront && /^[a-z]{2}$/i.test(acct.storefront)) {
        this.storefront = acct.storefront.toLowerCase()
        this.storefrontResolved = true
      }
      const now = Date.now()
      this.ctx.vault.set({
        source: 'apple',
        cookie: COMPANION_COOKIE_MARKER,
        token: acct.musicUserToken || 'companion-webview2',
        profile: acct.profile,
        loginMethod: 'web-fallback',
        updatedAt: now
      })
      this.ctx.emitLibraryChanged('apple')
      return {
        source: 'apple',
        loggedIn: true,
        profile: acct.profile,
        loginMethod: 'web-fallback',
        updatedAt: now
      }
    }

    // Fallback for non-Windows platforms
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
      this.storefrontResolved = true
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
    this.storefrontResolved = false
    this.ctx.vault.delete('apple')
    if (this.companion) {
      await this.companion.logout().catch(() => {})
    }
    this.ctx.emitLibraryChanged('apple')
  }

  async getPlaylists(): Promise<Playlist[]> {
    const [plJson, libPreviewJson] = await Promise.all([
      this.ampGet('/v1/me/library/playlists?limit=100&extend=tags', true),
      this.ampGet('/v1/me/library/songs?limit=1&include=catalog', true)
    ])
    const data = Array.isArray(plJson?.data) ? plJson.data : []
    const out: Playlist[] = []

    // Dedicated "资料库" entry at the top of Playlists view containing all songs in the user's Apple Music Library
    const firstLibSong = Array.isArray(libPreviewJson?.data) ? libPreviewJson.data[0] : null
    const libTotal = Number(libPreviewJson?.meta?.total ?? (firstLibSong ? 1 : 0))
    const firstLibCover =
      formatAppleArtwork(firstLibSong?.attributes?.artwork?.url, 600) ??
      formatAppleArtwork(
        firstLibSong?.relationships?.catalog?.data?.[0]?.attributes?.artwork?.url,
        600
      ) ??
      LIKED_PLAYLIST_COVER_URL

    const libraryCard: Playlist = {
      id: 'am-library-songs',
      source: 'apple',
      title: '资料库',
      creator: this.getCred()?.profile?.nickname || 'Apple Music',
      coverUrl: firstLibCover,
      trackCount: Number.isFinite(libTotal) ? libTotal : 0,
      isLikedPlaylist: false,
      canEdit: false
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    for (const p of data as any[]) {
      if (!p?.id) continue
      const tags: string[] = Array.isArray(p.attributes?.tags) ? p.attributes.tags : []
      const isLiked = tags.includes('favorited') || Boolean(p.attributes?.isFavorited)
      out.push({
        id: String(p.id),
        source: 'apple',
        title: String(p.attributes?.name ?? (isLiked ? '喜爱的歌曲' : '未命名歌单')),
        creator: this.getCred()?.profile?.nickname || 'Apple Music',
        coverUrl: formatAppleArtwork(p.attributes?.artwork?.url, 600),
        trackCount: Number(p.attributes?.trackCount ?? 0),
        isLikedPlaylist: isLiked,
        canEdit: Boolean(p.attributes?.canEdit)
      })
    }
    // Put Favorites playlist near the top, preceded by the user's full Library ("资料库")
    out.sort((a, b) => Number(Boolean(b.isLikedPlaylist)) - Number(Boolean(a.isLikedPlaylist)))
    return [libraryCard, ...out]
  }

  async getPlaylistTracks(playlistId: string): Promise<Track[]> {
    const localCounts = this.ctx.db.getPlayCountMap('apple')

    if (playlistId === 'am-library-songs') {
      const PAGE_SIZE = 100
      const MAX_PAGES = 10
      const allTracks: Track[] = []
      for (let page = 0; page < MAX_PAGES; page++) {
        const json = await this.ampGet(
          `/v1/me/library/songs?limit=${PAGE_SIZE}&offset=${page * PAGE_SIZE}&include=catalog`,
          true
        )
        const data = Array.isArray(json?.data) ? json.data : []
        if (data.length === 0) break
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        for (const raw of data as any[]) {
          const t = mapAppleTrack(raw)
          t.playCount = localCounts.get(t.id) ?? 0
          allTracks.push(t)
        }
        if (data.length < PAGE_SIZE || !json?.next) break
      }
      return allTracks
    }

    const PAGE_SIZE = 100
    const MAX_PAGES = 5
    const allTracks: Track[] = []
    for (let page = 0; page < MAX_PAGES; page++) {
      const json = await this.ampGet(
        `/v1/me/library/playlists/${encodeURIComponent(playlistId)}/tracks?limit=${PAGE_SIZE}&offset=${page * PAGE_SIZE}&include=catalog`,
        true
      )
      const data = Array.isArray(json?.data) ? json.data : []
      if (data.length === 0) break
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      for (const raw of data as any[]) {
        const t = mapAppleTrack(raw)
        t.playCount = localCounts.get(t.id) ?? 0
        allTracks.push(t)
      }
      if (data.length < PAGE_SIZE || !json?.next) break
    }
    return allTracks
  }

  async getAlbumShelf(): Promise<AlbumShelfResult> {
    const [albumsJson, songsJson] = await Promise.all([
      this.ampGet('/v1/me/library/albums?limit=100', true),
      this.ampGet('/v1/me/library/songs?limit=100&include=catalog', true)
    ])
    const albumData = Array.isArray(albumsJson?.data) ? albumsJson.data : []
    const collectedAlbums: Album[] = albumData.map(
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

    const songData = Array.isArray(songsJson?.data) ? songsJson.data : []
    const localCounts = this.ctx.db.getPlayCountMap('apple')
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const libraryTracks: Track[] = songData.map((raw: any) => {
      const t = mapAppleTrack(raw)
      t.playCount = localCounts.get(t.id) ?? 0
      return t
    })

    return buildRankedAlbumShelf({
      source: 'apple',
      collectedAlbums,
      likedTracks: libraryTracks,
      playCountMap: localCounts
    })
  }

  async getAlbumDetail(albumId: string, hintAlbum?: Album): Promise<Album | null> {
    const sf = await this.ensureStorefront()
    const isLibraryId = albumId.startsWith('l.')
    const endpoint = isLibraryId
      ? `/v1/me/library/albums/${encodeURIComponent(albumId)}?include=tracks`
      : `/v1/catalog/${sf}/albums/${encodeURIComponent(albumId)}`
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
    let rawTracks = Array.isArray(al.relationships?.tracks?.data)
      ? al.relationships.tracks.data
      : []

    // For library albums, also request `/tracks?include=catalog` so each track carries its catalogId
    if (isLibraryId) {
      const trJson = await this.ampGet(
        `/v1/me/library/albums/${encodeURIComponent(albumId)}/tracks?limit=100&include=catalog`,
        true
      )
      if (Array.isArray(trJson?.data) && trJson.data.length > 0) {
        rawTracks = trJson.data
      }
    }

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
    const sf = await this.ensureStorefront()
    const json = await this.ampGet(
      `/v1/catalog/${sf}/search?term=${encodeURIComponent(q)}&types=songs,albums,artists&limit=20`,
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
    const sf = await this.ensureStorefront()
    if (!previewUrl && catalogId) {
      const json = await this.ampGet(
        `/v1/catalog/${sf}/songs/${encodeURIComponent(catalogId)}`,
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
        notice: '当前播放 Apple Music 官方预览片段（请确认已通过 Apple Music 窗口登录有效会员）'
      }
    }
    return {
      url: '',
      actualQuality: requestedQuality,
      requestedQuality,
      notice: 'Apple Music 完整流未能起播，未找到该曲目的公开预览音频'
    }
  }

  async getLyrics(track: Track): Promise<LyricResult> {
    // 1. Prefer Apple Music's official native word-by-word TTML syllable-lyrics when authenticated!
    const catalogId = track.extra?.catalogId || (!track.id.startsWith('i.') ? track.id : '')
    if (catalogId && this.isCompanionLoggedIn()) {
      try {
        const sf = await this.ensureStorefront()
        const json = await this.ampGet(
          `/v1/catalog/${sf}/songs/${encodeURIComponent(catalogId)}/syllable-lyrics`,
          true
        )
        const ttml = json?.data?.[0]?.attributes?.ttml
        if (typeof ttml === 'string' && ttml.length > 0) {
          const parsed = parseAppleTtml(ttml)
          if (parsed.length > 0) {
            return { lines: parsed, raw: ttml, source: 'online' }
          }
        }
      } catch {
        // fallback to lrclib
      }
    }
    return fetchLrclibLyrics(track)
  }

  async getArtistDetail(artistName: string, hintId?: string): Promise<ArtistDetail | null> {
    const sf = await this.ensureStorefront()
    if (hintId && /^\d+$/.test(hintId)) {
      const [arJson, topJson, albJson] = await Promise.all([
        this.ampGet(`/v1/catalog/${sf}/artists/${encodeURIComponent(hintId)}`, false),
        this.ampGet(`/v1/catalog/${sf}/artists/${encodeURIComponent(hintId)}/view/top-songs?limit=25`, false),
        this.ampGet(`/v1/catalog/${sf}/artists/${encodeURIComponent(hintId)}/albums?limit=40`, false)
      ])
      const ar = arJson?.data?.[0]
      if (ar) {
        const hotTracks: Track[] = (Array.isArray(topJson?.data) ? topJson.data : []).map(
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          (s: any) => mapAppleTrack(s)
        )
        const albums: Album[] = (Array.isArray(albJson?.data) ? albJson.data : []).map(
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          (al: any) => ({
            id: String(al.id),
            source: 'apple' as const,
            title: String(al.attributes?.name ?? '未知专辑'),
            artist: String(ar.attributes?.name ?? artistName),
            coverUrl: formatAppleArtwork(al.attributes?.artwork?.url, 800),
            year: al.attributes?.releaseDate
              ? Number.parseInt(String(al.attributes.releaseDate).slice(0, 4), 10) || undefined
              : undefined,
            trackCount: Number(al.attributes?.trackCount ?? 0),
            totalPlayCount: 0,
            collectedTrackCount: 0
          })
        )
        return {
          id: String(ar.id),
          source: 'apple',
          name: String(ar.attributes?.name ?? artistName),
          avatarUrl: formatAppleArtwork(ar.attributes?.artwork?.url, 400),
          bio: String(ar.attributes?.editorialNotes?.standard ?? ar.attributes?.editorialNotes?.short ?? '').replace(/<[^>]+>/g, ''),
          hotTracks,
          albums
        }
      }
    }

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
    const sf = await this.ensureStorefront()
    const json = await this.ampGet(
      `/v1/catalog/${sf}/charts?types=songs&limit=30`,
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
