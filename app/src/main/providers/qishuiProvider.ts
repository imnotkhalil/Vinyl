import QRCode from 'qrcode'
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

const QISHUI_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function resolveQishuiCover(obj: any): string | undefined {
  const url =
    obj?.url_cover?.urls?.[0] ??
    obj?.cover?.urls?.[0] ??
    obj?.album?.url_cover?.urls?.[0] ??
    obj?.url_cover?.uri ??
    obj?.cover_url ??
    obj?.pic
  if (!url || typeof url !== 'string') return undefined
  if (url.startsWith('http://') || url.startsWith('https://')) {
    return url.replace(/^http:/, 'https:')
  }
  return undefined
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function mapQishuiTrack(raw: any): Track {
  const item = raw?.entity?.track ?? raw?.track ?? raw ?? {}
  const album = item.album ?? {}
  const artists = Array.isArray(item.artists)
    ? item.artists.map((a: { name?: string }) => String(a?.name ?? '')).filter(Boolean)
    : []
  const durMs = Number(item.duration ?? item.duration_ms ?? 0)
  return {
    id: String(item.id ?? item.track_id ?? Math.random()),
    source: 'qishui',
    title: String(item.name ?? item.title ?? '未知曲目'),
    artist: artists.join(' / ') || String(item.artist_name ?? '未知艺术家'),
    albumId: String(album.id ?? `qs-al-${item.id ?? 'unknown'}`),
    albumTitle: String(album.name ?? '未知专辑'),
    duration: durMs > 1000 ? durMs / 1000 : durMs,
    coverUrl: resolveQishuiCover(item) ?? resolveQishuiCover(album),
    liked: false,
    extra: {
      playUrl: String(item.play_url ?? item.preview?.url ?? ''),
      vid: String(item.vid ?? '')
    }
  }
}

export class QishuiProvider implements OnlineMusicProvider {
  readonly source = 'qishui' as const
  private readonly ctx: ProviderContext
  private activeQrSessions = new Map<string, { token: string; expiresAt: number }>()

  constructor(ctx: ProviderContext) {
    this.ctx = ctx
  }

  private getCred() {
    return this.ctx.vault.get('qishui')
  }

  private getHeaders(): Record<string, string> {
    const cookie = this.getCred()?.cookie ?? ''
    return {
      'User-Agent': QISHUI_UA,
      Referer: 'https://music.douyin.com/',
      Origin: 'https://music.douyin.com',
      Accept: 'application/json',
      ...(cookie ? { Cookie: cookie } : {})
    }
  }

  async getAuthStatus(): Promise<AuthStatus> {
    const cred = this.getCred()
    if (!cred?.cookie && !cred?.token) {
      return { source: 'qishui', loggedIn: false }
    }
    return {
      source: 'qishui',
      loggedIn: true,
      profile: cred.profile,
      loginMethod: cred.loginMethod,
      updatedAt: cred.updatedAt
    }
  }

  async startQrLogin(): Promise<QrLoginSession> {
    const res = await fetch(
      'https://sso.douyin.com/get_qrcode/?service=https%3A%2F%2Fmusic.douyin.com%2F&need_logo=false&aid=386088',
      { headers: { 'User-Agent': QISHUI_UA, Referer: 'https://music.douyin.com/' } }
    )
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const json = (await res.json().catch(() => null)) as any
    const token = String(json?.data?.token ?? '')
    const qrRaw = String(json?.data?.qrcode ?? '')
    const qrIndexUrl = String(json?.data?.qrcode_index_url ?? '')
    if (!token || (!qrRaw && !qrIndexUrl)) {
      throw new Error('汽水音乐原生二维码暂不可用，请点击下方「官方窗口登录」')
    }
    const qrDataUrl = qrRaw
      ? qrRaw.startsWith('data:image')
        ? qrRaw
        : `data:image/png;base64,${qrRaw}`
      : await QRCode.toDataURL(qrIndexUrl, { width: 240, margin: 2 })
    const expiresAt = Date.now() + 180_000
    this.activeQrSessions.set(token, { token, expiresAt })
    return {
      source: 'qishui',
      sessionId: token,
      qrDataUrl,
      expiresAt,
      message: '请使用抖音 / 汽水音乐 App 扫码登录'
    }
  }

  async pollQrLogin(sessionId: string): Promise<QrPollResult> {
    const sess = this.activeQrSessions.get(sessionId)
    if (!sess) return { status: 'expired', message: '二维码已过期，请刷新' }
    try {
      const res = await fetch(
        `https://sso.douyin.com/check_qrconnect/?service=https%3A%2F%2Fmusic.douyin.com%2F&token=${encodeURIComponent(sess.token)}&aid=386088`,
        { headers: { 'User-Agent': QISHUI_UA, Referer: 'https://music.douyin.com/' } }
      )
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const json = (await res.json().catch(() => null)) as any
      const status = String(json?.data?.status ?? '')
      if (status === '1') return { status: 'waiting', message: '等待汽水音乐 / 抖音扫码...' }
      if (status === '2') return { status: 'scanned', message: '已扫码，请在手机端确认登录' }
      if (status === '3') {
        this.activeQrSessions.delete(sessionId)
        const redirectUrl = String(json?.data?.redirect_url ?? '')
        let cookieHeader = ''
        if (redirectUrl) {
          const r2 = await fetch(redirectUrl, {
            redirect: 'manual',
            headers: { 'User-Agent': QISHUI_UA }
          })
          const setCookies = r2.headers.getSetCookie?.() ?? []
          cookieHeader = setCookies.map((c) => c.split(';')[0]).join('; ')
        }
        const profile: AuthUserProfile = {
          userId: String(json?.data?.user_id ?? `qs-${Date.now().toString(36)}`),
          nickname: String(json?.data?.screen_name ?? '汽水音乐用户')
        }
        this.ctx.vault.set({
          source: 'qishui',
          cookie: cookieHeader || `sessionid=${sess.token}`,
          token: sess.token,
          profile,
          loginMethod: 'qr',
          updatedAt: Date.now()
        })
        this.ctx.emitLibraryChanged('qishui')
        return { status: 'confirmed', message: '汽水音乐登录成功', profile }
      }
      if (status === '4' || status === '5') {
        this.activeQrSessions.delete(sessionId)
        return { status: 'expired', message: '二维码已失效，请刷新' }
      }
      return { status: 'waiting', message: '等待扫码确认...' }
    } catch {
      return { status: 'error', message: '扫码状态查询失败，建议使用官方窗口登录' }
    }
  }

  async openWebLoginFallback(): Promise<AuthStatus> {
    const captured = await openWebLoginWindow({
      source: 'qishui',
      title: '汽水音乐官方登录',
      url: 'https://music.douyin.com/',
      cookieDomains: ['douyin.com', '.douyin.com', 'qishui.com', '.qishui.com'],
      isAuthenticated: (map) =>
        Boolean(map.get('sessionid') || map.get('sid_tt') || map.get('sessionid_ss')),
      parent: this.ctx.getMainWindow()
    })
    const sid =
      captured.cookieMap.get('sessionid') ||
      captured.cookieMap.get('sid_tt') ||
      captured.cookieMap.get('sessionid_ss') ||
      ''
    const uid = captured.cookieMap.get('uid_tt') || `qs-${sid.slice(0, 8)}`
    const profile: AuthUserProfile = {
      userId: uid,
      nickname: '汽水音乐用户'
    }
    const now = Date.now()
    this.ctx.vault.set({
      source: 'qishui',
      cookie: captured.cookieHeader,
      token: sid,
      profile,
      loginMethod: 'web-fallback',
      updatedAt: now
    })
    this.ctx.emitLibraryChanged('qishui')
    return {
      source: 'qishui',
      loggedIn: true,
      profile,
      loginMethod: 'web-fallback',
      updatedAt: now
    }
  }

  async logout(): Promise<void> {
    this.ctx.vault.delete('qishui')
    this.ctx.emitLibraryChanged('qishui')
  }

  async getPlaylists(): Promise<Playlist[]> {
    const headers = this.getHeaders()
    const endpoints = [
      'https://api.qishui.com/luna/pc/me/playlist?count=50',
      'https://beta-luna.douyin.com/luna/pc/me/playlist?count=50',
      'https://beta-luna.douyin.com/luna/discover/mix'
    ]
    for (const url of endpoints) {
      try {
        const res = await fetch(url, { headers })
        if (!res.ok) continue
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const json = (await res.json().catch(() => null)) as any
        const rawList =
          json?.playlists ??
          json?.data?.playlists ??
          json?.my_playlists ??
          json?.blocks?.flatMap((b: { items?: unknown[] }) => b.items ?? []) ??
          []
        if (!Array.isArray(rawList) || rawList.length === 0) continue
        return rawList
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          .map((item: any, idx: number) => {
            const p = item?.playlist ?? item?.entity?.playlist ?? item
            if (!p?.id && !p?.playlist_id) return null
            const title = String(p.title ?? p.name ?? '汽水歌单')
            const isLiked = idx === 0 || title.includes('我喜欢') || p.type === 'liked'
            return {
              id: String(p.id ?? p.playlist_id),
              source: 'qishui' as const,
              title,
              creator: String(p.owner?.nickname ?? '汽水音乐'),
              coverUrl: isLiked ? LIKED_PLAYLIST_COVER_URL : resolveQishuiCover(p),
              trackCount: Number(p.count_tracks ?? p.track_count ?? 0),
              isLikedPlaylist: isLiked,
              canEdit: false
            }
          })
          .filter(Boolean) as Playlist[]
      } catch {
        // try next endpoint
      }
    }
    return []
  }

  async getPlaylistTracks(playlistId: string): Promise<Track[]> {
    const headers = this.getHeaders()
    for (const host of ['https://api.qishui.com', 'https://beta-luna.douyin.com']) {
      try {
        const res = await fetch(
          `${host}/luna/playlist/detail?playlist_id=${encodeURIComponent(playlistId)}&count=100`,
          { headers }
        )
        if (!res.ok) continue
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const json = (await res.json().catch(() => null)) as any
        const list = json?.media_resources ?? json?.tracks ?? json?.data?.media_resources ?? []
        if (!Array.isArray(list) || list.length === 0) continue
        const localCounts = this.ctx.db.getPlayCountMap('qishui')
        return list.map((raw) => {
          const t = mapQishuiTrack(raw)
          t.playCount = localCounts.get(t.id) ?? 0
          return t
        })
      } catch {
        // try next host
      }
    }
    return []
  }

  async getAlbumShelf(): Promise<AlbumShelfResult> {
    if (!this.getCred()) {
      return {
        source: 'qishui',
        visibleAlbums: [],
        hiddenAlbums: [],
        totalCount: 0,
        maxDefaultCount: 30
      }
    }
    const playlists = await this.getPlaylists()
    const collectedTracks: Track[] = []
    const seen = new Set<string>()
    for (const pl of playlists.slice(0, 3)) {
      const tracks = await this.getPlaylistTracks(pl.id)
      for (const t of tracks) {
        if (seen.has(t.id)) continue
        seen.add(t.id)
        collectedTracks.push(t)
      }
    }
    return buildRankedAlbumShelf({
      source: 'qishui',
      collectedAlbums: [],
      likedTracks: collectedTracks,
      playCountMap: this.ctx.db.getPlayCountMap('qishui')
    })
  }

  async getAlbumDetail(albumId: string, hintAlbum?: Album): Promise<Album | null> {
    if (hintAlbum?.tracks && hintAlbum.tracks.length > 0) return hintAlbum
    try {
      const res = await fetch(
        `https://api.qishui.com/luna/album/detail?album_id=${encodeURIComponent(albumId)}`,
        { headers: this.getHeaders() }
      )
      if (res.ok) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const json = (await res.json().catch(() => null)) as any
        const tracksRaw = json?.tracks ?? json?.media_resources ?? []
        if (Array.isArray(tracksRaw) && tracksRaw.length > 0) {
          const tracks = tracksRaw.map(mapQishuiTrack)
          return {
            id: albumId,
            source: 'qishui',
            title: String(json?.album?.name ?? hintAlbum?.title ?? '未知专辑'),
            artist: String(hintAlbum?.artist ?? tracks[0]?.artist ?? '未知艺术家'),
            coverUrl: resolveQishuiCover(json?.album) ?? hintAlbum?.coverUrl,
            trackCount: tracks.length,
            totalPlayCount: 0,
            collectedTrackCount: tracks.length,
            tracks
          }
        }
      }
    } catch {
      // ignore
    }
    return hintAlbum ?? null
  }

  async search(keyword: string): Promise<SearchResult> {
    const q = keyword.trim()
    if (!q) return { source: 'qishui', keyword: q, tracks: [], albums: [], artists: [] }
    const headers = this.getHeaders()
    for (const url of [
      `https://api.qishui.com/luna/pc/search/track?q=${encodeURIComponent(q)}&count=25`,
      `https://beta-luna.douyin.com/luna/pc/search/track?q=${encodeURIComponent(q)}&count=25`
    ]) {
      try {
        const res = await fetch(url, { headers })
        if (!res.ok) continue
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const json = (await res.json().catch(() => null)) as any
        const groups = json?.result_groups ?? json?.data?.result_groups ?? []
        const rawItems = Array.isArray(groups)
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          ? groups.flatMap((g: any) => g?.data ?? g?.items ?? [])
          : Array.isArray(json?.tracks)
            ? json.tracks
            : []
        if (rawItems.length === 0) continue
        const tracks: Track[] = rawItems.map(mapQishuiTrack)
        const albumMap = new Map<string, Album>()
        const artistMap = new Map<string, ArtistSummary>()
        for (const t of tracks) {
          if (t.albumId && !albumMap.has(t.albumId)) {
            albumMap.set(t.albumId, {
              id: t.albumId,
              source: 'qishui',
              title: t.albumTitle,
              artist: t.artist,
              coverUrl: t.coverUrl,
              trackCount: 1,
              totalPlayCount: 0,
              collectedTrackCount: 0
            })
          }
          const primaryArtist = t.artist.split(/[/、]/)[0]?.trim()
          if (primaryArtist && !artistMap.has(primaryArtist)) {
            artistMap.set(primaryArtist, {
              id: `qs-ar-${primaryArtist}`,
              source: 'qishui',
              name: primaryArtist,
              avatarUrl: t.coverUrl,
              albumCount: 1
            })
          }
        }
        return {
          source: 'qishui',
          keyword: q,
          tracks,
          albums: Array.from(albumMap.values()),
          artists: Array.from(artistMap.values())
        }
      } catch {
        // try next host
      }
    }
    return { source: 'qishui', keyword: q, tracks: [], albums: [], artists: [] }
  }

  async resolveStreamUrl(track: Track, requestedQuality: AudioQuality): Promise<StreamResolution> {
    let directUrl = track.extra?.playUrl || ''
    if (!directUrl && track.id) {
      try {
        const res = await fetch(
          `https://beta-luna.douyin.com/luna/h5/seo_track?track_id=${encodeURIComponent(track.id)}`,
          { headers: this.getHeaders() }
        )
        if (res.ok) {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const json = (await res.json().catch(() => null)) as any
          const urlInfo =
            json?.seo_track?.track_player?.url_player_info ??
            json?.track_player?.url_player_info ??
            json?.play_url
          if (typeof urlInfo === 'string' && urlInfo.startsWith('http')) {
            directUrl = urlInfo
          }
        }
      } catch {
        // ignore
      }
    }
    if (directUrl) {
      const proxyUrl = streamProxy.register(directUrl, this.getHeaders(), 'audio/mp4')
      return {
        url: proxyUrl,
        actualQuality: 'high',
        requestedQuality,
        format: 'm4a'
      }
    }
    return {
      url: '',
      actualQuality: requestedQuality,
      requestedQuality,
      notice: '汽水音乐该曲目音频流受风控签名限制，请确认登录态有效或稍后重试'
    }
  }

  async getLyrics(track: Track): Promise<LyricResult> {
    if (track.id) {
      try {
        const res = await fetch(
          `https://beta-luna.douyin.com/luna/h5/seo_track?track_id=${encodeURIComponent(track.id)}`,
          { headers: this.getHeaders() }
        )
        if (res.ok) {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const json = (await res.json().catch(() => null)) as any
          const rawLrc = String(json?.lyric?.content ?? json?.seo_track?.lyric?.content ?? '')
          if (rawLrc.trim()) {
            const lines = parseLrc(rawLrc)
            if (lines.length > 0) return { lines, raw: rawLrc, source: 'online' }
          }
        }
      } catch {
        // fallback to LRCLIB
      }
    }
    return fetchLrclibLyrics(track)
  }

  async getArtistDetail(artistName: string): Promise<ArtistDetail | null> {
    const res = await this.search(artistName)
    if (res.tracks.length === 0 && res.albums.length === 0) return null
    return {
      id: `qs-ar-${artistName}`,
      source: 'qishui',
      name: artistName,
      avatarUrl: res.tracks[0]?.coverUrl,
      bio: '',
      hotTracks: res.tracks,
      albums: res.albums
    }
  }

  async getExploreFeed(refreshSeed = 0): Promise<ExploreFeed> {
    const playlists = await this.getPlaylists()
    const poolRaw: Track[] = []
    for (const pl of playlists.slice(0, 2)) {
      poolRaw.push(...(await this.getPlaylistTracks(pl.id)))
    }
    const pool = dedupeTracks(poolRaw)
    const dateLabel = getTodayDateLabel()
    const seed = `qishui-${dateLabel}-${refreshSeed}`
    const daily30 = seededShuffle(pool, `${seed}-daily`).slice(0, 30)
    const used = new Set(daily30.map(trackDedupKey))
    return {
      source: 'qishui',
      dateLabel,
      tasteProfile: analyzeTasteProfile(pool, this.ctx.db.getPlayCountMap('qishui')),
      daily30,
      guessYouLike: seededShuffle(pool, `${seed}-guess`).slice(0, 12),
      top30Days: pool.slice(0, 30),
      similarTracks: seededShuffle(
        pool.filter((t) => !used.has(trackDedupKey(t))),
        `${seed}-sim`
      ).slice(0, 15),
      similarPlaylists: [],
      generatedAt: Date.now()
    }
  }
}
