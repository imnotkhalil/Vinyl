import { createRequire } from 'module'
import { LIKED_PLAYLIST_COVER_URL } from '../../shared/likedCover'
import { parseLrc, parseYrc } from '../../shared/lrcParser'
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
  LyricResult,
  Playlist,
  PlaylistMutationResult,
  QrLoginSession,
  QrPollResult,
  SearchResult,
  StreamResolution,
  Track
} from '../../shared/types'
import { extToAudioMime, streamProxy } from '../protocol/streamProxy'
import { buildRankedAlbumShelf } from '../domain/albumAggregator'
import {
  analyzeTasteProfile,
  dedupeTracks,
  getTodayDateLabel,
  seededShuffle,
  trackDedupKey
} from '../domain/exploreTaste'
import type {
  CollectAlbumResult,
  LikeSyncResult,
  OnlineMusicProvider,
  ProviderContext
} from './types'
import { openWebLoginWindow } from './webLoginFallback'

const require = createRequire(import.meta.url)

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let ncmApiCache: Record<string, (params: Record<string, unknown>) => Promise<any>> | null = null
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function getNcmApi(): Record<string, (params: Record<string, unknown>) => Promise<any>> {
  if (!ncmApiCache) {
    ncmApiCache = require('@neteasecloudmusicapienhanced/api')
  }
  return ncmApiCache!
}

