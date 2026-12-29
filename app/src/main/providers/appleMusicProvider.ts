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
  CreatePlaylistResult,
  ExploreFeed,
  LyricLine,
  LyricResult,
  LyricWord,
  Playlist,
  PlaylistMutationResult,
  QrLoginSession,
  QrPollResult,
  SearchResult,
  StreamResolution,
  Track
} from '../../shared/types'
import type { AppleMusicCompanion } from './appleMusicCompanion'
import { fetchLrclibLyrics } from './sharedLyrics'
import type {
  FavoriteSyncResult,
  LikeSyncResult,
  OnlineMusicProvider,
  ProviderContext
} from './types'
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
    liked: String(raw?.id ?? '').startsWith('i.'),
    favorited: Boolean(attr.inFavorites),
    extra: {
      previewUrl,
      catalogId,
      ...(String(raw?.id ?? '').startsWith('i.') ? { librarySongId: String(raw.id) } : {}),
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
  private libraryTrackIds = new Set<string>()
  private librarySongIdByCatalogId = new Map<string, string>()
  private recentlyAddedLibraryTracks: Track[] = []
  private favoriteTrackIds = new Set<string>()
  private favoritesPlaylistId = ''
  private exploreCandidatePool: Track[] = []
  private exploreCollectedKeys = new Set<string>()
  private exploreCollectedIds = new Set<string>()
  private exploreSeedArtists: string[] = []
  private exploreSeedGenres: string[] = []
  private explorePoolUpdatedAt = 0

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

  private async ampRequest(
    path: string,
    opts: {
      method?: 'GET' | 'POST' | 'PUT' | 'DELETE'
      query?: Record<string, string | number>
      body?: unknown
      requireUser?: boolean
      userTokenOverride?: string
      noCache?: boolean
    } = {}
  ): Promise<{ ok: boolean; status: number; data: unknown }> {
    const method = opts.method ?? 'GET'
    const [rawPath, qs] = path.replace(/^\/+/, '').split('?')
    const query: Record<string, string | number> = { ...(opts.query ?? {}) }
    if (qs) {
      for (const pair of qs.split('&')) {
        const [k, v] = pair.split('=')
        if (k) query[decodeURIComponent(k)] = v ? decodeURIComponent(v) : ''
      }
    }

    const bodyStr = opts.body !== undefined ? JSON.stringify(opts.body) : undefined
    const isUserLibraryRead = method === 'GET' && rawPath.startsWith('v1/me/library')
    const noCache = opts.noCache ?? isUserLibraryRead

    // Primary on Windows: execute through live WebView2 `music.apple.com` MusicKit instance
    if (!opts.userTokenOverride && this.isCompanionLoggedIn() && this.companion) {
      const fetchOptions =
        method !== 'GET' || bodyStr !== undefined
          ? { method, ...(bodyStr !== undefined ? { body: bodyStr } : {}) }
          : undefined
      const fallbackDevToken = noCache
        ? ((await getAppleMusicToken(this.ctx.cache).catch(() => null)) ?? undefined)
        : undefined
      return this.companion.apiRequest(rawPath, query, fetchOptions, {
        noCache,
        fallbackDevToken
      })
    }

    const devToken = await getAppleMusicToken(this.ctx.cache)
    if (!devToken) return { ok: false, status: 0, data: null }
    const userToken = opts.userTokenOverride ?? this.getUserToken()
    if (opts.requireUser && !userToken) return { ok: false, status: 401, data: null }

    const headers: Record<string, string> = {
      Authorization: `Bearer ${devToken}`,
      Origin: 'https://music.apple.com',
      Referer: 'https://music.apple.com/',
      'User-Agent': APPLE_UA,
      Accept: 'application/json'
    }
    if (userToken) headers['Music-User-Token'] = userToken
    if (bodyStr !== undefined) headers['Content-Type'] = 'application/json'

    const search = Object.entries(query)
      .map(([k, v]) => {
        // Keep Apple Music bracket keys like ids[songs] / ids[library-songs] literal
        const encodedKey = encodeURIComponent(k).replace(/%5B/gi, '[').replace(/%5D/gi, ']')
        return `${encodedKey}=${encodeURIComponent(String(v))}`
      })
      .join('&')
    const baseUrl = path.startsWith('http')
      ? rawPath
      : `https://amp-api.music.apple.com/${rawPath}`
    const url = search ? `${baseUrl}?${search}` : baseUrl

    try {
      const res = await fetch(url, {
        method,
        headers,
        body: bodyStr,
        ...(noCache ? { cache: 'no-store' as const } : {})
      })
      const data = res.status === 204 ? null : await res.json().catch(() => null)
      return { ok: res.ok, status: res.status, data }
    } catch {
      return { ok: false, status: 0, data: null }
    }
  }

  private resolveSongMutationId(track: Track): { id: string; isLibrary: boolean } {
    const catalogId = String(track.extra?.catalogId ?? '').trim()
    if (catalogId && !catalogId.startsWith('i.')) {
      return { id: catalogId, isLibrary: false }
    }
    const rawId = String(track.id ?? '').trim()
    return { id: rawId, isLibrary: rawId.startsWith('i.') }
  }

  private decorateTrackFlags(t: Track): Track {
    const cid = t.extra?.catalogId
    const lid = t.extra?.librarySongId || (t.id.startsWith('i.') ? t.id : undefined)
    if (lid && cid) {
      this.librarySongIdByCatalogId.set(cid, lid)
    }
    if (
      t.liked ||
      this.libraryTrackIds.has(t.id) ||
      (cid && this.libraryTrackIds.has(cid))
    ) {
      t.liked = true
    }
    if (
      t.favorited ||
      this.favoriteTrackIds.has(t.id) ||
      (cid && this.favoriteTrackIds.has(cid))
    ) {
      t.favorited = true
    }
    return t
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private async ampGet(path: string, requireUser = false, userTokenOverride?: string): Promise<any> {
    const res = await this.ampRequest(path, {
      method: 'GET',
      requireUser,
      userTokenOverride
    })
    return res.ok ? res.data : null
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
    this.libraryTrackIds.clear()
    this.librarySongIdByCatalogId.clear()
    this.favoriteTrackIds.clear()
    this.favoritesPlaylistId = ''
    this.ctx.vault.delete('apple')
    if (this.companion) {
      await this.companion.logout().catch(() => {})
    }
    this.ctx.emitLibraryChanged('apple')
  }

  /**
   * Fetches songs most recently added to the user's Apple Music Cloud Library (from official Apple Music
   * apps on iPhone / Mac / Windows / Web as well as Vinyl) using `/v1/me/library/recently-added`, which
   * returns strict newest-first chronological order even when `/v1/me/library/songs` is alphabetical.
   */
  private async fetchRecentlyAddedLibraryTracks(
    localCounts: Map<string, number>
  ): Promise<Track[]> {
    const pages = await Promise.all([
      this.ampGet('/v1/me/library/recently-added?limit=25&offset=0&include=tracks,catalog', true).catch(
        () => null
      ),
      this.ampGet('/v1/me/library/recently-added?limit=25&offset=25&include=tracks,catalog', true).catch(
        () => null
      )
    ])

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const rawItems: any[] = []
    for (const p of pages) {
      if (Array.isArray(p?.data)) rawItems.push(...p.data)
    }
    if (rawItems.length === 0) return []

    const collected: Track[] = []
    const seen = new Set<string>()
    const absorbTrack = (
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      raw: any,
      fallbackAlbum?: Partial<Album>
    ) => {
      if (!raw) return
      const t = mapAppleTrack(raw, fallbackAlbum)
      t.liked = true
      this.libraryTrackIds.add(t.id)
      if (t.extra?.catalogId) {
        this.libraryTrackIds.add(t.extra.catalogId)
        if (t.id.startsWith('i.')) {
          this.librarySongIdByCatalogId.set(t.extra.catalogId, t.id)
        }
      }
      this.decorateTrackFlags(t)
      t.playCount = localCounts.get(t.id) ?? 0
      const key = t.extra?.catalogId || t.id
      if (seen.has(key)) return
      seen.add(key)
      collected.push(t)
    }

    const albumsToExpand: Array<{ id: string; fallback: Partial<Album> }> = []
    for (const item of rawItems) {
      const type = String(item?.type ?? '')
      if (type === 'library-songs' || type === 'songs') {
        absorbTrack(item)
      } else if (type === 'library-albums') {
        const attr = item?.attributes ?? {}
        const catRel = item?.relationships?.catalog?.data?.[0]
        const catAttr = catRel?.attributes ?? {}
        const fallback: Partial<Album> = {
          id: String(catRel?.id || item.id || ''),
          title: String(catAttr.name ?? attr.name ?? '未知专辑'),
          artist: String(catAttr.artistName ?? attr.artistName ?? '未知艺术家'),
          coverUrl:
            formatAppleArtwork(catAttr.artwork?.url, 800) ??
            formatAppleArtwork(attr.artwork?.url, 800)
        }
        const inlineTracks = item?.relationships?.tracks?.data
        if (Array.isArray(inlineTracks) && inlineTracks.length > 0) {
          for (const tr of inlineTracks) absorbTrack(tr, fallback)
        } else if (item?.id && albumsToExpand.length < 30) {
          albumsToExpand.push({ id: String(item.id), fallback })
        }
      }
    }

    const chunkSize = 6
    for (let i = 0; i < albumsToExpand.length; i += chunkSize) {
      const chunk = albumsToExpand.slice(i, i + chunkSize)
      const results = await Promise.all(
        chunk.map((entry) =>
          this.ampGet(
            `/v1/me/library/albums/${encodeURIComponent(entry.id)}/tracks?limit=50&include=catalog`,
            true
          ).catch(() => null)
        )
      )
      for (let j = 0; j < chunk.length; j++) {
        const trackList = Array.isArray(results[j]?.data) ? results[j].data : []
        for (const tr of trackList) {
          absorbTrack(tr, chunk[j].fallback)
        }
      }
    }

    return collected
  }

  async getPlaylists(): Promise<Playlist[]> {
    const [plJson, libPreviewJson, recentJson] = await Promise.all([
      this.ampGet('/v1/me/library/playlists?limit=100&extend=tags', true),
      this.ampGet('/v1/me/library/songs?limit=1&include=catalog', true),
      this.ampGet('/v1/me/library/recently-added?limit=1', true).catch(() => null)
    ])
    const data = Array.isArray(plJson?.data) ? plJson.data : []
    const out: Playlist[] = []

    // Dedicated "资料库" entry at the top of Playlists view containing all songs in the user's Apple Music Library
    const firstLibSong = Array.isArray(libPreviewJson?.data) ? libPreviewJson.data[0] : null
    const firstRecentItem = Array.isArray(recentJson?.data) ? recentJson.data[0] : null
    const recentHead = this.recentlyAddedLibraryTracks[0] ?? null
    const libTotal = Math.max(
      Number(libPreviewJson?.meta?.total ?? (firstLibSong ? 1 : 0)),
      this.recentlyAddedLibraryTracks.length
    )
    const firstLibCover =
      recentHead?.coverUrl ??
      formatAppleArtwork(firstRecentItem?.attributes?.artwork?.url, 600) ??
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
      canEdit: true
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    for (const p of data as any[]) {
      if (!p?.id) continue
      const tags: string[] = Array.isArray(p.attributes?.tags) ? p.attributes.tags : []
      const isLiked = tags.includes('favorited') || Boolean(p.attributes?.isFavorited)
      if (isLiked) this.favoritesPlaylistId = String(p.id)
      out.push({
        id: String(p.id),
        source: 'apple',
        title: String(p.attributes?.name ?? (isLiked ? '喜爱的歌曲' : '未命名歌单')),
        creator: this.getCred()?.profile?.nickname || 'Apple Music',
        coverUrl: formatAppleArtwork(p.attributes?.artwork?.url, 600),
        trackCount: Number(p.attributes?.trackCount ?? 0),
        isLikedPlaylist: isLiked,
        canEdit: isLiked || Boolean(p.attributes?.canEdit)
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
      const MAX_PAGES = 25
      const allTracks: Track[] = []
      const seenKeys = new Set<string>()
      const dateByKey = new Map<string, number>()

      // Fetch newest-added library items (from Apple Music app / iPhone / Mac / Web) in parallel with
      // full paginated `/v1/me/library/songs` (noCache: true) so newly added songs ALWAYS sync immediately
      // and appear right at the top even when Apple's library/songs endpoint returns alphabetical order!
      const recentPromise = this.fetchRecentlyAddedLibraryTracks(localCounts).catch(() => [] as Track[])

      const fetchLibraryPages = async (): Promise<void> => {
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
            t.liked = true
            this.libraryTrackIds.add(t.id)
            if (t.extra?.catalogId) {
              this.libraryTrackIds.add(t.extra.catalogId)
              if (t.id.startsWith('i.')) {
                this.librarySongIdByCatalogId.set(t.extra.catalogId, t.id)
              }
            }
            this.decorateTrackFlags(t)
            t.playCount = localCounts.get(t.id) ?? 0
            const key = t.extra?.catalogId || t.id
            if (seenKeys.has(key)) continue
            seenKeys.add(key)
            const addedStr = raw?.attributes?.dateAdded || raw?.attributes?.lastModifiedDate || ''
            const addedTs = addedStr ? Date.parse(String(addedStr)) : 0
            if (Number.isFinite(addedTs) && addedTs > 0) dateByKey.set(key, addedTs)
            allTracks.push(t)
          }
          if (data.length < PAGE_SIZE || !json?.next) break
        }
      }

      const [recentCloudTracks] = await Promise.all([recentPromise, fetchLibraryPages()])

      if (dateByKey.size >= Math.max(2, Math.floor(allTracks.length * 0.5))) {
        allTracks.sort((a, b) => {
          const ka = a.extra?.catalogId || a.id
          const kb = b.extra?.catalogId || b.id
          return (dateByKey.get(kb) ?? 0) - (dateByKey.get(ka) ?? 0)
        })
      }

      // Priority order:
      // 1. Songs hearted in Vinyl during this session (instant even before Apple 202 async job finishes)
      // 2. Songs recently added in Apple Music cloud (`/v1/me/library/recently-added`, newest-first!)
      // 3. Remaining full library tracks (deduped by catalogId / id / normalized title+artist)
      const remoteByKey = new Map<string, Track>()
      for (const t of allTracks) {
        remoteByKey.set(t.id, t)
        if (t.extra?.catalogId) remoteByKey.set(t.extra.catalogId, t)
      }
      for (const t of recentCloudTracks) {
        if (!remoteByKey.has(t.id)) remoteByKey.set(t.id, t)
        if (t.extra?.catalogId && !remoteByKey.has(t.extra.catalogId)) {
          remoteByKey.set(t.extra.catalogId, t)
        }
      }

      const merged: Track[] = []
      const usedKeys = new Set<string>()
      const pushUnique = (candidate: Track) => {
        const cid = candidate.extra?.catalogId || (!candidate.id.startsWith('i.') ? candidate.id : '')
        const matchedRemote = (cid && remoteByKey.get(cid)) || remoteByKey.get(candidate.id)
        const item = matchedRemote
          ? this.decorateTrackFlags({ ...matchedRemote, liked: true })
          : this.decorateTrackFlags({ ...candidate, liked: true })
        const primaryKey = item.extra?.catalogId || item.id
        const metaKey = trackDedupKey(item)
        if (usedKeys.has(primaryKey) || (metaKey && usedKeys.has(`m:${metaKey}`))) return
        usedKeys.add(primaryKey)
        if (metaKey) usedKeys.add(`m:${metaKey}`)
        merged.push(item)
      }

      for (const added of this.recentlyAddedLibraryTracks) pushUnique(added)
      for (const recent of recentCloudTracks) pushUnique(recent)
      for (const track of allTracks) pushUnique(track)

      return merged
    }

    // Support official catalog playlists (e.g. from Explore recommendations: `pl.xxx`)
    if (playlistId.startsWith('pl.')) {
      const sf = await this.ensureStorefront()
      const json = await this.ampGet(
        `/v1/catalog/${sf}/playlists/${encodeURIComponent(playlistId)}/tracks?limit=100`,
        false
      )
      const data = Array.isArray(json?.data) ? json.data : []
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      return (data as any[]).map((raw) => {
        const t = this.decorateTrackFlags(mapAppleTrack(raw))
        t.playCount = localCounts.get(t.id) ?? 0
        return t
      })
    }

    const isFavList = Boolean(this.favoritesPlaylistId && playlistId === this.favoritesPlaylistId)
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
        if (isFavList) {
          t.favorited = true
          this.favoriteTrackIds.add(t.id)
          if (t.extra?.catalogId) this.favoriteTrackIds.add(t.extra.catalogId)
        }
        this.decorateTrackFlags(t)
        t.playCount = localCounts.get(t.id) ?? 0
        allTracks.push(t)
      }
      if (data.length < PAGE_SIZE || !json?.next) break
    }
    return allTracks
  }

  async getAlbumShelf(): Promise<AlbumShelfResult> {
    const fetchAlbumPages = async () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const out: any[] = []
      for (let page = 0; page < 5; page++) {
        const json = await this.ampGet(
          `/v1/me/library/albums?limit=100&offset=${page * 100}&include=catalog`,
          true
        )
        const data = Array.isArray(json?.data) ? json.data : []
        if (data.length === 0) break
        out.push(...data)
        if (data.length < 100 || !json?.next) break
      }
      return out
    }
    const fetchSongPages = async () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const out: any[] = []
      for (let page = 0; page < 5; page++) {
        const json = await this.ampGet(
          `/v1/me/library/songs?limit=100&offset=${page * 100}&include=catalog`,
          true
        )
        const data = Array.isArray(json?.data) ? json.data : []
        if (data.length === 0) break
        out.push(...data)
        if (data.length < 100 || !json?.next) break
      }
      return out
    }
    const [rawAlbums, songData, recentJson] = await Promise.all([
      fetchAlbumPages(),
      fetchSongPages(),
      this.ampGet('/v1/me/library/recently-added?limit=25&include=catalog', true).catch(() => null)
    ])
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const recentAlbums = (Array.isArray(recentJson?.data) ? recentJson.data : []).filter(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (item: any) => item?.type === 'library-albums'
    )
    const albumData = [...recentAlbums, ...rawAlbums]
    const collectedAlbums: Album[] = albumData.map(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (al: any) => {
        const catalogRel = al.relationships?.catalog?.data?.[0]
        const catalogAttr = catalogRel?.attributes ?? {}
        const catalogAlbumId = catalogRel?.id ? String(catalogRel.id) : ''
        const totalTracks = Number(catalogAttr.trackCount ?? al.attributes?.trackCount ?? 0)
        return {
          id: catalogAlbumId || String(al.id),
          source: 'apple' as const,
          title: String(catalogAttr.name ?? al.attributes?.name ?? '未知专辑'),
          artist: String(catalogAttr.artistName ?? al.attributes?.artistName ?? '未知艺术家'),
          coverUrl:
            formatAppleArtwork(catalogAttr.artwork?.url, 800) ??
            formatAppleArtwork(al.attributes?.artwork?.url, 800),
          year: (catalogAttr.releaseDate || al.attributes?.releaseDate)
            ? Number.parseInt(
                String(catalogAttr.releaseDate || al.attributes?.releaseDate).slice(0, 4),
                10
              ) || undefined
            : undefined,
          genre: Array.isArray(catalogAttr.genreNames)
            ? String(catalogAttr.genreNames[0] ?? '')
            : Array.isArray(al.attributes?.genreNames)
              ? String(al.attributes.genreNames[0] ?? '')
              : undefined,
          trackCount: totalTracks,
          totalPlayCount: 0,
          collectedTrackCount: Number(al.attributes?.trackCount ?? 0),
          isExplicitlyCollected: true
        }
      }
    )

    const localCounts = this.ctx.db.getPlayCountMap('apple')

    // Build lookup indices from collectedAlbums so library songs (which lack album relationship IDs
    // and fall back to synthetic `am-al-<albumName>` IDs) map directly onto the real collected album
    // instead of spawning duplicate album cards on the shelf & Color Wheel.
    const normText = (v: string | undefined): string =>
      (v ?? '').trim().toLowerCase().replace(/\s+/g, ' ')
    const normCover = (url: string | undefined): string =>
      (url ?? '')
        .trim()
        .split('?')[0]
        .replace(/\/\d+x\d+[^/]*\.(jpg|jpeg|png|webp)$/i, '/artwork')
        .toLowerCase()

    const byAlbumId = new Map<string, Album>()
    const byTitleArtist = new Map<string, Album>()
    const byTitleCover = new Map<string, Album>()
    const byTitleList = new Map<string, Album[]>()

    for (const alb of collectedAlbums) {
      byAlbumId.set(alb.id, alb)
      const nt = normText(alb.title)
      const na = normText(alb.artist)
      const nc = normCover(alb.coverUrl)
      if (nt && na && !byTitleArtist.has(`${nt}::${na}`)) {
        byTitleArtist.set(`${nt}::${na}`, alb)
      }
      if (nt && nc && !byTitleCover.has(`${nt}::${nc}`)) {
        byTitleCover.set(`${nt}::${nc}`, alb)
      }
      if (nt) {
        const list = byTitleList.get(nt)
        if (!list) byTitleList.set(nt, [alb])
        else list.push(alb)
      }
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const libraryTracks: Track[] = songData.map((raw: any) => {
      const t = mapAppleTrack(raw)
      t.playCount = localCounts.get(t.id) ?? 0
      if (!byAlbumId.has(t.albumId)) {
        const nt = normText(t.albumTitle)
        const na = normText(t.artist)
        const nc = normCover(t.coverUrl)
        const matched =
          (nt && na ? byTitleArtist.get(`${nt}::${na}`) : undefined) ??
          (nt && nc ? byTitleCover.get(`${nt}::${nc}`) : undefined) ??
          (nt && byTitleList.get(nt)?.length === 1 ? byTitleList.get(nt)![0] : undefined)
        if (matched) {
          t.albumId = matched.id
          t.albumTitle = matched.title
        }
      }
      return t
    })

    for (const recentTrack of this.recentlyAddedLibraryTracks) {
      libraryTracks.unshift(recentTrack)
    }

    return buildRankedAlbumShelf({
      source: 'apple',
      collectedAlbums,
      likedTracks: libraryTracks,
      playCountMap: localCounts
    })
  }

  private async resolveCatalogAlbumId(
    sf: string,
    albumId: string,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    libraryAlbumObj?: any,
    hintAlbum?: Album
  ): Promise<string> {
    if (/^\d+$/.test(albumId)) return albumId

    // 1. Check direct catalog relationship on library album object
    const relCatId =
      libraryAlbumObj?.relationships?.catalog?.data?.[0]?.id ??
      libraryAlbumObj?.attributes?.playParams?.catalogId
    if (relCatId && /^\d+$/.test(String(relCatId))) {
      return String(relCatId)
    }

    // 2. Ask Apple Music's `/v1/me/library/albums/:id/catalog` mapping endpoint
    if (albumId.startsWith('l.')) {
      const catMapJson = await this.ampGet(
        `/v1/me/library/albums/${encodeURIComponent(albumId)}/catalog`,
        true
      )
      const mappedId = catMapJson?.data?.[0]?.id
      if (mappedId && /^\d+$/.test(String(mappedId))) {
        return String(mappedId)
      }
    }

    // 3. Resolve exact catalog album via any known track's catalogId (`/v1/catalog/:sf/songs/:songId?include=albums`)
    const seedTrackCatalogId =
      hintAlbum?.tracks?.find((t) => /^\d+$/.test(t.extra?.catalogId || ''))?.extra?.catalogId ||
      hintAlbum?.tracks?.find((t) => /^\d+$/.test(t.id))?.id ||
      (() => {
        const libTracks = Array.isArray(libraryAlbumObj?.relationships?.tracks?.data)
          ? libraryAlbumObj.relationships.tracks.data
          : []
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        for (const rt of libTracks as any[]) {
          const cid = rt?.attributes?.playParams?.catalogId || rt?.relationships?.catalog?.data?.[0]?.id
          if (cid && /^\d+$/.test(String(cid))) return String(cid)
        }
        return ''
      })()

    if (seedTrackCatalogId) {
      const songJson = await this.ampGet(
        `/v1/catalog/${sf}/songs/${encodeURIComponent(seedTrackCatalogId)}?include=albums`,
        false
      )
      const songAlbumId = songJson?.data?.[0]?.relationships?.albums?.data?.[0]?.id
      if (songAlbumId && /^\d+$/.test(String(songAlbumId))) {
        return String(songAlbumId)
      }
    }

    // 4. Fallback: search catalog albums by album title + artist name
    const title = String(libraryAlbumObj?.attributes?.name ?? hintAlbum?.title ?? '').trim()
    const artist = String(libraryAlbumObj?.attributes?.artistName ?? hintAlbum?.artist ?? '').trim()
    if (title && title !== '未知专辑') {
      const term = artist && artist !== '未知艺术家' ? `${title} ${artist}` : title
      const sJson = await this.ampGet(
        `/v1/catalog/${sf}/search?term=${encodeURIComponent(term)}&types=albums&limit=5`,
        false
      )
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const candidates: any[] = Array.isArray(sJson?.results?.albums?.data)
        ? sJson.results.albums.data
        : []
      const norm = (v: string) => v.toLowerCase().replace(/\s+/g, '')
      const exact =
        candidates.find(
          (c) =>
            norm(String(c?.attributes?.name ?? '')) === norm(title) &&
            (!artist || norm(String(c?.attributes?.artistName ?? '')).includes(norm(artist)))
        ) ??
        candidates.find((c) => norm(String(c?.attributes?.name ?? '')) === norm(title)) ??
        candidates[0]
      if (exact?.id && /^\d+$/.test(String(exact.id))) {
        return String(exact.id)
      }
    }

    return ''
  }

  async getAlbumDetail(albumId: string, hintAlbum?: Album): Promise<Album | null> {
    const sf = await this.ensureStorefront()
    const isLibraryId = albumId.startsWith('l.')
    const localCounts = this.ctx.db.getPlayCountMap('apple')

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let libraryAlbumObj: any = null
    if (isLibraryId) {
      const libJson = await this.ampGet(
        `/v1/me/library/albums/${encodeURIComponent(albumId)}?include=catalog,tracks`,
        true
      )
      libraryAlbumObj = libJson?.data?.[0] ?? null
    }

    // Always resolve to the full official Catalog Album so ALL tracks of the album are shown (not just collected ones!)
    const catalogAlbumId = await this.resolveCatalogAlbumId(sf, albumId, libraryAlbumObj, hintAlbum)

    if (catalogAlbumId) {
      const catJson = await this.ampGet(
        `/v1/catalog/${sf}/albums/${encodeURIComponent(catalogAlbumId)}`,
        false
      )
      const catAl = catJson?.data?.[0]
      if (catAl) {
        const attr = catAl.attributes ?? {}
        const coverUrl = formatAppleArtwork(attr.artwork?.url, 800) ?? hintAlbum?.coverUrl
        const year = attr.releaseDate
          ? Number.parseInt(String(attr.releaseDate).slice(0, 4), 10) || undefined
          : hintAlbum?.year
        const base: Partial<Album> = {
          id: albumId,
          title: String(attr.name ?? hintAlbum?.title ?? '未知专辑'),
          artist: String(attr.artistName ?? hintAlbum?.artist ?? '未知艺术家'),
          coverUrl,
          year
        }

        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const rawTracks: any[] = Array.isArray(catAl.relationships?.tracks?.data)
          ? [...catAl.relationships.tracks.data]
          : []
        let nextPath: string | null =
          typeof catAl.relationships?.tracks?.next === 'string'
            ? catAl.relationships.tracks.next
            : null
        for (let p = 0; p < 3 && nextPath; p++) {
          const nextJson = await this.ampGet(nextPath, false)
          if (Array.isArray(nextJson?.data) && nextJson.data.length > 0) {
            rawTracks.push(...nextJson.data)
            nextPath = typeof nextJson.next === 'string' ? nextJson.next : null
          } else {
            break
          }
        }

        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const tracks: Track[] = rawTracks.map((raw: any) => {
          const t = mapAppleTrack(raw, base)
          t.playCount = localCounts.get(t.id) ?? 0
          return t
        })

        return {
          id: albumId,
          source: 'apple',
          title: base.title!,
          artist: base.artist!,
          coverUrl,
          year,
          genre: Array.isArray(attr.genreNames)
            ? String(attr.genreNames[0] ?? '')
            : hintAlbum?.genre,
          trackCount: tracks.length,
          totalPlayCount: tracks.reduce((s, t) => s + (t.playCount ?? 0), 0),
          collectedTrackCount: hintAlbum?.collectedTrackCount ?? tracks.length,
          isExplicitlyCollected: hintAlbum?.isExplicitlyCollected,
          tracks
        }
      }
    }

    // Fallback for uploaded/user-only library albums with no Apple Catalog counterpart
    const al = libraryAlbumObj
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
    let rawTracks = Array.isArray(al.relationships?.tracks?.data)
      ? al.relationships.tracks.data
      : []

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

  private capTracksPerArtist(tracks: Track[], maxPerArtist: number): Track[] {
    const counts = new Map<string, number>()
    const out: Track[] = []
    for (const t of tracks) {
      const key = (t.artist || '').split(/\s*(?:\/|&|,|、)\s*/)[0]?.trim().toLowerCase() || 'unknown'
      const cur = counts.get(key) ?? 0
      if (cur >= maxPerArtist) continue
      counts.set(key, cur + 1)
      out.push(t)
    }
    return out
  }

  private filterUncollected(tracks: Track[], extraExcludeIds?: Set<string>): Track[] {
    const out: Track[] = []
    const seenIds = new Set<string>()
    const seenKeys = new Set<string>()
    for (const t of tracks) {
      if (!t?.id || !t.title) continue
      if (this.exploreCollectedIds.has(t.id) || extraExcludeIds?.has(t.id)) continue
      const k = trackDedupKey(t)
      if (this.exploreCollectedKeys.has(k)) continue
      if (seenIds.has(t.id) || seenKeys.has(k)) continue
      seenIds.add(t.id)
      seenKeys.add(k)
      out.push(t)
    }
    return out
  }

  private async resolveCatalogArtistId(sf: string, artistName: string): Promise<string | null> {
    const clean = artistName.trim()
    if (!clean || clean === '未知艺术家') return null
    const json = await this.ampGet(
      `/v1/catalog/${sf}/search?term=${encodeURIComponent(clean)}&types=artists&limit=3`,
      false
    ).catch(() => null)
    const list = Array.isArray(json?.results?.artists?.data) ? json.results.artists.data : []
    if (list.length === 0) return null
    const lower = clean.toLowerCase()
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const exact = list.find((a: any) => String(a?.attributes?.name ?? '').trim().toLowerCase() === lower)
    return String((exact ?? list[0]).id ?? '') || null
  }

  async getExploreFeed(refreshSeed = 0): Promise<ExploreFeed> {
    const sf = await this.ensureStorefront()
    const localCounts = this.ctx.db.getPlayCountMap('apple')
    const loggedIn = Boolean(this.isCompanionLoggedIn() || this.getUserToken())

    // 1. Gather user's collected library + recent listening history to accurately analyze taste & exclude collected songs
    const libraryTracks: Track[] = []
    const recentTracks: Track[] = []
    const collectedGenreCounts = new Map<string, number>()

    if (loggedIn) {
      const [libP0, libP1, libP2, recentJson, heavyJson, libAlbumsJson] = await Promise.all([
        this.ampGet('/v1/me/library/songs?limit=100&offset=0&include=catalog', true).catch(() => null),
        this.ampGet('/v1/me/library/songs?limit=100&offset=100&include=catalog', true).catch(() => null),
        this.ampGet('/v1/me/library/songs?limit=100&offset=200&include=catalog', true).catch(() => null),
        this.ampGet('/v1/me/recent/played/tracks?limit=30', true).catch(() => null),
        this.ampGet('/v1/me/history/heavy-rotation?limit=20', true).catch(() => null),
        this.ampGet('/v1/me/library/albums?limit=100&include=catalog', true).catch(() => null)
      ])

      for (const page of [libP0, libP1, libP2]) {
        const items = Array.isArray(page?.data) ? page.data : []
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        for (const raw of items as any[]) {
          const t = mapAppleTrack(raw)
          t.playCount = localCounts.get(t.id) ?? 0
          t.liked = true
          libraryTracks.push(t)
          const genres: string[] = Array.isArray(raw?.relationships?.catalog?.data?.[0]?.attributes?.genreNames)
            ? raw.relationships.catalog.data[0].attributes.genreNames
            : Array.isArray(raw?.attributes?.genreNames)
              ? raw.attributes.genreNames
              : []
          for (const g of genres) {
            const gs = String(g || '').trim()
            if (gs && gs.toLowerCase() !== 'music' && gs !== '音乐') {
              collectedGenreCounts.set(gs, (collectedGenreCounts.get(gs) ?? 0) + 1)
            }
          }
        }
      }

      const rawRecent = Array.isArray(recentJson?.data) ? recentJson.data : []
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      for (const raw of rawRecent as any[]) {
        const t = mapAppleTrack(raw)
        t.playCount = localCounts.get(t.id) ?? 0
        recentTracks.push(t)
      }

      // Also extract genres from heavy rotation & library albums
      const albumItems = [
        ...(Array.isArray(libAlbumsJson?.data) ? libAlbumsJson.data : []),
        ...(Array.isArray(heavyJson?.data) ? heavyJson.data : [])
      ]
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      for (const al of albumItems as any[]) {
        const genres: string[] = Array.isArray(al?.relationships?.catalog?.data?.[0]?.attributes?.genreNames)
          ? al.relationships.catalog.data[0].attributes.genreNames
          : Array.isArray(al?.attributes?.genreNames)
            ? al.attributes.genreNames
            : []
        for (const g of genres) {
          const gs = String(g || '').trim()
          if (gs && gs.toLowerCase() !== 'music' && gs !== '音乐') {
            collectedGenreCounts.set(gs, (collectedGenreCounts.get(gs) ?? 0) + 1)
          }
        }
      }
    }

    // Build strict exclusion sets of all already-collected tracks
    this.exploreCollectedIds.clear()
    this.exploreCollectedKeys.clear()
    for (const t of libraryTracks) {
      this.exploreCollectedIds.add(t.id)
      this.exploreCollectedKeys.add(trackDedupKey(t))
    }

    // Rank user's favorite artists from library + recent listening + local play counts
    const artistWeight = new Map<string, number>()
    const addArtistWeight = (artistStr: string, w: number) => {
      for (const part of (artistStr || '').split(/\s*(?:\/|&|,|、|feat\.?|ft\.?)\s*/i)) {
        const name = part.trim()
        if (!name || name === '未知艺术家' || name.length < 2) continue
        artistWeight.set(name, (artistWeight.get(name) ?? 0) + w)
      }
    }
    for (const t of libraryTracks) {
      addArtistWeight(t.artist, 1 + Math.min(6, (t.playCount ?? 0) * 0.6))
    }
    for (const t of recentTracks) {
      addArtistWeight(t.artist, 1.5)
    }

    const rankedArtists = Array.from(artistWeight.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([name]) => name)
    const rankedGenres = Array.from(collectedGenreCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([g]) => g)

    this.exploreSeedArtists = rankedArtists.slice(0, 16)
    this.exploreSeedGenres = rankedGenres.slice(0, 8)

    const dateLabel = getTodayDateLabel()
    const seed = `apple-${dateLabel}-${refreshSeed}`

    // Rotate seed artists slightly on refresh so each refresh surfaces fresh uncollected songs
    const pickedSeedArtists = seededShuffle(rankedArtists.slice(0, 14), `${seed}-artists`).slice(0, 6)
    const pickedSeedGenres = seededShuffle(rankedGenres.slice(0, 6), `${seed}-genres`).slice(0, 3)

    // 2. Multi-channel personalized uncollected discovery in parallel
    const [recsJson, chartsJson, resolvedArtistIds] = await Promise.all([
      loggedIn
        ? this.ampGet('/v1/me/recommendations?limit=20&types=playlists,albums', true).catch(() => null)
        : Promise.resolve(null),
      this.ampGet(`/v1/catalog/${sf}/charts?types=songs&limit=50`, false).catch(() => null),
      Promise.all(pickedSeedArtists.map((name) => this.resolveCatalogArtistId(sf, name)))
    ])

    const validSeedArtistIds = Array.from(new Set(resolvedArtistIds.filter((id): id is string => Boolean(id))))

    // Extract Apple Music official personalized playlists & albums from /v1/me/recommendations
    const recommendedPlaylists: Playlist[] = []
    const recCatalogPlaylistIds: string[] = []
    const recCatalogAlbumIds: string[] = []
    const seenPlIds = new Set<string>()

    const recGroups = Array.isArray(recsJson?.data) ? recsJson.data : []
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    for (const group of recGroups as any[]) {
      const contents = Array.isArray(group?.relationships?.contents?.data)
        ? group.relationships.contents.data
        : []
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      for (const item of contents as any[]) {
        const type = String(item?.type ?? '')
        const id = String(item?.id ?? '')
        if (!id) continue
        if (type === 'playlists' && id.startsWith('pl.') && !seenPlIds.has(id)) {
          seenPlIds.add(id)
          recommendedPlaylists.push({
            id,
            source: 'apple',
            title: String(item.attributes?.name ?? 'Apple Music 推荐歌单'),
            creator: String(item.attributes?.curatorName ?? 'Apple Music'),
            coverUrl: formatAppleArtwork(item.attributes?.artwork?.url, 600),
            trackCount: Number(item.attributes?.trackCount ?? 0)
          })
          recCatalogPlaylistIds.push(id)
        } else if (type === 'albums' && /^\d+$/.test(id) && recCatalogAlbumIds.length < 4) {
          recCatalogAlbumIds.push(id)
        }
      }
    }

    // Channel A (personal recs playlists/albums) + Channel B (similar artists) + Channel C (favorite artist deep cuts/latest) + Channel D (genre catalog search)
    const [recPlaylistTrackBatches, recAlbumTrackBatches, similarArtistsBatches, favArtistTopBatches, favArtistLatestBatches, genreSearchBatches] =
      await Promise.all([
        Promise.all(
          seededShuffle(recCatalogPlaylistIds, `${seed}-recpl`)
            .slice(0, 4)
            .map((pid) =>
              this.ampGet(`/v1/catalog/${sf}/playlists/${encodeURIComponent(pid)}/tracks?limit=30`, false)
                .then((j) => (Array.isArray(j?.data) ? j.data.map((s: unknown) => mapAppleTrack(s)) : []))
                .catch(() => [] as Track[])
            )
        ),
        Promise.all(
          recCatalogAlbumIds.slice(0, 3).map((aid) =>
            this.ampGet(`/v1/catalog/${sf}/albums/${encodeURIComponent(aid)}/tracks?limit=20`, false)
              .then((j) => (Array.isArray(j?.data) ? j.data.map((s: unknown) => mapAppleTrack(s)) : []))
              .catch(() => [] as Track[])
          )
        ),
        Promise.all(
          validSeedArtistIds.slice(0, 5).map((aid) =>
            this.ampGet(`/v1/catalog/${sf}/artists/${encodeURIComponent(aid)}/view/similar-artists?limit=8`, false)
              .then((j) =>
                Array.isArray(j?.data)
                  ? // eslint-disable-next-line @typescript-eslint/no-explicit-any
                    (j.data as any[]).map((a) => String(a?.id ?? '')).filter(Boolean)
                  : []
              )
              .catch(() => [] as string[])
          )
        ),
        Promise.all(
          validSeedArtistIds.slice(0, 5).map((aid) =>
            this.ampGet(`/v1/catalog/${sf}/artists/${encodeURIComponent(aid)}/view/top-songs?limit=20`, false)
              .then((j) => (Array.isArray(j?.data) ? j.data.map((s: unknown) => mapAppleTrack(s)) : []))
              .catch(() => [] as Track[])
          )
        ),
        Promise.all(
          validSeedArtistIds.slice(0, 4).map((aid) =>
            this.ampGet(`/v1/catalog/${sf}/artists/${encodeURIComponent(aid)}/view/latest-release?include=tracks`, false)
              .then(async (j) => {
                const relAlbum = j?.data?.[0]
                if (!relAlbum?.id) return [] as Track[]
                const tracksData = relAlbum?.relationships?.tracks?.data
                if (Array.isArray(tracksData) && tracksData.length > 0) {
                  return tracksData.map((s: unknown) => mapAppleTrack(s))
                }
                const alTracks = await this.ampGet(
                  `/v1/catalog/${sf}/albums/${encodeURIComponent(String(relAlbum.id))}/tracks?limit=15`,
                  false
                ).catch(() => null)
                return Array.isArray(alTracks?.data) ? alTracks.data.map((s: unknown) => mapAppleTrack(s)) : []
              })
              .catch(() => [] as Track[])
          )
        ),
        Promise.all(
          pickedSeedGenres.slice(0, 3).map((genre) =>
            this.ampGet(
              `/v1/catalog/${sf}/search?term=${encodeURIComponent(genre)}&types=songs&limit=25`,
              false
            )
              .then((j) =>
                Array.isArray(j?.results?.songs?.data)
                  ? j.results.songs.data.map((s: unknown) => mapAppleTrack(s))
                  : []
              )
              .catch(() => [] as Track[])
          )
        )
      ])

    // Fetch top songs from discovered similar artists (huge source of high-taste uncollected new songs!)
    const seedIdSet = new Set(validSeedArtistIds)
    const uniqueSimilarArtistIds = Array.from(new Set(similarArtistsBatches.flat())).filter(
      (id) => !seedIdSet.has(id)
    )
    const pickedSimilarArtistIds = seededShuffle(uniqueSimilarArtistIds, `${seed}-simar`).slice(0, 10)
    const similarArtistTrackBatches = await Promise.all(
      pickedSimilarArtistIds.map((simId) =>
        this.ampGet(`/v1/catalog/${sf}/artists/${encodeURIComponent(simId)}/view/top-songs?limit=10`, false)
          .then((j) => (Array.isArray(j?.data) ? j.data.map((s: unknown) => mapAppleTrack(s)) : []))
          .catch(() => [] as Track[])
      )
    )

    const chartSongs: Track[] = (
      Array.isArray(chartsJson?.results?.songs?.[0]?.data) ? chartsJson.results.songs[0].data : []
    ).map((s: unknown) => mapAppleTrack(s))

    // Assemble prioritized uncollected pools (strictly excluding already-collected library tracks!)
    const personalizedRecTracks = this.filterUncollected([
      ...recPlaylistTrackBatches.flat(),
      ...recAlbumTrackBatches.flat()
    ])
    const similarArtistTracks = this.filterUncollected(similarArtistTrackBatches.flat())
    const favDeepCutTracks = this.filterUncollected([
      ...favArtistLatestBatches.flat(),
      ...favArtistTopBatches.flat()
    ])
    const genreDiscoveryTracks = this.filterUncollected(genreSearchBatches.flat())
    const uncollectedChartTracks = this.filterUncollected(chartSongs)

    // Interleave pools for rich, high-taste, low-repetition uncollected discovery
    const combinedUncollected = this.filterUncollected([
      ...seededShuffle(personalizedRecTracks, `${seed}-p1`),
      ...seededShuffle(similarArtistTracks, `${seed}-p2`),
      ...seededShuffle(favDeepCutTracks, `${seed}-p3`),
      ...seededShuffle(genreDiscoveryTracks, `${seed}-p4`),
      ...seededShuffle(uncollectedChartTracks, `${seed}-p5`)
    ])

    // Save full uncollected pool (100-250+ songs) for endless Guess You Like auto-append
    this.exploreCandidatePool = combinedUncollected
    this.explorePoolUpdatedAt = Date.now()

    // Fallback to chartSongs only if somehow uncollected pool is completely empty (e.g. offline/unlogged)
    const workingPool = combinedUncollected.length > 0 ? combinedUncollected : dedupeTracks(chartSongs)

    // Daily 30: balanced mix of personal recs + similar artists + fav artist deep cuts (all uncollected, max 2/artist)
    const dailyInterleaved = this.capTracksPerArtist(
      this.filterUncollected([
        ...seededShuffle(personalizedRecTracks, `${seed}-d-rec`).slice(0, 14),
        ...seededShuffle(similarArtistTracks, `${seed}-d-sim`).slice(0, 14),
        ...seededShuffle(favDeepCutTracks, `${seed}-d-fav`).slice(0, 10),
        ...seededShuffle(genreDiscoveryTracks, `${seed}-d-gen`).slice(0, 8),
        ...workingPool
      ]),
      2
    )
    const daily30 = (dailyInterleaved.length >= 12 ? dailyInterleaved : workingPool).slice(0, 30)
    const dailyKeys = new Set(daily30.map(trackDedupKey))

    // Guess You Like: 20 fresh uncollected tracks distinct from daily30 where possible
    const guessPool = this.capTracksPerArtist(
      seededShuffle(
        workingPool.filter((t) => !dailyKeys.has(trackDedupKey(t))),
        `${seed}-guess`
      ),
      2
    )
    const guessYouLike = (
      guessPool.length >= 16
        ? guessPool
        : [...guessPool, ...seededShuffle(workingPool, `${seed}-guess-fill`)]
    ).slice(0, 20)
    const usedKeys = new Set([...dailyKeys, ...guessYouLike.map(trackDedupKey)])

    // Similar Tracks ("口味延展 / 相似风格"): heavily focused on similar artists & favorite artist uncollected deep cuts
    const simPriority = this.capTracksPerArtist(
      seededShuffle(
        this.filterUncollected([...similarArtistTracks, ...favDeepCutTracks, ...genreDiscoveryTracks]).filter(
          (t) => !usedKeys.has(trackDedupKey(t))
        ),
        `${seed}-sim`
      ),
      2
    )
    const similarTracks = (
      simPriority.length >= 12
        ? simPriority
        : seededShuffle(
            workingPool.filter((t) => !dailyKeys.has(trackDedupKey(t))),
            `${seed}-sim-fb`
          )
    ).slice(0, 24)

    // Top 30 Days: user's recent heavy listening or chart songs
    const top30Source = dedupeTracks([...recentTracks, ...libraryTracks.slice(0, 30)])
    const top30Days = (top30Source.length >= 8 ? top30Source : chartSongs).slice(0, 30)

    const tasteBase = libraryTracks.length > 0 ? libraryTracks : recentTracks.length > 0 ? recentTracks : workingPool
    return {
      source: 'apple',
      dateLabel,
      tasteProfile: analyzeTasteProfile(tasteBase, localCounts),
      daily30: daily30.map((t) => this.decorateTrackFlags(t)),
      guessYouLike: guessYouLike.map((t) => this.decorateTrackFlags(t)),
      top30Days: top30Days.map((t) => this.decorateTrackFlags(t)),
      similarTracks: similarTracks.map((t) => this.decorateTrackFlags(t)),
      similarPlaylists: recommendedPlaylists.slice(0, 12),
      generatedAt: Date.now()
    }
  }

  async getGuessYouLikeBatch(excludeSongIds: string[] = []): Promise<Track[]> {
    const excludeSet = new Set(excludeSongIds)
    const stale = Date.now() - this.explorePoolUpdatedAt > 20 * 60_000

    // Refresh pool if empty or stale
    if (this.exploreCandidatePool.length === 0 || stale) {
      await this.getExploreFeed(Math.floor(Math.random() * 10_000)).catch(() => null)
    }

    let fresh = this.filterUncollected(this.exploreCandidatePool, excludeSet)

    // If cached pool is running low (< 12 unplayed songs), dynamically expand using another wave of similar artists / genres
    if (fresh.length < 12) {
      const sf = await this.ensureStorefront()
      const seed = `apple-batch-${Date.now()}`
      const extraArtists = seededShuffle(this.exploreSeedArtists, seed).slice(0, 3)
      const extraGenres = seededShuffle(this.exploreSeedGenres, `${seed}-g`).slice(0, 2)

      const artistIds = (
        await Promise.all(extraArtists.map((name) => this.resolveCatalogArtistId(sf, name)))
      ).filter((id): id is string => Boolean(id))

      const simIdBatches = await Promise.all(
        artistIds.map((aid) =>
          this.ampGet(`/v1/catalog/${sf}/artists/${encodeURIComponent(aid)}/view/similar-artists?limit=12`, false)
            .then((j) =>
              Array.isArray(j?.data)
                ? // eslint-disable-next-line @typescript-eslint/no-explicit-any
                  (j.data as any[]).map((a) => String(a?.id ?? '')).filter(Boolean)
                : []
            )
            .catch(() => [] as string[])
        )
      )
      const pickedSims = seededShuffle(Array.from(new Set(simIdBatches.flat())), `${seed}-s`).slice(0, 6)
      const [simBatches, genreBatches] = await Promise.all([
        Promise.all(
          pickedSims.map((simId) =>
            this.ampGet(`/v1/catalog/${sf}/artists/${encodeURIComponent(simId)}/view/top-songs?limit=12`, false)
              .then((j) => (Array.isArray(j?.data) ? j.data.map((s: unknown) => mapAppleTrack(s)) : []))
              .catch(() => [] as Track[])
          )
        ),
        Promise.all(
          extraGenres.map((g) =>
            this.ampGet(`/v1/catalog/${sf}/search?term=${encodeURIComponent(g)}&types=songs&limit=25&offset=25`, false)
              .then((j) =>
                Array.isArray(j?.results?.songs?.data)
                  ? j.results.songs.data.map((s: unknown) => mapAppleTrack(s))
                  : []
              )
              .catch(() => [] as Track[])
          )
        )
      ])

      const newlyDiscovered = this.filterUncollected([...simBatches.flat(), ...genreBatches.flat()])
      if (newlyDiscovered.length > 0) {
        this.exploreCandidatePool = this.filterUncollected([...this.exploreCandidatePool, ...newlyDiscovered])
        fresh = this.filterUncollected(this.exploreCandidatePool, excludeSet)
      }
    }

    return this.capTracksPerArtist(seededShuffle(fresh, `am-gyl-${Date.now()}`), 2).slice(0, 15)
  }

  /**
   * Heart button on Apple Music -> sync song to the user's Apple Music Library ("资料库").
   */
  async toggleLikeTrack(track: Track, targetLiked: boolean): Promise<LikeSyncResult> {
    if (!this.getCred() && !this.isCompanionLoggedIn()) {
      return { ok: false, liked: !targetLiked, synced: false, message: '请先登录 Apple Music' }
    }
    const { id, isLibrary } = this.resolveSongMutationId(track)
    if (!id) {
      return { ok: false, liked: !targetLiked, synced: false, message: '缺少 Apple Music 曲目 ID' }
    }

    if (targetLiked) {
      if (isLibrary) {
        this.libraryTrackIds.add(id)
        return { ok: true, liked: true, synced: true, message: '该曲目已在 Apple Music 资料库中' }
      }
      let ok = false
      let status = 0
      let returnedLibId = ''
      if (this.isCompanionLoggedIn() && this.companion) {
        const devToken = (await getAppleMusicToken(this.ctx.cache).catch(() => null)) ?? undefined
        const addRes = await this.companion.addToLibrary(id, devToken)
        ok = addRes.ok
        status = addRes.status
        returnedLibId = addRes.librarySongId ?? ''
      } else {
        const res = await this.ampRequest('v1/me/library', {
          method: 'POST',
          query: { 'ids[songs]': id, representation: 'resources' },
          body: undefined,
          requireUser: true
        })
        ok = res.ok
        status = res.status
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const first = (res.data as any)?.data?.[0]
        if (first && typeof first.id === 'string' && first.id.startsWith('i.')) {
          returnedLibId = first.id
        }
      }
      if (!ok) {
        return {
          ok: false,
          liked: false,
          synced: false,
          message:
            status === 401
              ? 'Apple Music 登录已过期，请重新登录'
              : `同步进 Apple Music 资料库失败（HTTP ${status || '网络异常'}）`
        }
      }
      this.libraryTrackIds.add(id)
      this.libraryTrackIds.add(track.id)
      if (returnedLibId) {
        this.libraryTrackIds.add(returnedLibId)
        this.librarySongIdByCatalogId.set(id, returnedLibId)
      }
      const nextAddedEntry: Track = {
        ...track,
        liked: true,
        extra: {
          ...(track.extra ?? {}),
          catalogId: id,
          ...(returnedLibId ? { librarySongId: returnedLibId } : {})
        }
      }
      this.recentlyAddedLibraryTracks = [
        nextAddedEntry,
        ...this.recentlyAddedLibraryTracks.filter(
          (t) => t.id !== track.id && t.extra?.catalogId !== id
        )
      ].slice(0, 60)
      this.ctx.emitLibraryChanged('apple')
      // Apple Music's POST /v1/me/library returns 202 Accepted asynchronously; trigger a follow-up sync
      // once the cloud job commits so 「资料库」 and the Home shelf display the new track automatically.
      setTimeout(() => {
        this.ctx.emitLibraryChanged('apple')
      }, 2200)
      return { ok: true, liked: true, synced: true, message: '已同步添加进 Apple Music 资料库' }
    }

    // Removing from Apple Music library requires the `i.xxx` library song id
    const libId =
      track.extra?.librarySongId ||
      (track.id.startsWith('i.') ? track.id : this.librarySongIdByCatalogId.get(id))
    if (!libId) {
      return {
        ok: false,
        liked: true,
        synced: false,
        message: '请在「资料库」歌单或 Apple Music 客户端中移出该歌曲'
      }
    }
    const delRes = await this.ampRequest(`v1/me/library/songs/${encodeURIComponent(libId)}`, {
      method: 'DELETE',
      requireUser: true
    })
    if (!delRes.ok && delRes.status !== 404) {
      return {
        ok: false,
        liked: true,
        synced: false,
        message: `从资料库移除失败（HTTP ${delRes.status || '网络异常'}）`
      }
    }
    this.libraryTrackIds.delete(id)
    this.libraryTrackIds.delete(libId)
    this.librarySongIdByCatalogId.delete(id)
    this.recentlyAddedLibraryTracks = this.recentlyAddedLibraryTracks.filter(
      (t) => t.id !== track.id && t.id !== libId && t.extra?.catalogId !== id
    )
    this.ctx.emitLibraryChanged('apple')
    return { ok: true, liked: false, synced: true, message: '已从 Apple Music 资料库移出' }
  }

  /**
   * Star (⭐) button on Apple Music -> native Apple Music Favorite, syncing directly with
   * Apple Music's「喜爱的歌曲」(Favorite Songs) playlist (Folia `companionFavorites.cjs` parity).
   */
  async toggleFavoriteTrack(track: Track, targetFavorited: boolean): Promise<FavoriteSyncResult> {
    if (!this.getCred() && !this.isCompanionLoggedIn()) {
      return {
        ok: false,
        favorited: !targetFavorited,
        synced: false,
        message: '请先登录 Apple Music'
      }
    }
    const { id, isLibrary } = this.resolveSongMutationId(track)
    if (!id) {
      return {
        ok: false,
        favorited: !targetFavorited,
        synced: false,
        message: '缺少 Apple Music 曲目 ID'
      }
    }

    const queryKey = isLibrary ? 'ids[library-songs]' : 'ids[songs]'
    const favRes = await this.ampRequest('v1/me/favorites', {
      method: targetFavorited ? 'POST' : 'DELETE',
      query: { [queryKey]: id },
      requireUser: true
    })

    let ok = favRes.ok
    // Folia parity: fallback to ratings endpoint when Apple refuses favorites shape for library/upload tracks
    const refusedShape = [400, 403, 404, 405, 422].includes(favRes.status)
    if (!ok && (refusedShape || isLibrary)) {
      const ratingPath = `v1/me/ratings/${isLibrary ? 'library-songs' : 'songs'}/${encodeURIComponent(id)}`
      const ratingRes = await this.ampRequest(ratingPath, {
        method: targetFavorited ? 'PUT' : 'DELETE',
        body: targetFavorited ? { type: 'rating', attributes: { value: 1 } } : undefined,
        requireUser: true
      })
      ok = ratingRes.ok || (!targetFavorited && ratingRes.status === 404)
    }

    if (!ok) {
      return {
        ok: false,
        favorited: !targetFavorited,
        synced: false,
        message:
          favRes.status === 401
            ? 'Apple Music 登录已过期，请重新登录'
            : `同步 Apple Music 喜爱状态失败（HTTP ${favRes.status || '网络异常'}）`
      }
    }

    if (targetFavorited) {
      this.favoriteTrackIds.add(id)
      this.favoriteTrackIds.add(track.id)
    } else {
      this.favoriteTrackIds.delete(id)
      this.favoriteTrackIds.delete(track.id)
    }
    this.ctx.emitLibraryChanged('apple')
    return {
      ok: true,
      favorited: targetFavorited,
      synced: true,
      message: targetFavorited
        ? '已点亮喜爱并同步至 Apple Music「喜爱的歌曲」'
        : '已取消喜爱并从「喜爱的歌曲」移除'
    }
  }

  /**
   * Add a track to an Apple Music playlist (Folia `companionPlaylist.cjs` parity).
   * Also supports adding into「资料库」(`am-library-songs`) and「喜爱的歌曲」(`isLikedPlaylist`).
   */
  async addTrackToPlaylist(playlist: Playlist, track: Track): Promise<PlaylistMutationResult> {
    if (!this.getCred() && !this.isCompanionLoggedIn()) {
      return { ok: false, synced: false, message: '请先登录 Apple Music' }
    }
    if (playlist.id === 'am-library-songs') {
      const res = await this.toggleLikeTrack(track, true)
      return { ok: res.ok, synced: res.synced, message: res.message }
    }
    if (playlist.isLikedPlaylist) {
      const res = await this.toggleFavoriteTrack(track, true)
      return { ok: res.ok, synced: res.synced, message: res.message }
    }

    const { id, isLibrary } = this.resolveSongMutationId(track)
    if (!id) {
      return { ok: false, synced: false, message: '无法获取有效的 Apple Music 曲目 ID' }
    }

    const path = `v1/me/library/playlists/${encodeURIComponent(playlist.id)}/tracks`
    const res = await this.ampRequest(path, {
      method: 'POST',
      query: { representation: 'resources' },
      body: {
        data: [{ id, type: isLibrary ? 'library-songs' : 'songs' }]
      },
      requireUser: true
    })
    if (!res.ok) {
      return {
        ok: false,
        synced: false,
        message:
          res.status === 401
            ? 'Apple Music 登录已过期，请重新登录'
            : res.status === 403 || res.status === 405
              ? '该 Apple Music 歌单为只读或智能歌单，无法直接写入'
              : `添加到 Apple Music 歌单失败（HTTP ${res.status || '网络异常'}）`
      }
    }
    this.ctx.emitLibraryChanged('apple')
    return { ok: true, synced: true, message: `已添加到 Apple Music 歌单「${playlist.title}」` }
  }

  /**
   * Create a new editable playlist in the user's Apple Music Library.
   */
  async createPlaylist(title: string): Promise<CreatePlaylistResult> {
    if (!this.getCred() && !this.isCompanionLoggedIn()) {
      return { ok: false, message: '请先登录 Apple Music' }
    }
    const name = title.trim()
    if (!name) {
      return { ok: false, message: '歌单名称不能为空' }
    }
    const res = await this.ampRequest('v1/me/library/playlists', {
      method: 'POST',
      body: {
        attributes: {
          name
        }
      },
      requireUser: true
    })
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const createdRaw = (res.data as any)?.data?.[0]
    const createdId = String(createdRaw?.id ?? '').trim()
    if (!res.ok || !createdId) {
      return {
        ok: false,
        message: `创建 Apple Music 歌单失败（HTTP ${res.status || '网络异常'}）`
      }
    }
    this.ctx.emitLibraryChanged('apple')
    return {
      ok: true,
      playlist: {
        id: createdId,
        source: 'apple',
        title: String(createdRaw?.attributes?.name ?? name),
        creator: this.getCred()?.profile?.nickname || 'Apple Music',
        trackCount: 0,
        canEdit: true
      }
    }
  }

  /**
   * Apple Music playback runs inside the official WebView2 `music.apple.com` MusicKit JS session,
   * so Apple servers natively sync Recently Played, play counts, and Replay without extra calls.
   */
  async scrobblePlay(): Promise<boolean> {
    return this.isCompanionLoggedIn() || Boolean(this.getCred())
  }

  async resolveTracksByIds(trackIds: string[]): Promise<Map<string, Track>> {
    const result = new Map<string, Track>()
    const uniqueIds = Array.from(new Set(trackIds.map((id) => id.trim()).filter(Boolean)))
    if (uniqueIds.length === 0) return result

    const numericIds = uniqueIds.filter((id) => /^\d+$/.test(id))
    const fetchItunesBatch = async (ids: string[], country: string): Promise<void> => {
      for (let i = 0; i < ids.length; i += 50) {
        const chunk = ids.slice(i, i + 50)
        try {
          const url = `https://itunes.apple.com/lookup?id=${encodeURIComponent(chunk.join(','))}&entity=song&country=${country}`
          const resp = await fetch(url, { signal: AbortSignal.timeout(8000) })
          if (!resp.ok) continue
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const json = (await resp.json()) as { results?: any[] }
          for (const item of json.results ?? []) {
            if (item?.wrapperType !== 'track' || !item?.trackId) continue
            const tid = String(item.trackId)
            if (result.has(tid)) continue
            const artwork = String(item.artworkUrl100 ?? item.artworkUrl60 ?? '')
              .replace(/\/\d+x\d+bb\./, '/600x600bb.')
            const year =
              typeof item.releaseDate === 'string' && /^\d{4}/.test(item.releaseDate)
                ? Number(item.releaseDate.slice(0, 4))
                : undefined
            result.set(tid, {
              id: tid,
              source: 'apple',
              title: String(item.trackName ?? '未知曲目'),
              artist: String(item.artistName ?? '未知艺术家'),
              albumId: String(item.collectionId ?? `apple-al-${tid}`),
              albumTitle: String(item.collectionName ?? '未知专辑'),
              duration: Math.round(Number(item.trackTimeMillis ?? 0) / 1000),
              trackNo: item.trackNumber ? Number(item.trackNumber) : undefined,
              year,
              coverUrl: artwork || undefined,
              extra: {
                catalogId: tid,
                ...(item.collectionId ? { albumCatalogId: String(item.collectionId) } : {})
              }
            })
          }
        } catch {
          // continue
        }
      }
    }

    if (numericIds.length > 0) {
      await fetchItunesBatch(numericIds, 'cn')
      const missingNumeric = numericIds.filter((id) => !result.has(id))
      if (missingNumeric.length > 0) {
        await fetchItunesBatch(missingNumeric, 'us')
      }
    }

    // Check library playlists for any remaining library-scoped IDs (e.g. i.xxx)
    const remaining = new Set(uniqueIds.filter((id) => !result.has(id)))
    if (remaining.size > 0 && (this.isCompanionLoggedIn() || Boolean(this.getCred()))) {
      try {
        const playlists = await this.getPlaylists()
        for (const pl of playlists.slice(0, 3)) {
          if (remaining.size === 0) break
          const tracks = await this.getPlaylistTracks(pl.id).catch(() => [])
          for (const t of tracks) {
            if (remaining.has(t.id)) {
              result.set(t.id, t)
              remaining.delete(t.id)
            }
          }
        }
      } catch {
        // ignore
      }
    }

    return result
  }
}
