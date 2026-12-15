import { createHash, randomBytes } from 'crypto'
import { parseLrc } from '../../shared/lrcParser'
import type {
  Album,
  AlbumShelfResult,
  ArtistDetail,
  ArtistSummary,
  AudioQuality,
  AuthStatus,
  CustomSourceConfig,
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

function md5Hex(input: string): string {
  return createHash('md5').update(input).digest('hex')
}

function normalizeBaseUrl(raw?: string): string {
  return (raw ?? '').trim().replace(/\/+$/, '')
}

function parseExtraHeaders(headersJson?: string): Record<string, string> {
  if (!headersJson?.trim()) return {}
  try {
    const parsed = JSON.parse(headersJson)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const out: Record<string, string> = {}
      for (const [k, v] of Object.entries(parsed)) {
        if (typeof v === 'string' && k.trim()) out[k.trim()] = v
      }
      return out
    }
  } catch {
    // ignore malformed optional headers
  }
  return {}
}

export class CustomSourceProvider implements OnlineMusicProvider {
  readonly source = 'custom' as const
  private readonly ctx: ProviderContext

  constructor(ctx: ProviderContext) {
    this.ctx = ctx
  }

  getConfig(): CustomSourceConfig | null {
    const settings = this.ctx.db.getSettings()
    const cfg = settings.customSourceConfig
    if (!cfg?.baseUrl?.trim()) return null
    return {
      ...cfg,
      name: cfg.name?.trim() || '自定义音源',
      baseUrl: normalizeBaseUrl(cfg.baseUrl)
    }
  }

  private buildSubsonicUrl(cfg: CustomSourceConfig, endpoint: string, extra: Record<string, string> = {}): string {
    const salt = randomBytes(4).toString('hex')
    const token = md5Hex(`${cfg.password ?? ''}${salt}`)
    const params = new URLSearchParams({
      u: cfg.username ?? '',
      t: token,
      s: salt,
      v: '1.16.1',
      c: 'VinylPlayer',
      f: 'json',
      ...extra
    })
    return `${cfg.baseUrl}/rest/${endpoint}.view?${params.toString()}`
  }

  private getCustomJsonHeaders(cfg: CustomSourceConfig): Record<string, string> {
    const headers: Record<string, string> = {
      Accept: 'application/json',
      ...parseExtraHeaders(cfg.headersJson)
    }
    if (cfg.apiKey?.trim()) {
      headers['Authorization'] = cfg.apiKey.startsWith('Bearer ')
        ? cfg.apiKey.trim()
        : `Bearer ${cfg.apiKey.trim()}`
      headers['X-API-Key'] = cfg.apiKey.trim()
    }
    return headers
  }

