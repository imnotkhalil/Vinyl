import { randomBytes } from 'crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { dirname, join } from 'path'
import { app, net } from 'electron'
import {
  createBodianApi,
  type BodianApi,
  type BodianRequestFactory,
  type BodianSession,
  type BodianSessionStore
} from 'bodian-music-api'
import { LIKED_PLAYLIST_COVER_URL } from '../../shared/likedCover'
import { parseLrc } from '../../shared/lrcParser'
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
  PlaylistMutationResult,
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
import type { LikeSyncResult, OnlineMusicProvider, ProviderContext } from './types'

const BODIAN_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36'

function normalizeCover(url?: unknown): string | undefined {
  if (typeof url !== 'string' || !url.trim()) return undefined
  // Keep nested kwcdn.kuwo.cn URLs as-is (their cert doesn't cover multi-level subdomains), upgrade single-level *.kuwo.cn
  return url.trim().replace(/^http:\/\/(?=[\w-]+\.kuwo\.cn\/)/, 'https://')
}

function loadOrCreateBodianDeviceId(): string {
  try {
    const filePath = join(app.getPath('userData'), 'bodian-device-id')
    if (existsSync(filePath)) {
      const saved = readFileSync(filePath, 'utf8').trim()
      if (/^[0-9a-f]{32}$/i.test(saved)) {
        return saved.toLowerCase()
      }
    }
    const generated = randomBytes(16).toString('hex')
    mkdirSync(dirname(filePath), { recursive: true })
    writeFileSync(filePath, generated, 'utf8')
    return generated
  } catch {
    return randomBytes(16).toString('hex')
  }
}

/**
 * Parse Bodian's decoded AWLRC word-by-word text:
 *   [mm:ss.xxx]<relStartMs,durMs>字<relStartMs,durMs>字...
 */
function parseBodianWordByWordLrc(raw: string): LyricLine[] {
  const lines: LyricLine[] = []
  const lineTagRe = /^\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\](.*)$/
  const wordRe = /<(\d+),(\d+)>([^<]*)/g

  for (const rawLine of raw.split(/\r?\n/)) {
    const trimmed = rawLine.trim()
    if (!trimmed) continue
    const m = lineTagRe.exec(trimmed)
    if (!m) continue
    const mins = Number(m[1])
    const secs = Number(m[2])
    const fracStr = m[3]
    let frac = 0
    if (fracStr) {
      if (fracStr.length === 1) frac = Number(fracStr) / 10
      else if (fracStr.length === 2) frac = Number(fracStr) / 100
      else frac = Number(fracStr.slice(0, 3)) / 1000
    }
    const lineTime = mins * 60 + secs + frac
    const body = m[4] || ''

    wordRe.lastIndex = 0
    const words: LyricWord[] = []
    let plain = ''
    let wm: RegExpExecArray | null
    while ((wm = wordRe.exec(body)) !== null) {
      const relStartMs = Number(wm[1])
      const durMs = Number(wm[2])
      const text = wm[3] ?? ''
      if (!text) continue
      plain += text
      words.push({
        time: lineTime + Math.max(0, relStartMs) / 1000,
        duration: Math.max(0.05, durMs / 1000),
        text
      })
    }

    const cleanText = (plain || body.replace(/<\d+,\d+>/g, '')).trim()
    if (!cleanText) continue
    lines.push({
      time: lineTime,
      text: cleanText,
      words: words.length > 0 ? words : undefined
    })
  }

  lines.sort((a, b) => a.time - b.time)
  return lines
}