const QUALITY_CASCADE: Record<AudioQuality, Array<{ quality: AudioQuality; level: string }>> = {
  hires: [
    { quality: 'hires', level: 'hires' },
    { quality: 'lossless', level: 'lossless' },
    { quality: 'high', level: 'exhigh' },
    { quality: 'standard', level: 'standard' }
  ],
  lossless: [
    { quality: 'lossless', level: 'lossless' },
    { quality: 'high', level: 'exhigh' },
    { quality: 'standard', level: 'standard' }
  ],
  high: [
    { quality: 'high', level: 'exhigh' },
    { quality: 'standard', level: 'standard' }
  ],
  standard: [{ quality: 'standard', level: 'standard' }]
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function mapNeteaseTrack(raw: any): Track {
  const artists = Array.isArray(raw.ar ?? raw.artists)
    ? (raw.ar ?? raw.artists).map((a: { name?: string }) => a.name).filter(Boolean).join(' / ')
    : '未知艺术家'
  const al = raw.al ?? raw.album ?? {}
  const coverUrl = al.picUrl ? `${String(al.picUrl).replace(/^http:/, 'https:')}?param=1000y1000` : undefined
  const pubTs = Number(raw.publishTime ?? al.publishTime ?? 0)
  const year = pubTs > 0 ? new Date(pubTs).getFullYear() : undefined
  return {
    id: String(raw.id),
    source: 'netease',
    title: String(raw.name ?? '未知曲目'),
    artist: artists || '未知艺术家',
    albumId: String(al.id ?? `ncm-al-${raw.id}`),
    albumTitle: String(al.name ?? '未知专辑'),
    duration: Number(raw.dt ?? raw.duration ?? 0) / 1000,
    trackNo: raw.no ? Number(raw.no) : undefined,
    year: year && year >= 1900 && year <= 2100 ? year : undefined,
    coverUrl,
    liked: false
  }
}

export class NeteaseProvider implements OnlineMusicProvider {
  readonly source = 'netease' as const
  private readonly ctx: ProviderContext
  private activeQrSessions = new Map<string, { unikey: string; expiresAt: number }>()
  private likedTrackIds = new Set<string>()
  private collectedAlbumIds = new Set<string>()
  private likedPlaylistId: string | null = null
  private likedLoadedAt = 0

  private async ensureLikedCache(): Promise<void> {
    const cookie = this.getCookie()
    if (!cookie) {
      this.likedTrackIds.clear()
      this.collectedAlbumIds.clear()
      this.likedPlaylistId = null
      this.likedLoadedAt = 0
      return
    }
    if (this.likedLoadedAt > 0 && Date.now() - this.likedLoadedAt < 5 * 60 * 1000) return
    try {
      const auth = await this.getAuthStatus()
      if (!auth.loggedIn || !auth.profile?.userId) return
      const api = getNcmApi()
      const res = await api.likelist({ uid: auth.profile.userId, cookie })
      const ids = res?.body?.ids ?? []
      if (Array.isArray(ids)) {
        this.likedTrackIds.clear()
        for (const id of ids) this.likedTrackIds.add(String(id))
        this.likedLoadedAt = Date.now()
      }
    } catch {
      // keep existing cache
    }
  }

  constructor(ctx: ProviderContext) {
    this.ctx = ctx
  }

  private getCookie(): string {
    return this.ctx.vault.get('netease')?.cookie ?? ''
  }

  private async fetchProfile(cookie: string): Promise<AuthUserProfile | undefined> {
    try {
      const api = getNcmApi()
      const res = await api.login_status({ cookie })
      const profile = res?.body?.data?.profile
      if (!profile?.userId) return undefined
      return {
        userId: String(profile.userId),
        nickname: String(profile.nickname ?? '网易云用户'),
        avatarUrl: profile.avatarUrl ? String(profile.avatarUrl).replace(/^http:/, 'https:') : undefined,
        vipLabel: profile.vipType ? 'VIP' : undefined
      }
    } catch {
      return undefined
    }
  }

  async getAuthStatus(): Promise<AuthStatus> {
    const cred = this.ctx.vault.get('netease')
    if (!cred?.cookie) {
      return { source: 'netease', loggedIn: false }
    }
    if (cred.profile) {
      return {
        source: 'netease',
        loggedIn: true,
        profile: cred.profile,
        loginMethod: cred.loginMethod,
        updatedAt: cred.updatedAt
      }
    }
    const profile = await this.fetchProfile(cred.cookie)
    if (!profile) {
      return { source: 'netease', loggedIn: false }
    }
    this.ctx.vault.set({ ...cred, profile })
    return {
      source: 'netease',
      loggedIn: true,
      profile,
      loginMethod: cred.loginMethod,
      updatedAt: cred.updatedAt
    }
  }

  async startQrLogin(): Promise<QrLoginSession> {
    const api = getNcmApi()
    const keyRes = await api.login_qr_key({ timestamp: Date.now() })
    const unikey = String(keyRes?.body?.data?.unikey ?? '')
    if (!unikey) {
      throw new Error('获取网易云二维码 Key 失败，请改用内置官方窗口登录')
    }
    const qrRes = await api.login_qr_create({
      key: unikey,
      qrimg: true,
      timestamp: Date.now()
    })
    const qrDataUrl = String(qrRes?.body?.data?.qrimg ?? '')
    if (!qrDataUrl) {
      throw new Error('生成网易云二维码失败')
    }
    const expiresAt = Date.now() + 180_000
    this.activeQrSessions.set(unikey, { unikey, expiresAt })
    return {
      source: 'netease',
      sessionId: unikey,
      qrDataUrl,
      expiresAt,
      message: '请使用网易云音乐 App 扫码登录'
    }
  }

  async pollQrLogin(sessionId: string): Promise<QrPollResult> {
    const session = this.activeQrSessions.get(sessionId)
    if (!session) {
      return { status: 'expired', message: '二维码会话已失效，请刷新' }
    }
    const api = getNcmApi()
    const res = await api.login_qr_check({
      key: session.unikey,
      timestamp: Date.now(),
      noCookie: true
    })
    const code = Number(res?.body?.code ?? 0)
    if (code === 800) {
      this.activeQrSessions.delete(sessionId)
      return { status: 'expired', message: '二维码已过期，请重新生成' }
    }
    if (code === 801) {
      return { status: 'waiting', message: '等待扫码...' }
    }
    if (code === 802) {
      return { status: 'scanned', message: '已扫码，请在手机端确认登录' }
    }
    if (code === 803) {
      this.activeQrSessions.delete(sessionId)
      const cookie = String(res?.body?.cookie ?? '')
      const profile = await this.fetchProfile(cookie)
      this.ctx.vault.set({
        source: 'netease',
        cookie,
        profile,
        loginMethod: 'qr',
        updatedAt: Date.now()
      })
      this.ctx.emitLibraryChanged('netease')
      return {
        status: 'confirmed',
        message: '网易云音乐登录成功',
        profile
      }
    }
    return { status: 'error', message: String(res?.body?.message ?? '扫码状态异常') }
  }

  async openWebLoginFallback(): Promise<AuthStatus> {
    const captured = await openWebLoginWindow({
      source: 'netease',
      title: '网易云音乐登录（官方窗口兜底）',
      url: 'https://music.163.com/#/login',
      cookieDomains: ['music.163.com', '.music.163.com'],
      isAuthenticated: (map) => Boolean(map.get('MUSIC_U')),
      parent: this.ctx.getMainWindow()
    })
    const profile = await this.fetchProfile(captured.cookieHeader)
    const now = Date.now()
    this.ctx.vault.set({
      source: 'netease',
      cookie: captured.cookieHeader,
      profile,
      loginMethod: 'web-fallback',
      updatedAt: now
    })
    this.ctx.emitLibraryChanged('netease')
    return {
      source: 'netease',
      loggedIn: true,
      profile,
      loginMethod: 'web-fallback',
      updatedAt: now
    }
  }

  async logout(): Promise<void> {
    this.ctx.vault.delete('netease')
    this.ctx.emitLibraryChanged('netease')
  }

  async getAlbumShelf(): Promise<AlbumShelfResult> {
    const cookie = this.getCookie()
    const auth = await this.getAuthStatus()
    if (!cookie || !auth.loggedIn || !auth.profile?.userId) {
      return {
        source: 'netease',
        visibleAlbums: [],
        hiddenAlbums: [],
        totalCount: 0,
        maxDefaultCount: 30
      }
    }

    const api = getNcmApi()
    const localCounts = this.ctx.db.getPlayCountMap('netease')
    const combinedPlayCount = new Map<string, number>(localCounts)

    // 1. Fetch platform play count history (type 0: all-time)
    try {
      const recRes = await api.user_record({
        uid: auth.profile.userId,
        type: 0,
        cookie
      })
      const allData = recRes?.body?.allData ?? []
      if (Array.isArray(allData)) {
        for (const item of allData) {
          const id = String(item?.song?.id ?? '')
          const count = Number(item?.playCount ?? item?.score ?? 0)
          if (id && count > 0) {
            combinedPlayCount.set(id, (combinedPlayCount.get(id) ?? 0) + count)
          }
        }
      }
    } catch {
      // Some accounts disable listening history privacy; fall back to local counts gracefully
    }

    // 2. Fetch explicitly collected albums
    const collectedAlbums: Album[] = []
    try {
      const subRes = await api.album_sublist({ limit: 100, offset: 0, cookie })
      const data = subRes?.body?.data ?? []
      if (Array.isArray(data)) {
        for (const item of data) {
          const artists = Array.isArray(item.artists)
            ? item.artists.map((a: { name?: string }) => a.name).filter(Boolean).join(' / ')
            : '未知艺术家'
          collectedAlbums.push({
            id: String(item.id),
            source: 'netease',
            title: String(item.name ?? '未知专辑'),
            artist: artists || '未知艺术家',
            coverUrl: item.picUrl ? `${String(item.picUrl).replace(/^http:/, 'https:')}?param=1000y1000` : undefined,
            year: item.publishTime ? new Date(Number(item.publishTime)).getFullYear() : undefined,
            trackCount: Number(item.size ?? 0),
            totalPlayCount: 0,
            collectedTrackCount: 0,
            isExplicitlyCollected: true
          })
          this.collectedAlbumIds.add(String(item.id))
        }
      }
    } catch {
      // continue with liked tracks
    }

    // 3. Fetch liked songs from user's primary liked playlist
    const likedTracks: Track[] = []
    try {
      const playlists = await this.getPlaylists()
      const likedPlaylist = playlists.find((p) => p.isLikedPlaylist) ?? playlists[0]
      if (likedPlaylist) {
        this.likedPlaylistId = likedPlaylist.id
        const tracks = await this.getPlaylistTracks(likedPlaylist.id)
        this.likedTrackIds.clear()
        for (const t of tracks) {
          t.liked = true
          this.likedTrackIds.add(t.id)
        }
        this.likedLoadedAt = Date.now()
        likedTracks.push(...tracks)
      }
    } catch {
      // ignore
    }

    return buildRankedAlbumShelf({
      source: 'netease',
      collectedAlbums,
      likedTracks,
      playCountMap: combinedPlayCount
    })
  }

  async getPlaylists(): Promise<Playlist[]> {
    const cookie = this.getCookie()
    const auth = await this.getAuthStatus()
    if (!cookie || !auth.loggedIn || !auth.profile?.userId) return []

    const api = getNcmApi()
    const res = await api.user_playlist({
      uid: auth.profile.userId,
      limit: 60,
      offset: 0,
      cookie
    })
    const list = res?.body?.playlist ?? []
    if (!Array.isArray(list)) return []

    return list.map((p, idx) => {
      const isLiked = idx === 0 || Number(p.specialType) === 5
      if (isLiked) this.likedPlaylistId = String(p.id)
      const isOwner =
        isLiked ||
        (p.creator?.userId !== undefined &&
          String(p.creator.userId) === String(auth.profile?.userId))
      return {
        id: String(p.id),
        source: 'netease',
        title: String(p.name ?? '未命名歌单'),
        creator: String(p.creator?.nickname ?? ''),
        description: p.description ? String(p.description) : undefined,
        coverUrl: isLiked
          ? LIKED_PLAYLIST_COVER_URL
          : p.coverImgUrl
            ? `${String(p.coverImgUrl).replace(/^http:/, 'https:')}?param=1000y1000`
            : undefined,
        trackCount: Number(p.trackCount ?? 0),
        isLikedPlaylist: isLiked,
        canEdit: isOwner
      }
    })
  }

  async getAlbumDetail(albumId: string, hintAlbum?: Album): Promise<Album | null> {
    const cookie = this.getCookie()
    try {
      const api = getNcmApi()
      const res = await api.album({ id: albumId, cookie })
      const rawAlbum = res?.body?.album
      const rawSongs = res?.body?.songs ?? []
      if (!rawAlbum) return hintAlbum ?? null

      await this.ensureLikedCache()
      const localCounts = this.ctx.db.getPlayCountMap('netease')
      const tracks: Track[] = Array.isArray(rawSongs)
        ? rawSongs.map((s) => {
            const t = mapNeteaseTrack(s)
            t.playCount = localCounts.get(t.id) ?? 0
            t.liked = this.likedTrackIds.has(t.id)
            return t
          })
        : []

      const artists = Array.isArray(rawAlbum.artists)
        ? rawAlbum.artists.map((a: { name?: string }) => a.name).filter(Boolean).join(' / ')
        : String(rawAlbum.artist?.name ?? hintAlbum?.artist ?? '未知艺术家')

      return {
        id: String(rawAlbum.id ?? albumId),
        source: 'netease',
        title: String(rawAlbum.name ?? hintAlbum?.title ?? '未知专辑'),
        artist: artists,
        coverUrl: rawAlbum.picUrl
          ? `${String(rawAlbum.picUrl).replace(/^http:/, 'https:')}?param=1000y1000`
          : hintAlbum?.coverUrl,
        year: rawAlbum.publishTime ? new Date(Number(rawAlbum.publishTime)).getFullYear() : hintAlbum?.year,
        genre: rawAlbum.subType ? String(rawAlbum.subType) : hintAlbum?.genre,
        trackCount: tracks.length || Number(rawAlbum.size ?? 0),
        totalPlayCount: hintAlbum?.totalPlayCount ?? tracks.reduce((s, t) => s + (t.playCount ?? 0), 0),
        collectedTrackCount: tracks.filter((t) => t.liked).length,
        isExplicitlyCollected:
          this.collectedAlbumIds.has(String(rawAlbum.id ?? albumId)) ||
          Boolean(hintAlbum?.isExplicitlyCollected),
        tracks
      }
    } catch {
      return hintAlbum ?? null
    }
  }

  async getPlaylistTracks(playlistId: string): Promise<Track[]> {
    const cookie = this.getCookie()
    const api = getNcmApi()
    const res = await api.playlist_track_all({
      id: playlistId,
      limit: 500,
      offset: 0,
      cookie
    })
    const songs = res?.body?.songs ?? []
    if (!Array.isArray(songs)) return []
    const isLikedList = Boolean(this.likedPlaylistId && playlistId === this.likedPlaylistId)
    if (!isLikedList) await this.ensureLikedCache()
    const localCounts = this.ctx.db.getPlayCountMap('netease')
    return songs.map((s) => {
      const t = mapNeteaseTrack(s)
      t.playCount = localCounts.get(t.id) ?? 0
      t.liked = isLikedList ? true : this.likedTrackIds.has(t.id)
      return t
    })
  }

  async search(keyword: string): Promise<SearchResult> {
    const q = keyword.trim()
    if (!q) return { source: 'netease', keyword, albums: [], tracks: [], artists: [], playlists: [] }

    const cookie = this.getCookie()
    const api = getNcmApi()
    const [albumRes, songRes, artistRes] = await Promise.allSettled([
      api.cloudsearch({ keywords: q, type: 10, limit: 24, cookie }),
      api.cloudsearch({ keywords: q, type: 1, limit: 30, cookie }),
      api.cloudsearch({ keywords: q, type: 100, limit: 20, cookie })
    ])

    const albums: Album[] = []
    if (albumRes.status === 'fulfilled') {
      const rawAlbums = albumRes.value?.body?.result?.albums ?? []
      if (Array.isArray(rawAlbums)) {
        for (const a of rawAlbums) {
          albums.push({
            id: String(a.id),
            source: 'netease',
            title: String(a.name ?? '未知专辑'),
            artist: String(a.artist?.name ?? '未知艺术家'),
            coverUrl: a.picUrl ? `${String(a.picUrl).replace(/^http:/, 'https:')}?param=1000y1000` : undefined,
            year: a.publishTime ? new Date(Number(a.publishTime)).getFullYear() : undefined,
            trackCount: Number(a.size ?? 0),
            totalPlayCount: 0,
            collectedTrackCount: 0
          })
        }
      }
    }

    await this.ensureLikedCache()
    const tracks: Track[] = []
    if (songRes.status === 'fulfilled') {
      const rawSongs = songRes.value?.body?.result?.songs ?? []
      if (Array.isArray(rawSongs)) {
        tracks.push(
          ...rawSongs.map((raw) => {
            const t = mapNeteaseTrack(raw)
            t.liked = this.likedTrackIds.has(t.id)
            return t
          })
        )
      }
    }

    const artists: ArtistSummary[] = []
    if (artistRes.status === 'fulfilled') {
      const rawArtists = artistRes.value?.body?.result?.artists ?? []
      if (Array.isArray(rawArtists)) {
        for (const ar of rawArtists) {
          const pic = ar.img1v1Url || ar.picUrl
          artists.push({
            id: String(ar.id),
            source: 'netease',
            name: String(ar.name ?? '').trim(),
            avatarUrl: pic ? `${String(pic).replace(/^http:/, 'https:')}?param=500y500` : undefined,
            albumCount: Number(ar.albumSize ?? 0) || undefined,
            trackCount: Number(ar.musicSize ?? 0) || undefined
          })
        }
      }
    }

    return { source: 'netease', keyword: q, albums, tracks, artists: artists.filter((a) => a.name), playlists: [] }
  }

  async resolveStreamUrl(track: Track, requestedQuality: AudioQuality): Promise<StreamResolution> {
    const cookie = this.getCookie()
    const api = getNcmApi()
    const cascade = QUALITY_CASCADE[requestedQuality]
    const ncmHeaders: Record<string, string> = {
      Referer: 'https://music.163.com/',
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36'
    }

    // 1. Try song_url_v1 with explicit eapi (avoids xeapi public key error in v4.41+)
    for (const candidate of cascade) {
      try {
        const res = await api.song_url_v1({
          id: track.id,
          level: candidate.level,
          crypto: 'eapi',
          cookie
        })
        const item = res?.body?.data?.[0]
        if (item?.url) {
          const rawUrl = String(item.url)
          const probed = await streamProxy.probeAndRegister(
            [rawUrl, rawUrl.replace(/^http:/, 'https:')],
            { headers: ncmHeaders, fallbackMime: extToAudioMime(item.type) }
          )
          if (probed) {
            const isPreview = Boolean(item.freeTrialInfo)
            const previewStartSec =
              isPreview && Number.isFinite(Number(item.freeTrialInfo?.start))
                ? Math.max(0, Number(item.freeTrialInfo.start))
                : 0
            return {
              url: probed.proxyUrl,
              actualQuality: candidate.quality,
              requestedQuality,
              format: item.type ? String(item.type) : undefined,
              bitrate: item.br ? Number(item.br) : undefined,
              isPreviewOnly: isPreview,
              previewStartSec,
              notice: isPreview ? '当前账号权限下该曲目仅支持试听片段' : undefined
            }
          }
        }
      } catch {
        // try next quality tier or legacy song_url
      }
    }

    // 2. Fallback to classic song_url endpoint (WEAPI, immune to eapi risk-control)
    const brList: Array<{ quality: AudioQuality; br: number }> =
      requestedQuality === 'standard'
        ? [{ quality: 'standard', br: 128000 }]
        : requestedQuality === 'high'
          ? [
              { quality: 'high', br: 320000 },
              { quality: 'standard', br: 128000 }
            ]
          : [
              { quality: 'lossless', br: 999000 },
              { quality: 'high', br: 320000 },
              { quality: 'standard', br: 128000 }
            ]

    for (const candidate of brList) {
      try {
        const res = await api.song_url({ id: track.id, br: candidate.br, cookie })
        const item = res?.body?.data?.[0]
        if (item?.url) {
          const rawUrl = String(item.url)
          const probed = await streamProxy.probeAndRegister(
            [rawUrl, rawUrl.replace(/^http:/, 'https:')],
            { headers: ncmHeaders, fallbackMime: extToAudioMime(item.type) }
          )
          if (probed) {
            const isPreview = Boolean(item.freeTrialInfo)
            const previewStartSec =
              isPreview && Number.isFinite(Number(item.freeTrialInfo?.start))
                ? Math.max(0, Number(item.freeTrialInfo.start))
                : 0
            return {
              url: probed.proxyUrl,
              actualQuality: candidate.quality,
              requestedQuality,
              format: item.type ? String(item.type) : undefined,
              bitrate: item.br ? Number(item.br) : undefined,
              isPreviewOnly: isPreview,
              previewStartSec,
              notice: isPreview ? '当前账号权限下该曲目仅支持试听片段' : undefined
            }
          }
        }
      } catch {
        // try next br
      }
    }

    throw new Error('无法获取该网易云曲目的可播放音频流（可能需要对应账号版权/会员权限）')
  }

  async toggleLikeTrack(track: Track, targetLiked: boolean): Promise<LikeSyncResult> {
    const cookie = this.getCookie()
    if (!cookie) {
      return { ok: false, liked: !targetLiked, synced: false, message: '请先登录网易云音乐账号' }
    }
    try {
      const api = getNcmApi()
      const res = await api.like({ id: track.id, like: targetLiked, cookie })
      if (res?.body?.code === 200) {
        if (targetLiked) this.likedTrackIds.add(track.id)
        else this.likedTrackIds.delete(track.id)
        return {
          ok: true,
          liked: targetLiked,
          synced: true,
          message: targetLiked ? '已喜欢并同步到网易云「我喜欢的音乐」' : '已取消喜欢并同步到网易云音乐'
        }
      }
      return {
        ok: false,
        liked: !targetLiked,
        synced: false,
        message: res?.body?.message || '网易云音乐同步失败，请检查登录状态'
      }
    } catch {
      return { ok: false, liked: !targetLiked, synced: false, message: '网络异常，网易云收藏同步失败' }
    }
  }

  async toggleCollectAlbum(album: Album, targetCollected: boolean): Promise<CollectAlbumResult> {
    const cookie = this.getCookie()
    if (!cookie) {
      return { ok: false, collected: !targetCollected, synced: false, message: '请先登录网易云音乐账号' }
    }
    try {
      const api = getNcmApi()
      const res = await api.album_sub({ id: album.id, t: targetCollected ? 1 : 0, cookie })
      if (res?.body?.code === 200) {
        if (targetCollected) this.collectedAlbumIds.add(album.id)
        else this.collectedAlbumIds.delete(album.id)
        return {
          ok: true,
          collected: targetCollected,
          synced: true,
          message: targetCollected ? '已收藏专辑并同步到网易云音乐' : '已取消收藏专辑并同步到网易云音乐'
        }
      }
      return {
        ok: false,
        collected: !targetCollected,
        synced: false,
        message: res?.body?.message || '网易云收藏专辑同步失败'
      }
    } catch {
      return { ok: false, collected: !targetCollected, synced: false, message: '网络异常，收藏专辑失败' }
    }
  }

  async addTrackToPlaylist(playlist: Playlist, track: Track): Promise<PlaylistMutationResult> {
    if (playlist.isLikedPlaylist) {
      const res = await this.toggleLikeTrack(track, true)
      return { ok: res.ok, synced: res.synced, message: res.message }
    }
    const cookie = this.getCookie()
    if (!cookie) {
      return { ok: false, synced: false, message: '请先登录网易云音乐账号' }
    }
    try {
      const api = getNcmApi()
      const res = await api.playlist_tracks({
        op: 'add',
        pid: playlist.id,
        tracks: track.id,
        cookie
      })
      const innerCode = res?.body?.body?.code ?? res?.body?.code
      const status = res?.body?.status
      if (innerCode === 200 || status === 200) {
        return {
          ok: true,
          synced: true,
          message: `已添加到网易云歌单「${playlist.title}」`
        }
      }
      if (innerCode === 502) {
        return {
          ok: true,
          synced: true,
          alreadyExists: true,
          message: `歌曲已在「${playlist.title}」中`
        }
      }
      return {
        ok: false,
        synced: false,
        message:
          res?.body?.body?.message ||
          res?.body?.message ||
          '添加到网易云歌单失败，请确认是否为自建歌单'
      }
    } catch {
      return { ok: false, synced: false, message: '网络异常，添加到网易云歌单失败' }
    }
  }

  async createPlaylist(title: string): Promise<CreatePlaylistResult> {
    const cleanTitle = title.trim()
    if (!cleanTitle) return { ok: false, message: '请输入歌单名称' }
    const cookie = this.getCookie()
    if (!cookie) {
      return { ok: false, message: '请先登录网易云音乐账号' }
    }
    try {
      const api = getNcmApi()
      const res = await api.playlist_create({ name: cleanTitle, cookie })
      const createdId = res?.body?.id ?? res?.body?.playlist?.id
      if (res?.body?.code === 200 && createdId) {
        return {
          ok: true,
          playlist: {
            id: String(createdId),
            source: 'netease',
            title: String(res?.body?.playlist?.name ?? cleanTitle),
            creator: String(res?.body?.playlist?.creator?.nickname ?? ''),
            trackCount: 0,
            canEdit: true
          },
          message: `已创建网易云歌单「${cleanTitle}」`
        }
      }
      return {
        ok: false,
        message: res?.body?.message || '创建网易云歌单失败，请检查登录状态'
      }
    } catch {
      return { ok: false, message: '网络异常，创建网易云歌单失败' }
    }
  }

  async getLyrics(track: Track): Promise<LyricResult> {
    const cacheKey = `netease-v2::${track.id}`
    const cached = this.ctx.cache.getLyric(cacheKey)
    if (cached) {
      try {
        const parsed = JSON.parse(cached) as {
          lrc?: string
          tlyric?: string
          yrc?: string
          ytlrc?: string
        }
        if (parsed.yrc) {
          const yrcLines = parseYrc(parsed.yrc, parsed.ytlrc || parsed.tlyric)
          if (yrcLines.length >= 2) {
            return { lines: yrcLines, raw: parsed.yrc, source: 'cache' }
          }
        }
        if (parsed.lrc) {
          return { lines: parseLrc(parsed.lrc, parsed.tlyric), raw: parsed.lrc, source: 'cache' }
        }
      } catch {
        return { lines: parseLrc(cached), raw: cached, source: 'cache' }
      }
    }

    try {
      const api = getNcmApi()
      const cookie = this.getCookie()
      // Prefer lyric_new for verbatim word-level YRC timestamps; gracefully fallback to classic lyric
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let res: any
      try {
        res = await api.lyric_new({ id: track.id, cookie })
      } catch {
        res = await api.lyric({ id: track.id, cookie })
      }
      const yrc = String(res?.body?.yrc?.lyric ?? '')
      const ytlrc = String(res?.body?.ytlrc?.lyric ?? '')
      const lrc = String(res?.body?.lrc?.lyric ?? '')
      const tlyric = String(res?.body?.tlyric?.lyric ?? '')
      if (yrc || lrc) {
        this.ctx.cache.putLyric(cacheKey, JSON.stringify({ lrc, tlyric, yrc, ytlrc }))
        if (yrc) {
          const yrcLines = parseYrc(yrc, ytlrc || tlyric)
          if (yrcLines.length >= 2) {
            return { lines: yrcLines, raw: yrc, source: 'online' }
          }
        }
        if (lrc) {
          return { lines: parseLrc(lrc, tlyric), raw: lrc, source: 'online' }
        }
      }
    } catch {
      // ignore
    }
    return { lines: [], source: 'none' }
  }

  async getArtistDetail(artistName: string, hintId?: string): Promise<ArtistDetail | null> {
    const cleanName = artistName.trim()
    if (!cleanName) return null
    try {
      const api = getNcmApi()
      const cookie = this.getCookie()
      let artistId = hintId?.trim() || ''

      if (!artistId) {
        const sRes = await api.cloudsearch({ keywords: cleanName, type: 100, limit: 8, cookie })
        const list = sRes?.body?.result?.artists ?? []
        if (Array.isArray(list) && list.length > 0) {
          const exact = list.find(
            (a: { name?: string }) => String(a.name ?? '').trim().toLowerCase() === cleanName.toLowerCase()
          )
          const picked = exact ?? list[0]
          if (picked?.id) artistId = String(picked.id)
        }
      }

      if (!artistId) {
        const fb = await this.search(cleanName)
        return {
          id: `ncm-artist-${cleanName}`,
          source: 'netease',
          name: cleanName,
          avatarUrl: fb.tracks[0]?.coverUrl ?? fb.albums[0]?.coverUrl,
          bio: '暂无更多歌手详细介绍。',
          hotTracks: fb.tracks.slice(0, 30),
          albums: fb.albums.sort((a, b) => (b.year ?? 0) - (a.year ?? 0))
        }
      }

      const [detailRes, descRes, topRes, albumRes] = await Promise.all([
        api.artist_detail({ id: artistId, cookie }).catch(() => null),
        api.artist_desc({ id: artistId, cookie }).catch(() => null),
        api.artist_top_song({ id: artistId, cookie }).catch(() => null),
        api.artist_album({ id: artistId, limit: 50, cookie }).catch(() => null)
      ])

      const artistObj = detailRes?.body?.data?.artist
      const resolvedName = String(artistObj?.name || cleanName)
      const rawAvatar = String(artistObj?.avatar || artistObj?.cover || '')
      const avatarUrl = rawAvatar ? `${rawAvatar.replace(/^http:/, 'https:')}?param=500y500` : undefined

      const briefDesc = String(artistObj?.briefDesc || descRes?.body?.briefDesc || '').trim()
      const introParts: string[] = Array.isArray(descRes?.body?.introduction)
        ? descRes.body.introduction
            .map((sec: { ti?: string; txt?: string }) =>
              sec?.txt ? `${sec.ti ? `【${sec.ti}】\n` : ''}${sec.txt}` : ''
            )
            .filter(Boolean)
        : []
      const bio = [briefDesc, ...introParts].filter(Boolean).join('\n\n') || '暂无更多歌手详细介绍。'

      await this.ensureLikedCache()
      const rawSongs = topRes?.body?.songs ?? []
      const hotTracks: Track[] = Array.isArray(rawSongs)
        ? rawSongs.slice(0, 30).map((raw: Record<string, unknown>) => {
            const t = mapNeteaseTrack(raw)
            t.liked = this.likedTrackIds.has(t.id)
            return t
          })
        : []

      const rawAlbums = albumRes?.body?.hotAlbums ?? []
      const albums: Album[] = Array.isArray(rawAlbums)
        ? rawAlbums
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            .map((a: any) => {
              const pubMs = Number(a.publishTime ?? 0)
              const d = pubMs > 0 ? new Date(pubMs) : null
              const year = d && Number.isFinite(d.getFullYear()) ? d.getFullYear() : undefined
              const releaseDate =
                d && year
                  ? `${year}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
                  : undefined
              return {
                id: String(a.id),
                source: 'netease' as const,
                title: String(a.name ?? '未知专辑'),
                artist: String(a.artist?.name || resolvedName),
                coverUrl: a.picUrl
                  ? `${String(a.picUrl).replace(/^http:/, 'https:')}?param=500y500`
                  : undefined,
                year,
                releaseDate,
                genre: a.subType ? String(a.subType) : a.type ? String(a.type) : undefined,
                trackCount: Number(a.size ?? 0),
                totalPlayCount: 0,
                collectedTrackCount: 0
              }
            })
            .sort((a, b) => {
              const da = a.releaseDate || `${a.year ?? 0}-00-00`
              const db = b.releaseDate || `${b.year ?? 0}-00-00`
              return db.localeCompare(da)
            })
        : []

      return {
        id: artistId,
        source: 'netease',
        name: resolvedName,
        avatarUrl,
        bio,
        hotTracks,
        albums
      }
    } catch {
      return null
    }
  }

  async getExploreFeed(refreshSeed = 0): Promise<ExploreFeed> {
    const dateLabel = getTodayDateLabel()
    const cookie = this.getCookie()
    const auth = await this.getAuthStatus()
    if (!cookie || !auth.loggedIn || !auth.profile?.userId) {
      return {
        source: 'netease',
        generatedAt: Date.now(),
        dateLabel,
        guessYouLike: [],
        daily30: [],
        top30Days: [],
        similarTracks: [],
        similarPlaylists: [],
        tasteProfile: { topArtists: [], topGenres: [], similarArtists: [], summary: '' }
      }
    }

    const api = getNcmApi()
    await this.ensureLikedCache()
    const localRecentRows = this.ctx.db.getRecentPlayCounts('netease', 30)
    const allLocalCounts = this.ctx.db.getPlayCountMap('netease')

    // 1. Call official NetEase account endpoints in parallel
    const [dailyRes, fmRes1, fmRes2, weekRecRes, recPlaylistsRes, persPlaylistsRes, likedTracks] =
      await Promise.all([
        api.recommend_songs({ cookie }).catch(() => null),
        api.personal_fm({ cookie }).catch(() => null),
        api.personal_fm({ cookie }).catch(() => null),
        api.user_record({ uid: auth.profile.userId, type: 1, cookie }).catch(() => null),
        api.recommend_resource({ cookie }).catch(() => null),
        api.personalized({ limit: 12, cookie }).catch(() => null),
        (async () => {
          try {
            if (!this.likedPlaylistId) {
              const pls = await this.getPlaylists()
              this.likedPlaylistId = (pls.find((p) => p.isLikedPlaylist) ?? pls[0])?.id ?? null
            }
            if (!this.likedPlaylistId) return [] as Track[]
            return await this.getPlaylistTracks(this.likedPlaylistId)
          } catch {
            return [] as Track[]
          }
        })()
      ])

    const annotateLiked = (t: Track): Track => ({
      ...t,
      liked: this.likedTrackIds.has(t.id)
    })

    // Official Daily 30 Songs
    const rawDaily = dailyRes?.body?.data?.dailySongs ?? []
    const officialDaily: Track[] = Array.isArray(rawDaily)
      ? rawDaily.map((s: unknown) => annotateLiked(mapNeteaseTrack(s)))
      : []

    // Official Personal FM ("猜你喜欢")
    const rawFm = [
      ...(Array.isArray(fmRes1?.body?.data) ? fmRes1.body.data : []),
      ...(Array.isArray(fmRes2?.body?.data) ? fmRes2.body.data : [])
    ]
    const fmTracks: Track[] = rawFm.map((s: unknown) => annotateLiked(mapNeteaseTrack(s)))

    // Official Recent Listening Rank (merged with local 30-day counts)
    const weekData = weekRecRes?.body?.weekData ?? []
    const top30Map = new Map<string, { track: Track; score: number }>()
    if (Array.isArray(weekData)) {
      for (const item of weekData) {
        if (!item?.song) continue
        const t = annotateLiked(mapNeteaseTrack(item.song))
        const playCnt = Number(item.playCount ?? item.score ?? 1)
        const localCnt = localRecentRows.find((r) => r.trackId === t.id)?.count ?? 0
        t.playCount = playCnt + localCnt
        top30Map.set(t.id, { track: t, score: (playCnt + localCnt) * 100 })
      }
    }
    const likedById = new Map(likedTracks.map((t) => [t.id, t]))
    for (const row of localRecentRows) {
      const existing = top30Map.get(row.trackId)
      if (existing) {
        existing.score += row.count * 120
        existing.track.playCount = Math.max(existing.track.playCount ?? 0, row.count)
      } else {
        const found = likedById.get(row.trackId)
        if (found) {
          top30Map.set(row.trackId, {
            track: { ...found, playCount: row.count },
            score: row.count * 120
          })
        }
      }
    }
    let top30Days = Array.from(top30Map.values())
      .sort((a, b) => b.score - a.score)
      .map((x) => x.track)
      .slice(0, 20)
    if (top30Days.length < 8 && likedTracks.length > 0) {
      top30Days = dedupeTracks([...top30Days, ...likedTracks.slice(0, 20)]).slice(0, 20)
    }

    // Analyze taste profile & search similar artists/tracks
    const seedProfile = analyzeTasteProfile([...top30Days, ...likedTracks], allLocalCounts)
    const simArtistsToSearch = seededShuffle(
      seedProfile.similarArtists,
      `${dateLabel}::ncm-sim::${refreshSeed}`
    ).slice(0, 3)

    const simSearchResults = await Promise.all(
      simArtistsToSearch.map((artist) => this.search(artist).catch(() => null))
    )
    const similarTrackPool: Track[] = []
    for (const res of simSearchResults) {
      if (res?.tracks) similarTrackPool.push(...res.tracks.slice(0, 8))
    }

    const tasteProfile = analyzeTasteProfile(
      [...top30Days, ...likedTracks],
      allLocalCounts,
      simArtistsToSearch
    )

    // Official Recommended Playlists
    const rawRecPl = [
      ...(Array.isArray(recPlaylistsRes?.body?.recommend) ? recPlaylistsRes.body.recommend : []),
      ...(Array.isArray(persPlaylistsRes?.body?.result) ? persPlaylistsRes.body.result : [])
    ]
    const seenPl = new Set<string>()
    const similarPlaylists: Playlist[] = []
    for (const p of rawRecPl) {
      const id = String(p?.id ?? '')
      if (!id || seenPl.has(id)) continue
      seenPl.add(id)
      const rawImg = p.picUrl ?? p.coverImgUrl ?? ''
      similarPlaylists.push({
        id,
        source: 'netease',
        title: String(p.name ?? '每日推荐歌单'),
        creator: String(p.creator?.nickname ?? p.copywriter ?? '网易云智能推荐'),
        coverUrl: rawImg ? `${String(rawImg).replace(/^http:/, 'https:')}?param=600y600` : undefined,
        trackCount: Number(p.trackCount ?? 0)
      })
    }

    const likedKeys = new Set(likedTracks.map(trackDedupKey))
    const freshSim = similarTrackPool.filter((t) => !likedKeys.has(trackDedupKey(t)))

    // Directly use the user's official NetEase Personal FM & Official Daily 30 Songs!
    const guessYouLike =
      fmTracks.length >= 6
        ? dedupeTracks(fmTracks).slice(0, 18)
        : dedupeTracks([
            ...fmTracks,
            ...officialDaily.slice(0, 12),
            ...seededShuffle(freshSim, `${dateLabel}::ncm-gs::${refreshSeed}`)
          ]).slice(0, 18)

    const daily30 =
      officialDaily.length >= 15
        ? dedupeTracks(officialDaily).slice(0, 30)
        : dedupeTracks([
            ...officialDaily,
            ...fmTracks,
            ...seededShuffle(freshSim, `${dateLabel}::ncm-ds::${refreshSeed}`),
            ...seededShuffle(likedTracks, `${dateLabel}::ncm-dl::${refreshSeed}`)
          ]).slice(0, 30)

    const similarTracks = dedupeTracks([
      ...seededShuffle(freshSim, `${dateLabel}::ncm-simt::${refreshSeed}`),
      ...seededShuffle(similarTrackPool, `${dateLabel}::ncm-simt2::${refreshSeed}`)
    ]).slice(0, 20)

    return {
      source: 'netease',
      generatedAt: Date.now(),
      dateLabel,
      guessYouLike,
      daily30,
      top30Days,
      similarTracks,
      similarPlaylists: seededShuffle(similarPlaylists, `${dateLabel}::ncm-pl::${refreshSeed}`).slice(0, 10),
      tasteProfile
    }
  }

  async getGuessYouLikeBatch(excludeSongIds: string[] = []): Promise<Track[]> {
    const cookie = this.getCookie()
    if (!cookie) return []
    const api = getNcmApi()
    await this.ensureLikedCache()
    const excludeSet = new Set(excludeSongIds)

    try {
      const [fm1, fm2, fm3] = await Promise.all([
        api.personal_fm({ cookie }).catch(() => null),
        api.personal_fm({ cookie }).catch(() => null),
        api.personal_fm({ cookie }).catch(() => null)
      ])
      const raw = [
        ...(Array.isArray(fm1?.body?.data) ? fm1.body.data : []),
        ...(Array.isArray(fm2?.body?.data) ? fm2.body.data : []),
        ...(Array.isArray(fm3?.body?.data) ? fm3.body.data : [])
      ]
      const mapped = raw
        .map((s: unknown) => {
          const t = mapNeteaseTrack(s)
          t.liked = this.likedTrackIds.has(t.id)
          return t
        })
        .filter((t) => t.id && !excludeSet.has(t.id))
      return dedupeTracks(mapped).slice(0, 12)
    } catch {
      return []
    }
  }

  /**
   * Sync listening history to NetEase Cloud Music (`scrobble`: startplay + playend),
   * updating "最近播放", "听歌排行", and daily listening count.
   */
  async scrobblePlay(track: Track, playedSec: number, sourceId?: string): Promise<boolean> {
    const cookie = this.getCookie()
    if (!cookie) return false
    const songId = String(track.id ?? '').trim()
    if (!/^\d+$/.test(songId)) return false
    const cleanSourceId =
      sourceId && /^\d+$/.test(sourceId)
        ? sourceId
        : /^\d+$/.test(String(track.albumId ?? ''))
          ? String(track.albumId)
          : '0'
    const time = Math.max(15, Math.round(playedSec || track.duration || 180))
    try {
      const api = getNcmApi()
      if (typeof api.scrobble !== 'function') return false
      const res = await api.scrobble({
        id: songId,
        sourceid: cleanSourceId,
        time,
        cookie
      })
      return Number(res?.body?.code ?? res?.status) === 200
    } catch {
      return false
    }
  }
}
