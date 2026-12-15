import { randomBytes } from 'crypto'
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
import { extToAudioMime, streamProxy } from '../protocol/streamProxy'
import { fetchLrclibLyrics } from './sharedLyrics'
import type { OnlineMusicProvider, ProviderContext } from './types'
import { openWebLoginWindow } from './webLoginFallback'

const BODIAN_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36'

function normalizeCover(url?: string): string | undefined {
  if (!url) return undefined
  const clean = url.trim()
  if (!clean) return undefined
  if (clean.startsWith('http://') || clean.startsWith('https://')) {
    return clean.replace(/^http:/, 'https:')
  }
  return `https://img4.kuwo.cn/star/albumcover/${clean}`
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function mapBodianTrack(raw: any): Track {
  const rid = String(raw?.rid ?? raw?.id ?? raw?.MUSICRID?.replace(/^MUSIC_/, '') ?? '')
  const duration = Number(raw?.duration ?? raw?.DURATION ?? 0)
  return {
    id: rid || String(Math.random()),
    source: 'bodian',
    title: String(raw?.name ?? raw?.SONGNAME ?? '未知曲目'),
    artist: String(raw?.artist ?? raw?.ARTIST ?? '未知艺术家').replace(/&/g, ' / '),
    albumId: String(raw?.albumid ?? raw?.ALBUMID ?? `bd-al-${rid}`),
    albumTitle: String(raw?.album ?? raw?.ALBUM ?? '未知专辑'),
    duration,
    coverUrl: normalizeCover(raw?.albumpic ?? raw?.pic ?? raw?.pic120 ?? raw?.hts_MVPIC),
    liked: false,
    extra: {
      rid
    }
  }
}

export class BodianProvider implements OnlineMusicProvider {
  readonly source = 'bodian' as const
  private readonly ctx: ProviderContext
  private cachedToken = ''
  private cachedTokenTs = 0

  constructor(ctx: ProviderContext) {
    this.ctx = ctx
  }

  private getCred() {
    return this.ctx.vault.get('bodian')
  }

  private async ensureKuwoCsrf(): Promise<{ token: string; cookie: string }> {
    const credCookie = this.getCred()?.cookie ?? ''
    if (this.cachedToken && Date.now() - this.cachedTokenTs < 15 * 60_000) {
      const merged = credCookie
        ? `${credCookie}; kw_token=${this.cachedToken}`
        : `kw_token=${this.cachedToken}`
      return { token: this.cachedToken, cookie: merged }
    }
    const token = randomBytes(8).toString('hex')
    this.cachedToken = token
    this.cachedTokenTs = Date.now()
    const merged = credCookie ? `${credCookie}; kw_token=${token}` : `kw_token=${token}`
    return { token, cookie: merged }
  }

  private async getKuwoHeaders(): Promise<Record<string, string>> {
    const { token, cookie } = await this.ensureKuwoCsrf()
    return {
      'User-Agent': BODIAN_UA,
      Referer: 'https://www.kuwo.cn/',
      csrf: token,
      Cookie: cookie,
      Accept: 'application/json'
    }
  }

  async getAuthStatus(): Promise<AuthStatus> {
    const cred = this.getCred()
    if (!cred?.cookie && !cred?.token) {
      return { source: 'bodian', loggedIn: false }
    }
    return {
      source: 'bodian',
      loggedIn: true,
      profile: cred.profile,
      loginMethod: cred.loginMethod,
      updatedAt: cred.updatedAt
    }
  }

  async startQrLogin(): Promise<QrLoginSession> {
    throw new Error('波点音乐请点击下方「官方窗口登录」完成酷我/波点账号认证')
  }

  async pollQrLogin(): Promise<QrPollResult> {
    return { status: 'error', message: '请使用官方窗口登录波点音乐' }
  }

  async openWebLoginFallback(): Promise<AuthStatus> {
    const captured = await openWebLoginWindow({
      source: 'bodian',
      title: '波点 / 酷我音乐官方登录',
      url: 'https://www.kuwo.cn/',
      cookieDomains: ['kuwo.cn', '.kuwo.cn', 'bodian.kuwo.cn'],
      isAuthenticated: (map) =>
        Boolean(map.get('userid') || map.get('websid') || map.get('loginUid') || map.get('token')),
      parent: this.ctx.getMainWindow()
    })
    const uid =
      captured.cookieMap.get('userid') ||
      captured.cookieMap.get('loginUid') ||
      `bd-${Date.now().toString(36)}`
    const profile: AuthUserProfile = {
      userId: uid,
      nickname: captured.cookieMap.get('uname')
        ? decodeURIComponent(captured.cookieMap.get('uname')!)
        : `波点用户 (${uid.slice(-4)})`
    }
    const now = Date.now()
    this.ctx.vault.set({
      source: 'bodian',
      cookie: captured.cookieHeader,
      token: captured.cookieMap.get('websid') || captured.cookieMap.get('token') || '',
      profile,
      loginMethod: 'web-fallback',
      updatedAt: now
    })
    this.ctx.emitLibraryChanged('bodian')
    return {
      source: 'bodian',
      loggedIn: true,
      profile,
      loginMethod: 'web-fallback',
      updatedAt: now
    }
  }

  async logout(): Promise<void> {
    this.ctx.vault.delete('bodian')
    this.ctx.emitLibraryChanged('bodian')
  }

  async getPlaylists(): Promise<Playlist[]> {
    try {
      const res = await fetch(
        'https://wapi.kuwo.cn/api/pc/classify/playlist/getRcmPlayList?loginUid=0&loginSid=0&appUid=76039576&pn=1&rn=24&order=hot',
        { headers: await this.getKuwoHeaders() }
      )
      if (!res.ok) return []
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const json = (await res.json().catch(() => null)) as any
      const list = json?.data?.data ?? []
      if (!Array.isArray(list)) return []
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      return list.map((p: any) => ({
        id: String(p.id),
        source: 'bodian' as const,
        title: String(p.name ?? '波点精选歌单'),
        creator: String(p.uname ?? '波点音乐'),
        coverUrl: normalizeCover(p.img),
        trackCount: Number(p.total ?? 0),
        isLikedPlaylist: false,
        canEdit: false
      }))
    } catch {
      return []
    }
  }

  async getPlaylistTracks(playlistId: string): Promise<Track[]> {
    try {
      const res = await fetch(
        `http://nplserver.kuwo.cn/pl.svc?op=getlistinfo&pid=${encodeURIComponent(playlistId)}&pn=0&rn=120&encode=utf8&keyset=pl2012&identity=kuwo&pcmp4=1`,
        { headers: { 'User-Agent': BODIAN_UA } }
      )
      if (!res.ok) return []
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const json = (await res.json().catch(() => null)) as any
      const list = json?.musiclist ?? []
      if (!Array.isArray(list)) return []
      const localCounts = this.ctx.db.getPlayCountMap('bodian')
      return list.map((raw) => {
        const t = mapBodianTrack(raw)
        t.playCount = localCounts.get(t.id) ?? 0
        return t
      })
    } catch {
      return []
    }
  }

  async getAlbumShelf(): Promise<AlbumShelfResult> {
    if (!this.getCred()) {
      return {
        source: 'bodian',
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
      if (collectedTracks.length >= 120) break
    }
    return buildRankedAlbumShelf({
      source: 'bodian',
      collectedAlbums: [],
      likedTracks: collectedTracks,
      playCountMap: this.ctx.db.getPlayCountMap('bodian')
    })
  }

  async getAlbumDetail(albumId: string, hintAlbum?: Album): Promise<Album | null> {
    try {
      const res = await fetch(
        `https://www.kuwo.cn/api/www/album/albumInfo?albumId=${encodeURIComponent(albumId)}&pn=1&rn=100`,
        { headers: await this.getKuwoHeaders() }
      )
      if (res.ok) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const json = (await res.json().catch(() => null)) as any
        const data = json?.data
        if (data?.musicList && Array.isArray(data.musicList)) {
          const tracks: Track[] = data.musicList.map(mapBodianTrack)
          return {
            id: albumId,
            source: 'bodian',
            title: String(data.album ?? hintAlbum?.title ?? '未知专辑'),
            artist: String(data.artist ?? hintAlbum?.artist ?? '未知艺术家'),
            coverUrl: normalizeCover(data.pic) ?? hintAlbum?.coverUrl,
            year: data.releaseDate
              ? Number.parseInt(String(data.releaseDate).slice(0, 4), 10) || undefined
              : hintAlbum?.year,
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
    if (!q) return { source: 'bodian', keyword: q, tracks: [], albums: [], artists: [] }
    try {
      const res = await fetch(
        `http://search.kuwo.cn/r.s?all=${encodeURIComponent(q)}&ft=music&rformat=json&encoding=utf8&pcjson=1&pn=0&rn=30`,
        { headers: { 'User-Agent': BODIAN_UA } }
      )
      if (!res.ok) return { source: 'bodian', keyword: q, tracks: [], albums: [], artists: [] }
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const json = (await res.json().catch(() => null)) as any
      const list = Array.isArray(json?.abslist) ? json.abslist : []
      const tracks: Track[] = list.map(mapBodianTrack)
      const albumMap = new Map<string, Album>()
      const artistMap = new Map<string, ArtistSummary>()
      for (const t of tracks) {
        if (t.albumId && !albumMap.has(t.albumId)) {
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
        const primaryArtist = t.artist.split(/[/、]/)[0]?.trim()
        if (primaryArtist && !artistMap.has(primaryArtist)) {
          artistMap.set(primaryArtist, {
            id: `bd-ar-${primaryArtist}`,
            source: 'bodian',
            name: primaryArtist,
            avatarUrl: t.coverUrl,
            albumCount: 1
          })
        }
      }
      return {
        source: 'bodian',
        keyword: q,
        tracks,
        albums: Array.from(albumMap.values()),
        artists: Array.from(artistMap.values())
      }
    } catch {
      return { source: 'bodian', keyword: q, tracks: [], albums: [], artists: [] }
    }
  }

  async resolveStreamUrl(track: Track, requestedQuality: AudioQuality): Promise<StreamResolution> {
    const rid = track.extra?.rid || track.id
    if (!rid) {
      return { url: '', actualQuality: requestedQuality, requestedQuality, notice: '缺少波点曲目 ID' }
    }
    const brCandidates: Array<{ br: string; quality: AudioQuality; ext: string }> =
      requestedQuality === 'lossless' || requestedQuality === 'hires'
        ? [
            { br: '2000kflac', quality: 'lossless', ext: 'flac' },
            { br: '320kmp3', quality: 'high', ext: 'mp3' },
            { br: '128kmp3', quality: 'standard', ext: 'mp3' }
          ]
        : [
            { br: '320kmp3', quality: 'high', ext: 'mp3' },
            { br: '128kmp3', quality: 'standard', ext: 'mp3' }
          ]

    for (const c of brCandidates) {
      try {
        const res = await fetch(
          `http://mobi.kuwo.cn/mobi.s?f=web&source=kwplayer_ar_5.1.0.0_B_jiakong_vh.apk&type=convert_url_with_sign&rid=${encodeURIComponent(rid)}&br=${c.br}`,
          { headers: { 'User-Agent': 'okhttp/3.10.0' } }
        )
        if (!res.ok) continue
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const json = (await res.json().catch(() => null)) as any
        const audioUrl = String(json?.data?.url ?? '')
        if (!audioUrl.startsWith('http')) continue
        const mime = extToAudioMime(c.ext)
        const probed = await streamProxy.probeAndRegister([audioUrl], {
          headers: { 'User-Agent': BODIAN_UA },
          fallbackMime: mime
        })
        if (probed) {
          return {
            url: probed.proxyUrl,
            actualQuality: c.quality,
            requestedQuality,
            format: c.ext
          }
        }
      } catch {
        // try lower bitrate
      }
    }
    return {
      url: '',
      actualQuality: requestedQuality,
      requestedQuality,
      notice: '波点/酷我该曲目暂无法获取可播放音频流'
    }
  }

  async getLyrics(track: Track): Promise<LyricResult> {
    const rid = track.extra?.rid || track.id
    if (rid) {
      try {
        const res = await fetch(
          `http://m.kuwo.cn/newh5/singles/songinfoandlrc?musicId=${encodeURIComponent(rid)}`,
          { headers: { 'User-Agent': BODIAN_UA } }
        )
        if (res.ok) {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const json = (await res.json().catch(() => null)) as any
          const lrcList = json?.data?.lrclist
          if (Array.isArray(lrcList) && lrcList.length > 0) {
            const lines = lrcList
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              .map((row: any) => ({
                time: Number(row?.time ?? 0),
                text: String(row?.lineLyric ?? '').trim()
              }))
              .filter((l: { text: string }) => Boolean(l.text))
            if (lines.length > 0) return { lines, source: 'online' }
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
      id: `bd-ar-${artistName}`,
      source: 'bodian',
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
    const seed = `bodian-${dateLabel}-${refreshSeed}`
    const daily30 = seededShuffle(pool, `${seed}-daily`).slice(0, 30)
    const used = new Set(daily30.map(trackDedupKey))
    return {
      source: 'bodian',
      dateLabel,
      tasteProfile: analyzeTasteProfile(pool, this.ctx.db.getPlayCountMap('bodian')),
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