function mapQualityToBodian(q: AudioQuality): string {
  switch (q) {
    case 'hires':
    case 'lossless':
      return 'lossless'
    case 'high':
      return 'high'
    default:
      return 'standard'
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function mapBodianSong(raw: any, fallbackAlbum?: Partial<Album>): Track {
  const artistList: Array<{ id?: unknown; name?: unknown }> = Array.isArray(raw?.artists)
    ? raw.artists
    : [{ id: raw?.artistId, name: raw?.artist }]
  const artists = artistList
    .map((a) => String(a?.name ?? '').trim())
    .filter(Boolean)
  const singerMids = artistList
    .filter((a) => a?.name && a?.id)
    .map((a) => `${String(a.name).trim()}:${String(a.id).trim()}`)
    .join('|')

  const id = String(raw?.id ?? '')
  const freeSign = typeof raw?.freeSign === 'string'
    ? raw.freeSign
    : typeof raw?.fsig === 'string'
      ? raw.fsig
      : ''

  return {
    id: id || `bd-${Math.random().toString(36).slice(2)}`,
    source: 'bodian',
    title: String(raw?.songName || raw?.name || '未知曲目'),
    artist: artists.join(' / ') || fallbackAlbum?.artist || '未知艺术家',
    albumId: String(raw?.albumId || fallbackAlbum?.id || `bd-al-${id}`),
    albumTitle: String(raw?.album || fallbackAlbum?.title || '未知专辑'),
    duration: Math.max(0, Number(raw?.duration ?? 0)),
    coverUrl: normalizeCover(raw?.albumPic) ?? fallbackAlbum?.coverUrl,
    liked: false,
    extra: {
      freeSign,
      artistId: artistList[0]?.id ? String(artistList[0].id) : '',
      singerMids
    }
  }
}

export class BodianProvider implements OnlineMusicProvider {
  readonly source = 'bodian' as const
  private readonly ctx: ProviderContext
  private readonly api: BodianApi
  private readonly deviceId: string
  private sessionCache: BodianSession | null = null
  private sessionRevision = 0
  private playlistSourceMap = new Map<string, number>()
  private likedPlaylistId: string | null = null
  private likedTrackIds = new Set<string>()
  private activeQrKey: string | null = null

  constructor(ctx: ProviderContext) {
    this.ctx = ctx
    // Folia parity: deviceId MUST remain stable before login, after login, and across restarts
    // (never derived from userId, which breaks Bodian's devid/qimei36 session binding).
    this.deviceId = loadOrCreateBodianDeviceId()

    // Restore persisted Bodian session from Vinyl's encrypted CredentialVault
    const restored = this.readSessionFromVault()
    if (restored) {
      this.sessionCache = restored
    }

    const sessions: BodianSessionStore = {
      get revision() {
        return providerSelf.sessionRevision
      },
      get: () => this.sessionCache,
      set: (s: BodianSession) => {
        this.sessionCache = {
          uid: String(s.uid),
          token: String(s.token),
          user: {
            id: String(s.user?.id || s.uid),
            nickname: String(s.user?.nickname || `波点用户`),
            avatarUrl: normalizeCover(s.user?.avatarUrl) || ''
          }
        }
        this.sessionRevision += 1
        this.persistSessionToVault(this.sessionCache)
      },
      clear: () => {
        this.sessionCache = null
        this.sessionRevision += 1
        this.ctx.vault.delete('bodian')
      }
    }
    const providerSelf = this

    // Electron net.request supports GET with JSON body required by Bodian desktop API signature
    const requestFactory: BodianRequestFactory = (options, onResponse) => {
      const req = net.request({
        url: options.url,
        method: options.method
      })
      req.on('response', onResponse as never)
      return req as never
    }

    this.api = createBodianApi({
      deviceId: this.deviceId || randomBytes(16).toString('hex'),
      sessions,
      requestFactory
    })
  }

  private readSessionFromVault(): BodianSession | null {
    const cred = this.ctx.vault.get('bodian')
    if (!cred?.cookie || !cred.token) return null
    try {
      const parsed = JSON.parse(cred.cookie) as Partial<BodianSession>
      if (parsed && parsed.uid && parsed.token) {
        return {
          uid: String(parsed.uid),
          token: String(parsed.token),
          user: {
            id: String(parsed.user?.id || parsed.uid),
            nickname: String(parsed.user?.nickname || cred.profile?.nickname || '波点用户'),
            avatarUrl: String(parsed.user?.avatarUrl || cred.profile?.avatarUrl || '')
          }
        }
      }
    } catch {
      // Legacy Kuwo cookie format from old build -> require fresh Bodian QR login
    }
    return null
  }

  private persistSessionToVault(s: BodianSession): void {
    const profile: AuthUserProfile = {
      userId: s.uid,
      nickname: s.user.nickname || `波点用户 (${s.uid.slice(-4)})`,
      avatarUrl: normalizeCover(s.user.avatarUrl)
    }
    this.ctx.vault.set({
      source: 'bodian',
      cookie: JSON.stringify(s),
      token: s.token,
      profile,
      loginMethod: 'qr',
      updatedAt: Date.now()
    })
  }

  async getAuthStatus(): Promise<AuthStatus> {
    if (!this.sessionCache) {
      const restored = this.readSessionFromVault()
      if (restored) this.sessionCache = restored
    }
    const cred = this.ctx.vault.get('bodian')
    if (!this.sessionCache || !cred) {
      return { source: 'bodian', loggedIn: false }
    }
    // Validate local session identity via bodian-music-api's login_status (Folia parity)
    const statusRes = await this.api
      .request<{ id?: string; nickname?: string; avatarUrl?: string } | null>('login_status')
      .catch(() => null)
    if (statusRes && !statusRes.ok && statusRes.error.code === 'auth-required') {
      this.sessionCache = null
      this.ctx.vault.delete('bodian')
      return { source: 'bodian', loggedIn: false }
    }
    const user = statusRes?.ok && statusRes.data ? statusRes.data : this.sessionCache.user
    return {
      source: 'bodian',
      loggedIn: true,
      profile: {
        userId: this.sessionCache.uid,
        nickname: user.nickname || cred.profile?.nickname || '波点用户',
        avatarUrl: normalizeCover(user.avatarUrl) ?? cred.profile?.avatarUrl
      },
      loginMethod: 'qr',
      updatedAt: cred.updatedAt
    }
  }

  async startQrLogin(): Promise<QrLoginSession> {
    if (this.activeQrKey) {
      void this.api.request('login_qr_cancel', { key: this.activeQrKey }).catch(() => {})
      this.activeQrKey = null
    }
    const keyRes = await this.api.request<{ key?: string }>('login_qr_key')
    if (!keyRes.ok || !keyRes.data?.key) {
      throw new Error(keyRes.ok ? '获取波点音乐登录二维码失败' : keyRes.error.message || '获取波点二维码失败')
    }
    const key = String(keyRes.data.key)
    const imgRes = await this.api.request<{ imageUrl?: string }>('login_qr_create', { key })
    if (!imgRes.ok || !imgRes.data?.imageUrl) {
      throw new Error(imgRes.ok ? '生成波点音乐二维码图片失败' : imgRes.error.message || '生成波点二维码失败')
    }
    this.activeQrKey = key
    return {
      source: 'bodian',
      sessionId: key,
      qrDataUrl: String(imgRes.data.imageUrl),
      expiresAt: Date.now() + 5 * 60_000,
      message: '请使用波点音乐 App 扫一扫登录'
    }
  }

  async pollQrLogin(sessionId: string): Promise<QrPollResult> {
    const res = await this.api.request<{
      state?: string
      status?: string
      message?: string
      user?: { id?: string; nickname?: string; avatarUrl?: string }
    }>('login_qr_check', { key: sessionId })

    if (!res.ok) {
      return { status: 'error', message: res.error.message || '波点扫码状态检查失败' }
    }

    const st = String(res.data?.state ?? res.data?.status ?? 'waiting').toLowerCase()
    if (st === 'waiting') {
      return { status: 'waiting', message: '等待波点音乐 App 扫码...' }
    }
    if (st === 'scanned' || st === 'confirming') {
      return { status: 'scanned', message: '已扫码，请在手机端确认登录' }
    }
    if (st === 'expired') {
      this.activeQrKey = null
      return { status: 'expired', message: '二维码已过期，请点击刷新' }
    }
    if (st === 'confirmed' || st === 'success' || this.sessionCache) {
      this.activeQrKey = null
      const u = this.sessionCache?.user ?? res.data?.user
      const profile: AuthUserProfile = {
        userId: String(this.sessionCache?.uid || u?.id || 'bodian'),
        nickname: String(u?.nickname || '波点用户'),
        avatarUrl: normalizeCover(u?.avatarUrl)
      }
      this.ctx.emitLibraryChanged('bodian')
      return {
        status: 'confirmed',
        message: '波点音乐登录成功',
        profile
      }
    }
    return { status: 'error', message: res.data?.message || '波点扫码登录异常，请刷新二维码重试' }
  }

  async openWebLoginFallback(): Promise<AuthStatus> {
    throw new Error('波点音乐暂不支持网页登录，请直接使用上方波点音乐 App 二维码扫码登录')
  }

  async logout(): Promise<void> {
    this.activeQrKey = null
    this.playlistSourceMap.clear()
    this.likedPlaylistId = null
    this.likedTrackIds.clear()
    await this.api.request('logout').catch(() => {})
    this.sessionCache = null
    this.ctx.vault.delete('bodian')
    this.ctx.emitLibraryChanged('bodian')
  }

  private handleAuthError(errorCode?: string): void {
    if (errorCode === 'auth-required') {
      this.sessionCache = null
      this.likedPlaylistId = null
      this.ctx.vault.delete('bodian')
    }
  }

  async getPlaylists(): Promise<Playlist[]> {
    if (!this.sessionCache) return []
    const out: Playlist[] = []
    const seen = new Set<string>()

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const pushItem = (raw: any, isOwned: boolean, isLiked = false) => {
      if (!raw?.id) return
      const id = String(raw.id)
      if (seen.has(id)) return
      seen.add(id)
      const sourceType = Number(raw.sourceType ?? (isOwned ? 5 : 4))
      this.playlistSourceMap.set(id, sourceType)
      if (isLiked) this.likedPlaylistId = id
      out.push({
        id,
        source: 'bodian',
        title: String(raw.name || (isLiked ? '我喜欢的音乐' : '未命名歌单')),
        creator: String(raw.creatorName || (isOwned ? this.sessionCache?.user.nickname || '我' : '波点音乐')),
        coverUrl: isLiked ? LIKED_PLAYLIST_COVER_URL : normalizeCover(raw.pic),
        trackCount: Number(raw.musicCount ?? raw.musicCnt ?? 0),
        isLikedPlaylist: isLiked,
        canEdit: isOwned
      })
    }

    // Folia parity: follow bodianPagination.nextOffset/hasMore across mixed collect/4/list pages
    // because collected playlists and albums share one endpoint and intermediate pages may yield 0 playlists.
    let offset = 0
    for (let page = 0; page < 15; page++) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const res = await this.api.request<any>('user_playlists', { limit: 100, offset })
      if (!res.ok) {
        this.handleAuthError(res.error.code)
        break
      }
      const data = res.data
      if (!data) break

      if (page === 0) {
        if (data.liked?.id) {
          pushItem(data.liked, true, true)
        }
        const ownedList = Array.isArray(data.owned)
          ? data.owned
          : Array.isArray(data.owned?.playLists)
            ? data.owned.playLists
            : []
        for (const p of ownedList) pushItem(p, true, false)
      }

      const collectedList = Array.isArray(data.collected)
        ? data.collected
        : Array.isArray(data.collected?.playLists)
          ? data.collected.playLists
          : []
      for (const p of collectedList) pushItem(p, false, false)

      const pag = data.collected?.bodianPagination
      if (!pag?.hasMore || typeof pag.nextOffset !== 'number' || pag.nextOffset <= offset) {
        break
      }
      offset = pag.nextOffset
    }

    return out
  }

  async getPlaylistTracks(playlistId: string): Promise<Track[]> {
    const isLikedList = Boolean(this.likedPlaylistId && playlistId === this.likedPlaylistId)
    const primarySource = isLikedList ? 5 : (this.playlistSourceMap.get(playlistId) ?? 5)
    const localCounts = this.ctx.db.getPlayCountMap('bodian')
    const tracks: Track[] = []
    const seen = new Set<string>()

    let sourceType = primarySource
    let offset = 0
    for (let page = 0; page < 10; page++) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let res = await this.api.request<any>('playlist_tracks', {
        id: playlistId,
        limit: 100,
        offset,
        source: sourceType
      })
      if (page === 0 && (!res.ok || !Array.isArray(res.data?.list ?? res.data?.resultList)) && sourceType !== 4) {
        sourceType = 4
        res = await this.api.request('playlist_tracks', {
          id: playlistId,
          limit: 100,
          offset,
          source: 4
        })
      }
      if (!res.ok) {
        this.handleAuthError(res.error.code)
        break
      }
      if (!res.data) break
      const list = res.data.list ?? res.data.resultList ?? []
      if (!Array.isArray(list)) break
      for (const raw of list) {
        const t = mapBodianSong(raw)
        if (seen.has(t.id)) continue
        seen.add(t.id)
        t.playCount = localCounts.get(t.id) ?? 0
        t.liked = isLikedList || this.likedTrackIds.has(t.id)
        if (isLikedList) this.likedTrackIds.add(t.id)
        tracks.push(t)
      }
      const pag = res.data.bodianPagination
      if (!pag?.hasMore || typeof pag.nextOffset !== 'number' || pag.nextOffset <= offset) {
        break
      }
      offset = pag.nextOffset
    }

    return tracks
  }

  async getAlbumShelf(): Promise<AlbumShelfResult> {
    if (!this.sessionCache) {
      return {
        source: 'bodian',
        visibleAlbums: [],
        hiddenAlbums: [],
        totalCount: 0,
        maxDefaultCount: 30
      }
    }

    // Folia parity: paginate both user_albums (mixed collect/4/list endpoint!) and liked_songs via bodianPagination
    const fetchAllCollectedAlbums = async (): Promise<Album[]> => {
      const albums: Album[] = []
      const seen = new Set<string>()
      let offset = 0
      for (let page = 0; page < 15; page++) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const res = await this.api.request<any>('user_albums', { limit: 100, offset }).catch(() => null)
        if (!res) break
        if (!res.ok) {
          this.handleAuthError(res.error.code)
          break
        }
        const rawAlbums = Array.isArray(res.data?.albumList)
          ? res.data.albumList
          : Array.isArray(res.data)
            ? res.data
            : []
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        for (const al of rawAlbums as any[]) {
          const id = String(al.albumId ?? al.id ?? '')
          if (!id || seen.has(id)) continue
          seen.add(id)
          albums.push({
            id,
            source: 'bodian' as const,
            title: String(al.name ?? '未知专辑'),
            artist: Array.isArray(al.artists)
              ? al.artists.map((a: { name?: string }) => String(a?.name ?? '')).filter(Boolean).join(' / ')
              : String(al.artist ?? '未知艺术家'),
            coverUrl: normalizeCover(al.pic),
            year: al.showtime ? Number.parseInt(String(al.showtime).slice(0, 4), 10) || undefined : undefined,
            trackCount: Number(al.musicCount ?? al.musicCnt ?? 0),
            totalPlayCount: 0,
            collectedTrackCount: Number(al.musicCount ?? al.musicCnt ?? 0),
            isExplicitlyCollected: true
          })
        }
        const pag = res.data?.bodianPagination
        if (!pag?.hasMore || typeof pag.nextOffset !== 'number' || pag.nextOffset <= offset) {
          break
        }
        offset = pag.nextOffset
      }
      return albums
    }

    const localCounts = this.ctx.db.getPlayCountMap('bodian')
    const fetchAllLikedSongs = async (): Promise<Track[]> => {
      const tracks: Track[] = []
      const seen = new Set<string>()
      let offset = 0
      for (let page = 0; page < 10; page++) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const res = await this.api.request<any>('liked_songs', { limit: 100, offset }).catch(() => null)
        if (!res) break
        if (!res.ok) {
          this.handleAuthError(res.error.code)
          break
        }
        const rawLiked = Array.isArray(res.data?.list) ? res.data.list : []
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        for (const raw of rawLiked as any[]) {
          const t = mapBodianSong(raw)
          if (seen.has(t.id)) continue
          seen.add(t.id)
          t.liked = true
          t.playCount = localCounts.get(t.id) ?? 0
          tracks.push(t)
        }
        const pag = res.data?.bodianPagination
        if (!pag?.hasMore || typeof pag.nextOffset !== 'number' || pag.nextOffset <= offset) {
          break
        }
        offset = pag.nextOffset
      }
      return tracks
    }

    const [collectedAlbums, likedTracks] = await Promise.all([
      fetchAllCollectedAlbums(),
      fetchAllLikedSongs()
    ])

    this.likedTrackIds.clear()
    for (const t of likedTracks) this.likedTrackIds.add(t.id)

    return buildRankedAlbumShelf({
      source: 'bodian',
      collectedAlbums,
      likedTracks,
      playCountMap: localCounts
    })
  }

  async getAlbumDetail(albumId: string, hintAlbum?: Album): Promise<Album | null> {
    const fetchAllAlbumTracks = async (): Promise<unknown[]> => {
      const collected: unknown[] = []
      let offset = 0
      for (let page = 0; page < 5; page++) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const res = await this.api.request<any>('album_tracks', { id: albumId, limit: 100, offset }).catch(() => null)
        if (!res?.ok || !res.data) break
        const batch = res.data.resultList ?? res.data.list ?? []
        if (Array.isArray(batch)) collected.push(...batch)
        const pag = res.data.bodianPagination
        if (!pag?.hasMore || typeof pag.nextOffset !== 'number' || pag.nextOffset <= offset) {
          break
        }
        offset = pag.nextOffset
      }
      return collected
    }

    const [detailRes, rawList] = await Promise.all([
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      this.api.request<any>('album_detail', { id: albumId }).catch(() => null),
      fetchAllAlbumTracks()
    ])
    const info = detailRes?.ok ? detailRes.data?.albumInfo ?? detailRes.data : null
    if (!info && rawList.length === 0) {
      return hintAlbum ?? null
    }
    const base: Partial<Album> = {
      id: String(info?.albumId ?? info?.id ?? albumId),
      title: String(info?.name ?? hintAlbum?.title ?? '未知专辑'),
      artist: Array.isArray(info?.artists)
        ? info.artists.map((a: { name?: string }) => String(a?.name ?? '')).filter(Boolean).join(' / ')
        : String(info?.artist ?? hintAlbum?.artist ?? '未知艺术家'),
      coverUrl: normalizeCover(info?.pic) ?? hintAlbum?.coverUrl,
      year: info?.showtime
        ? Number.parseInt(String(info.showtime).slice(0, 4), 10) || hintAlbum?.year
        : hintAlbum?.year
    }
    const localCounts = this.ctx.db.getPlayCountMap('bodian')
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const tracks: Track[] = (Array.isArray(rawList) ? rawList : []).map((raw: any) => {
      const t = mapBodianSong(raw, base)
      t.playCount = localCounts.get(t.id) ?? 0
      t.liked = this.likedTrackIds.has(t.id)
      return t
    })
    return {
      id: base.id!,
      source: 'bodian',
      title: base.title!,
      artist: base.artist!,
      coverUrl: base.coverUrl,
      year: base.year,
      trackCount: tracks.length,
      totalPlayCount: tracks.reduce((s, t) => s + (t.playCount ?? 0), 0),
      collectedTrackCount: tracks.length,
      isExplicitlyCollected: hintAlbum?.isExplicitlyCollected,
      tracks
    }
  }

  async search(keyword: string): Promise<SearchResult> {
    const q = keyword.trim()
    if (!q) return { source: 'bodian', keyword: q, tracks: [], albums: [], artists: [] }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const res = await this.api.request<any>('search', { query: q, limit: 30, offset: 0 })
    const rawList = res.ok && Array.isArray(res.data?.resultList) ? res.data.resultList : []
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const tracks: Track[] = rawList.map((raw: any) => {
      const t = mapBodianSong(raw)
      t.liked = this.likedTrackIds.has(t.id)
      return t
    })

    const albumMap = new Map<string, Album>()
    const artistMap = new Map<string, ArtistSummary>()
    for (const t of tracks) {
      if (t.albumId && !t.albumId.startsWith('bd-al-') && !albumMap.has(t.albumId)) {
        albumMap.set(t.albumId, {
          id: t.albumId,
          source: 'bodian',
          title: t.albumTitle,
          artist: t.artist,
          coverUrl: t.coverUrl,
          trackCount: 1,
          totalPlayCount: 0,
          collectedTrackCount: 0
        })
      }
      const primaryArtist = t.artist.split(' / ')[0]?.trim()
      const artistId = t.extra?.artistId
      if (primaryArtist && !artistMap.has(primaryArtist.toLowerCase())) {
        artistMap.set(primaryArtist.toLowerCase(), {
          id: artistId || `bd-ar-${primaryArtist}`,
          source: 'bodian',
          name: primaryArtist,
          avatarUrl: t.coverUrl,
          albumCount: 0
        })
      }
    }

    return {
      source: 'bodian',
      keyword: q,
      tracks,
      albums: Array.from(albumMap.values()).slice(0, 12),
      artists: Array.from(artistMap.values()).slice(0, 8)
    }
  }

  async resolveStreamUrl(track: Track, requestedQuality: AudioQuality): Promise<StreamResolution> {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const res = await this.api.request<any>('audio', {
      id: track.id,
      quality: mapQualityToBodian(requestedQuality),
      freeSign: track.extra?.freeSign || ''
    })
    if (!res.ok || !res.data?.url) {
      return {
        url: '',
        actualQuality: requestedQuality,
        requestedQuality,
        notice: res.ok ? '波点音乐暂未返回可播放地址' : res.error.message || '该曲目暂无法播放'
      }
    }
    const rawUrl = String(res.data.url)
    const fmt = String(res.data.format || (rawUrl.includes('.flac') ? 'flac' : 'mp3')).toLowerCase()
    const mime = fmt === 'flac' ? 'audio/flac' : fmt === 'aac' || fmt === 'm4a' ? 'audio/mp4' : 'audio/mpeg'
    const proxyUrl = streamProxy.register(rawUrl, { 'User-Agent': BODIAN_UA }, mime)
    const isPreview = Boolean(res.data.preview)
    return {
      url: proxyUrl,
      actualQuality: fmt === 'flac' ? 'lossless' : requestedQuality === 'standard' ? 'standard' : 'high',
      requestedQuality,
      format: fmt,
      isPreviewOnly: isPreview,
      notice: isPreview ? '当前波点账号仅可试听此歌曲片段' : undefined
    }
  }

  async getLyrics(track: Track): Promise<LyricResult> {
    try {
      const res = await this.api.request<{ mainText?: string; wordByWordText?: string | null }>('lyrics', {
        id: track.id
      })
      if (res.ok && res.data) {
        if (res.data.wordByWordText) {
          const verbatim = parseBodianWordByWordLrc(res.data.wordByWordText)
          if (verbatim.length > 0) {
            return { lines: verbatim, raw: res.data.wordByWordText, source: 'online' }
          }
        }
        if (res.data.mainText) {
          const parsed = parseLrc(res.data.mainText)
          if (parsed.length > 0) {
            return { lines: parsed, raw: res.data.mainText, source: 'online' }
          }
        }
      }
    } catch {
      // fallback below
    }
    return fetchLrclibLyrics(track)
  }

  async toggleLikeTrack(track: Track, like: boolean): Promise<LikeSyncResult> {
    if (!this.sessionCache) {
      return { ok: false, liked: !like, synced: false, message: '请先扫码登录波点音乐' }
    }
    const res = await this.api.request('like_song', { id: track.id, liked: like })
    if (res.ok) {
      if (like) this.likedTrackIds.add(track.id)
      else this.likedTrackIds.delete(track.id)
      return { ok: true, liked: like, synced: true }
    }
    return {
      ok: false,
      liked: !like,
      synced: false,
      message: res.error.message || '波点喜欢状态同步失败'
    }
  }

  async addTrackToPlaylist(playlist: Playlist, track: Track): Promise<PlaylistMutationResult> {
    if (!this.sessionCache) return { ok: false, synced: false, message: '请先扫码登录波点音乐' }
    if (!playlist.canEdit) return { ok: false, synced: false, message: '该波点歌单不可编辑' }
    const res = await this.api.request('playlist_tracks_add', {
      id: playlist.id,
      trackIds: track.id
    })
    return res.ok
      ? { ok: true, synced: true, message: `已添加至「${playlist.title}」` }
      : { ok: false, synced: false, message: res.error.message || '添加到波点歌单失败' }
  }

  async getArtistDetail(artistName: string, hintId?: string): Promise<ArtistDetail | null> {
    let artistId = hintId && /^\d+$/.test(hintId) ? hintId : ''
    if (!artistId) {
      const s = await this.search(artistName)
      const searchArtists = s.artists ?? []
      const matched =
        searchArtists.find((a) => a.name.toLowerCase() === artistName.toLowerCase()) ??
        searchArtists[0]
      if (matched && /^\d+$/.test(matched.id)) {
        artistId = matched.id
      } else if (s.tracks.length > 0) {
        return {
          id: matched?.id ?? `bd-ar-${artistName}`,
          source: 'bodian',
          name: matched?.name ?? artistName,
          avatarUrl: matched?.avatarUrl,
          bio: '',
          hotTracks: s.tracks,
          albums: s.albums
        }
      } else {
        return null
      }
    }

    const [detailRes, songsRes, albumsRes] = await Promise.all([
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      this.api.request<any>('artist_detail', { id: artistId }).catch(() => null),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      this.api.request<any>('artist_songs', { id: artistId, limit: 30, offset: 0 }).catch(() => null),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      this.api.request<any>('artist_albums', { id: artistId, limit: 30, offset: 0 }).catch(() => null)
    ])

    const info = detailRes?.ok ? detailRes.data?.artistInfo ?? detailRes.data : null
    const rawSongs = songsRes?.ok ? songsRes.data?.resultList ?? songsRes.data?.list ?? [] : []
    const rawAlbums = albumsRes?.ok ? albumsRes.data?.resultList ?? albumsRes.data?.list ?? [] : []

    return {
      id: artistId,
      source: 'bodian',
      name: String(info?.name || artistName),
      avatarUrl: normalizeCover(info?.pic),
      bio: String(info?.description || info?.info || ''),
      hotTracks: (Array.isArray(rawSongs) ? rawSongs : []).map((raw) => mapBodianSong(raw)),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      albums: (Array.isArray(rawAlbums) ? rawAlbums : []).map((al: any) => ({
        id: String(al.albumId ?? al.id),
        source: 'bodian' as const,
        title: String(al.name ?? '未知专辑'),
        artist: String(info?.name || artistName),
        coverUrl: normalizeCover(al.pic),
        year: al.showtime ? Number.parseInt(String(al.showtime).slice(0, 4), 10) || undefined : undefined,
        trackCount: Number(al.musicCount ?? al.musicCnt ?? 0),
        totalPlayCount: 0,
        collectedTrackCount: 0
      }))
    }
  }

  async getExploreFeed(refreshSeed = 0): Promise<ExploreFeed> {
    const [fmRes, likedRes] = await Promise.all([
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      this.api.request<any>('personal_fm').catch(() => null),
      this.sessionCache
        ? // eslint-disable-next-line @typescript-eslint/no-explicit-any
          this.api.request<any>('liked_songs', { limit: 60, offset: 0 }).catch(() => null)
        : Promise.resolve(null)
    ])
    const fmTracks =
      fmRes?.ok && Array.isArray(fmRes.data?.musicList)
        ? // eslint-disable-next-line @typescript-eslint/no-explicit-any
          fmRes.data.musicList.map((raw: any) => mapBodianSong(raw))
        : []
    const likedTracks =
      likedRes?.ok && Array.isArray(likedRes.data?.list)
        ? // eslint-disable-next-line @typescript-eslint/no-explicit-any
          likedRes.data.list.map((raw: any) => mapBodianSong(raw))
        : []
    const pool = dedupeTracks([...fmTracks, ...likedTracks])
    const dateLabel = getTodayDateLabel()
    const seed = `bodian-${dateLabel}-${refreshSeed}`
    const daily30 = seededShuffle(pool, `${seed}-daily`).slice(0, 30)
    const guessYouLike = seededShuffle(pool, `${seed}-guess`).slice(0, 12)
    const used = new Set(daily30.map(trackDedupKey))
    return {
      source: 'bodian',
      dateLabel,
      tasteProfile: analyzeTasteProfile(pool, this.ctx.db.getPlayCountMap('bodian')),
      daily30,
      guessYouLike,
      top30Days: pool.slice(0, 20),
      similarTracks: seededShuffle(
        pool.filter((t) => !used.has(trackDedupKey(t))),
        `${seed}-sim`
      ).slice(0, 15),
      similarPlaylists: [],
      generatedAt: Date.now()
    }
  }
}