  private mapSubsonicCover(cfg: CustomSourceConfig, coverArtId?: string): string | undefined {
    if (!coverArtId) return undefined
    return this.buildSubsonicUrl(cfg, 'getCoverArt', { id: String(coverArtId), size: '600' })
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private mapSubsonicTrack(cfg: CustomSourceConfig, raw: any): Track {
    const id = String(raw?.id ?? Math.random())
    return {
      id,
      source: 'custom',
      title: String(raw?.title ?? '未知曲目'),
      artist: String(raw?.artist ?? '未知艺术家'),
      albumId: String(raw?.albumId ?? `cs-al-${id}`),
      albumTitle: String(raw?.album ?? '未知专辑'),
      trackNo: raw?.track ? Number(raw.track) : undefined,
      year: raw?.year ? Number(raw.year) : undefined,
      genre: raw?.genre ? String(raw.genre) : undefined,
      duration: Number(raw?.duration ?? 0),
      coverUrl: this.mapSubsonicCover(cfg, raw?.coverArt),
      liked: Boolean(raw?.starred),
      extra: {
        suffix: String(raw?.suffix ?? 'mp3')
      }
    }
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private mapCustomJsonTrack(raw: any): Track {
    const id = String(raw?.id ?? raw?.songId ?? raw?.mid ?? Math.random())
    return {
      id,
      source: 'custom',
      title: String(raw?.title ?? raw?.name ?? '未知曲目'),
      artist: String(raw?.artist ?? raw?.singer ?? '未知艺术家'),
      albumId: String(raw?.albumId ?? raw?.album_id ?? `cs-al-${id}`),
      albumTitle: String(raw?.albumTitle ?? raw?.album ?? '未知专辑'),
      duration: Number(raw?.duration ?? 0),
      coverUrl: typeof raw?.coverUrl === 'string'
        ? raw.coverUrl
        : typeof raw?.cover === 'string'
          ? raw.cover
          : typeof raw?.pic === 'string'
            ? raw.pic
            : undefined,
      liked: Boolean(raw?.liked),
      extra: {
        streamUrl: String(raw?.streamUrl ?? raw?.url ?? raw?.audioUrl ?? ''),
        lyricUrl: String(raw?.lyricUrl ?? '')
      }
    }
  }

  async saveConfigAndConnect(config: CustomSourceConfig): Promise<{ ok: boolean; message: string; status: AuthStatus }> {
    const normalized: CustomSourceConfig = {
      ...config,
      name: config.name?.trim() || '自定义音源',
      baseUrl: normalizeBaseUrl(config.baseUrl)
    }
    if (!normalized.baseUrl || !/^https?:\/\//i.test(normalized.baseUrl)) {
      return {
        ok: false,
        message: '请输入以 http:// 或 https:// 开头的有效接口地址',
        status: { source: 'custom', loggedIn: false }
      }
    }

    // Live connectivity probe
    try {
      if (normalized.protocol === 'subsonic') {
        const res = await fetch(this.buildSubsonicUrl(normalized, 'ping'))
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const json = (await res.json().catch(() => null)) as any
        const sub = json?.['subsonic-response']
        if (!res.ok || sub?.status !== 'ok') {
          const errMsg = sub?.error?.message || `HTTP ${res.status}`
          return {
            ok: false,
            message: `Subsonic/Navidrome 连接校验失败：${errMsg}`,
            status: { source: 'custom', loggedIn: false }
          }
        }
      } else {
        const res = await fetch(normalized.baseUrl, {
          method: 'GET',
          headers: this.getCustomJsonHeaders(normalized)
        }).catch(() => null)
        if (!res) {
          return {
            ok: false,
            message: '无法连接到目标服务器，请检查地址与网络连通性',
            status: { source: 'custom', loggedIn: false }
          }
        }
      }
    } catch (err) {
      return {
        ok: false,
        message: `连接测试失败：${err instanceof Error ? err.message : '网络错误'}`,
        status: { source: 'custom', loggedIn: false }
      }
    }

    this.ctx.db.saveSettings({ customSourceConfig: normalized })
    const now = Date.now()
    const profile = {
      userId: normalized.username || normalized.protocol,
      nickname: normalized.name
    }
    this.ctx.vault.set({
      source: 'custom',
      cookie: '',
      token: normalized.apiKey || normalized.baseUrl,
      profile,
      loginMethod: 'web-fallback',
      updatedAt: now
    })
    this.ctx.emitLibraryChanged('custom')
    return {
      ok: true,
      message: `已连接自定义音源「${normalized.name}」`,
      status: {
        source: 'custom',
        loggedIn: true,
        profile,
        loginMethod: 'web-fallback',
        updatedAt: now
      }
    }
  }

  async getAuthStatus(): Promise<AuthStatus> {
    const cfg = this.getConfig()
    const cred = this.ctx.vault.get('custom')
    if (!cfg || !cred) {
      return { source: 'custom', loggedIn: false }
    }
    return {
      source: 'custom',
      loggedIn: true,
      profile: {
        userId: cfg.username || cfg.protocol,
        nickname: cfg.name
      },
      loginMethod: cred.loginMethod,
      updatedAt: cred.updatedAt
    }
  }

  async startQrLogin(): Promise<QrLoginSession> {
    throw new Error('自定义音源请直接在右侧填写接口地址与认证信息后保存连接')
  }

  async pollQrLogin(): Promise<QrPollResult> {
    return { status: 'error', message: '自定义音源使用接口配置连接' }
  }

  async openWebLoginFallback(): Promise<AuthStatus> {
    return this.getAuthStatus()
  }

  async logout(): Promise<void> {
    this.ctx.vault.delete('custom')
    this.ctx.emitLibraryChanged('custom')
  }

  async getPlaylists(): Promise<Playlist[]> {
    const cfg = this.getConfig()
    if (!cfg) return []
    try {
      if (cfg.protocol === 'subsonic') {
        const res = await fetch(this.buildSubsonicUrl(cfg, 'getPlaylists'))
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const json = (await res.json().catch(() => null)) as any
        const list = json?.['subsonic-response']?.playlists?.playlist ?? []
        if (!Array.isArray(list)) return []
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        return list.map((p: any) => ({
          id: String(p.id),
          source: 'custom' as const,
          title: String(p.name ?? '未命名歌单'),
          creator: String(p.owner ?? cfg.name),
          coverUrl: this.mapSubsonicCover(cfg, p.coverArt),
          trackCount: Number(p.songCount ?? 0),
          isLikedPlaylist: false,
          canEdit: false
        }))
      }
      const res = await fetch(`${cfg.baseUrl}/playlists`, {
        headers: this.getCustomJsonHeaders(cfg)
      })
      if (!res.ok) return []
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const json = (await res.json().catch(() => null)) as any
      const list = Array.isArray(json) ? json : json?.playlists ?? json?.data ?? []
      if (!Array.isArray(list)) return []
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      return list.map((p: any, idx: number) => ({
        id: String(p.id ?? idx),
        source: 'custom' as const,
        title: String(p.title ?? p.name ?? '自定义歌单'),
        creator: String(p.creator ?? cfg.name),
        coverUrl: typeof p.coverUrl === 'string' ? p.coverUrl : p.cover,
        trackCount: Number(p.trackCount ?? p.count ?? 0),
        isLikedPlaylist: false,
        canEdit: false
      }))
    } catch {
      return []
    }
  }

  async getPlaylistTracks(playlistId: string): Promise<Track[]> {
    const cfg = this.getConfig()
    if (!cfg) return []
    try {
      if (cfg.protocol === 'subsonic') {
        const res = await fetch(this.buildSubsonicUrl(cfg, 'getPlaylist', { id: playlistId }))
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const json = (await res.json().catch(() => null)) as any
        const entries = json?.['subsonic-response']?.playlist?.entry ?? []
        if (!Array.isArray(entries)) return []
        return entries.map((raw) => this.mapSubsonicTrack(cfg, raw))
      }
      const res = await fetch(`${cfg.baseUrl}/playlists/${encodeURIComponent(playlistId)}`, {
        headers: this.getCustomJsonHeaders(cfg)
      })
      if (!res.ok) return []
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const json = (await res.json().catch(() => null)) as any
      const list = Array.isArray(json) ? json : json?.tracks ?? json?.data ?? []
      if (!Array.isArray(list)) return []
      return list.map((raw) => this.mapCustomJsonTrack(raw))
    } catch {
      return []
    }
  }

  async getAlbumShelf(): Promise<AlbumShelfResult> {
    const cfg = this.getConfig()
    if (!cfg) {
      return {
        source: 'custom',
        visibleAlbums: [],
        hiddenAlbums: [],
        totalCount: 0,
        maxDefaultCount: 30
      }
    }
    const collectedAlbums: Album[] = []
    try {
      if (cfg.protocol === 'subsonic') {
        const res = await fetch(
          this.buildSubsonicUrl(cfg, 'getAlbumList2', { type: 'newest', size: '100' })
        )
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const json = (await res.json().catch(() => null)) as any
        const list = json?.['subsonic-response']?.albumList2?.album ?? []
        if (Array.isArray(list)) {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          for (const al of list as any[]) {
            collectedAlbums.push({
              id: String(al.id),
              source: 'custom',
              title: String(al.name ?? '未知专辑'),
              artist: String(al.artist ?? '未知艺术家'),
              coverUrl: this.mapSubsonicCover(cfg, al.coverArt),
              year: al.year ? Number(al.year) : undefined,
              genre: al.genre ? String(al.genre) : undefined,
              trackCount: Number(al.songCount ?? 0),
              totalPlayCount: 0,
              collectedTrackCount: Number(al.songCount ?? 0),
              isExplicitlyCollected: true
            })
          }
        }
      } else {
        const res = await fetch(`${cfg.baseUrl}/albums`, {
          headers: this.getCustomJsonHeaders(cfg)
        })
        if (res.ok) {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const json = (await res.json().catch(() => null)) as any
          const list = Array.isArray(json) ? json : json?.albums ?? json?.data ?? []
          if (Array.isArray(list)) {
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            for (const al of list as any[]) {
              collectedAlbums.push({
                id: String(al.id),
                source: 'custom',
                title: String(al.title ?? al.name ?? '未知专辑'),
                artist: String(al.artist ?? '未知艺术家'),
                coverUrl: al.coverUrl ?? al.cover ?? al.pic,
                year: al.year ? Number(al.year) : undefined,
                trackCount: Number(al.trackCount ?? 0),
                totalPlayCount: 0,
                collectedTrackCount: Number(al.trackCount ?? 0),
                isExplicitlyCollected: true
              })
            }
          }
        }
      }
    } catch {
      // ignore
    }

    return buildRankedAlbumShelf({
      source: 'custom',
      collectedAlbums,
      likedTracks: [],
      playCountMap: this.ctx.db.getPlayCountMap('custom')
    })
  }

  async getAlbumDetail(albumId: string, hintAlbum?: Album): Promise<Album | null> {
    const cfg = this.getConfig()
    if (!cfg) return hintAlbum ?? null
    try {
      if (cfg.protocol === 'subsonic') {
        const res = await fetch(this.buildSubsonicUrl(cfg, 'getAlbum', { id: albumId }))
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const json = (await res.json().catch(() => null)) as any
        const al = json?.['subsonic-response']?.album
        if (!al) return hintAlbum ?? null
        const songs = Array.isArray(al.song) ? al.song : []
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const tracks = songs.map((s: any) => this.mapSubsonicTrack(cfg, s))
        return {
          id: String(al.id),
          source: 'custom',
          title: String(al.name ?? hintAlbum?.title ?? '未知专辑'),
          artist: String(al.artist ?? hintAlbum?.artist ?? '未知艺术家'),
          coverUrl: this.mapSubsonicCover(cfg, al.coverArt) ?? hintAlbum?.coverUrl,
          year: al.year ? Number(al.year) : hintAlbum?.year,
          genre: al.genre ? String(al.genre) : hintAlbum?.genre,
          trackCount: tracks.length,
          totalPlayCount: 0,
          collectedTrackCount: tracks.length,
          tracks
        }
      }
      const res = await fetch(`${cfg.baseUrl}/albums/${encodeURIComponent(albumId)}`, {
        headers: this.getCustomJsonHeaders(cfg)
      })
      if (!res.ok) return hintAlbum ?? null
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const json = (await res.json().catch(() => null)) as any
      const rawTracks = Array.isArray(json?.tracks) ? json.tracks : Array.isArray(json) ? json : []
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const tracks = rawTracks.map((r: any) => this.mapCustomJsonTrack(r))
      return {
        id: albumId,
        source: 'custom',
        title: String(json?.title ?? json?.name ?? hintAlbum?.title ?? '未知专辑'),
        artist: String(json?.artist ?? hintAlbum?.artist ?? '未知艺术家'),
        coverUrl: json?.coverUrl ?? json?.cover ?? hintAlbum?.coverUrl,
        trackCount: tracks.length,
        totalPlayCount: 0,
        collectedTrackCount: tracks.length,
        tracks
      }
    } catch {
      return hintAlbum ?? null
    }
  }

  async search(keyword: string): Promise<SearchResult> {
    const cfg = this.getConfig()
    const q = keyword.trim()
    if (!cfg || !q) return { source: 'custom', keyword: q, tracks: [], albums: [], artists: [] }
    try {
      if (cfg.protocol === 'subsonic') {
        const res = await fetch(
          this.buildSubsonicUrl(cfg, 'search3', {
            query: q,
            songCount: '30',
            albumCount: '16',
            artistCount: '10'
          })
        )
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const json = (await res.json().catch(() => null)) as any
        const sr = json?.['subsonic-response']?.searchResult3 ?? {}
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const tracks: Track[] = (Array.isArray(sr.song) ? sr.song : []).map((s: any) =>
          this.mapSubsonicTrack(cfg, s)
        )
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const albums: Album[] = (Array.isArray(sr.album) ? sr.album : []).map((al: any) => ({
          id: String(al.id),
          source: 'custom' as const,
          title: String(al.name ?? '未知专辑'),
          artist: String(al.artist ?? ''),
          coverUrl: this.mapSubsonicCover(cfg, al.coverArt),
          year: al.year ? Number(al.year) : undefined,
          trackCount: Number(al.songCount ?? 0),
          totalPlayCount: 0,
          collectedTrackCount: 0
        }))
        const artists: ArtistSummary[] = (Array.isArray(sr.artist) ? sr.artist : []).map(
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          (ar: any) => ({
            id: String(ar.id),
            source: 'custom' as const,
            name: String(ar.name ?? ''),
            avatarUrl: this.mapSubsonicCover(cfg, ar.coverArt),
            albumCount: Number(ar.albumCount ?? 0)
          })
        )
        return { source: 'custom', keyword: q, tracks, albums, artists }
      }

      const res = await fetch(`${cfg.baseUrl}/search?q=${encodeURIComponent(q)}`, {
        headers: this.getCustomJsonHeaders(cfg)
      })
      if (!res.ok) return { source: 'custom', keyword: q, tracks: [], albums: [], artists: [] }
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const json = (await res.json().catch(() => null)) as any
      const rawTracks = Array.isArray(json?.tracks)
        ? json.tracks
        : Array.isArray(json?.data)
          ? json.data
          : Array.isArray(json)
            ? json
            : []
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const tracks: Track[] = rawTracks.map((r: any) => this.mapCustomJsonTrack(r))
      return { source: 'custom', keyword: q, tracks, albums: [], artists: [] }
    } catch {
      return { source: 'custom', keyword: q, tracks: [], albums: [], artists: [] }
    }
  }

  async resolveStreamUrl(track: Track, requestedQuality: AudioQuality): Promise<StreamResolution> {
    const cfg = this.getConfig()
    if (!cfg) {
      return {
        url: '',
        actualQuality: requestedQuality,
        requestedQuality,
        notice: '请先在音源管理中配置自定义音源'
      }
    }
    if (cfg.protocol === 'subsonic') {
      const streamUrl = this.buildSubsonicUrl(cfg, 'stream', { id: track.id })
      const suffix = track.extra?.suffix || 'flac'
      const mime = extToAudioMime(suffix)
      const proxyUrl = streamProxy.register(streamUrl, {}, mime)
      return {
        url: proxyUrl,
        actualQuality: suffix === 'flac' ? 'lossless' : 'high',
        requestedQuality,
        format: suffix
      }
    }

    let directUrl = track.extra?.streamUrl || ''
    if (!directUrl) {
      try {
        const res = await fetch(
          `${cfg.baseUrl}/stream/${encodeURIComponent(track.id)}?quality=${requestedQuality}`,
          { headers: this.getCustomJsonHeaders(cfg) }
        )
        const ct = res.headers.get('content-type') ?? ''
        if (ct.startsWith('audio/')) {
          directUrl = `${cfg.baseUrl}/stream/${encodeURIComponent(track.id)}?quality=${requestedQuality}`
        } else if (res.ok) {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const json = (await res.json().catch(() => null)) as any
          if (typeof json?.url === 'string') directUrl = json.url
          else if (typeof json?.data?.url === 'string') directUrl = json.data.url
        }
      } catch {
        // ignore
      }
    }
    if (directUrl) {
      const proxyUrl = streamProxy.register(
        directUrl,
        this.getCustomJsonHeaders(cfg),
        'audio/mpeg'
      )
      return {
        url: proxyUrl,
        actualQuality: requestedQuality,
        requestedQuality,
        format: 'mp3'
      }
    }
    return {
      url: '',
      actualQuality: requestedQuality,
      requestedQuality,
      notice: '自定义音源未返回有效音频流地址'
    }
  }

  async getLyrics(track: Track): Promise<LyricResult> {
    const cfg = this.getConfig()
    if (cfg?.protocol === 'subsonic') {
      try {
        const res = await fetch(
          this.buildSubsonicUrl(cfg, 'getLyrics', {
            artist: track.artist,
            title: track.title
          })
        )
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const json = (await res.json().catch(() => null)) as any
        const raw = String(json?.['subsonic-response']?.lyrics?.value ?? '')
        if (raw.trim()) {
          const parsed = parseLrc(raw)
          if (parsed.length > 0) return { lines: parsed, raw, source: 'online' }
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
      id: `cs-ar-${artistName}`,
      source: 'custom',
      name: artistName,
      avatarUrl: res.artists?.[0]?.avatarUrl ?? res.tracks[0]?.coverUrl,
      bio: '',
      hotTracks: res.tracks,
      albums: res.albums
    }
  }

  async getExploreFeed(refreshSeed = 0): Promise<ExploreFeed> {
    const shelf = await this.getAlbumShelf()
    const allAlbums = [...shelf.visibleAlbums, ...shelf.hiddenAlbums].slice(0, 6)
    const poolRaw: Track[] = []
    for (const alb of allAlbums) {
      const full = await this.getAlbumDetail(alb.id, alb)
      if (full?.tracks) poolRaw.push(...full.tracks)
    }
    const pool = dedupeTracks(poolRaw)
    const dateLabel = getTodayDateLabel()
    const seed = `custom-${dateLabel}-${refreshSeed}`
    const daily30 = seededShuffle(pool, `${seed}-daily`).slice(0, 30)
    const used = new Set(daily30.map(trackDedupKey))
    return {
      source: 'custom',
      dateLabel,
      tasteProfile: analyzeTasteProfile(pool, this.ctx.db.getPlayCountMap('custom')),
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
