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
import { decryptQishuiAudioBuffer, decryptSpadeA } from './qishuiDecrypt'
import { fetchLrclibLyrics } from './sharedLyrics'
import type { OnlineMusicProvider, ProviderContext } from './types'
import { openWebLoginWindow } from './webLoginFallback'

const QISHUI_PC_HOST = 'https://api.qishui.com'
const QISHUI_LUNA_HOST = 'https://beta-luna.douyin.com'

const QISHUI_WEB_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36'
const QISHUI_PC_UA = 'LunaPC/3.0.0(290101097)'
const QISHUI_APP_UA = 'Luna/19.1.0 Android'

const PASSPORT_FIXED = {
  aid: '386088',
  passport_jssdk_version: '2.4.13',
  passport_jssdk_type: 'normal',
  is_from_ttaccountsdk: '1',
  next: 'https://api.qishui.com',
  need_logo: 'false',
  need_short_url: 'false',
  is_frontier: 'true',
  is_new_login: '1',
  iid: '27960026095955',
  version_code: '30020100'
} as const

function randomNumericId(length: number): string {
  let value = ''
  while (value.length < length) {
    value += Math.floor(Math.random() * 10)
  }
  return value
}

/**
 * DouyinPic/Luna cover objects return HTTP 400 when `urls[0] + uri` is requested bare
 * without an image processing suffix (`~c5_720x720.jpeg`). Appending `~c5_720x720.jpeg`
 * yields HTTP 200 image/jpeg across all p3-luna/p6-luna/p9-luna CDN hosts.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function resolveQishuiCover(obj: any): string | undefined {
  if (!obj) return undefined
  if (typeof obj === 'string') {
    const trimmed = obj.trim()
    if (!trimmed) return undefined
    if (/douyinpic\.com\/img\/tos-/i.test(trimmed) && !trimmed.includes('~') && !/\.(jpg|jpeg|png|webp)(\?|$)/i.test(trimmed)) {
      return `${trimmed}~c5_720x720.jpeg`
    }
    return trimmed
  }
  if (Array.isArray(obj)) {
    return resolveQishuiCover(obj[0])
  }
  const urls: string[] = Array.isArray(obj.urls)
    ? obj.urls
    : Array.isArray(obj.url_list)
      ? obj.url_list
      : []
  const uri = typeof obj.uri === 'string' ? obj.uri.trim() : ''
  if (urls.length > 0 && uri) {
    const base = String(urls[0] || '')
    const combined = base.endsWith('/') || uri.startsWith('/') ? `${base}${uri}` : `${base}/${uri}`
    if (!combined.includes('~') && !/\.(jpg|jpeg|png|webp)(\?|$)/i.test(combined)) {
      return `${combined}~c5_720x720.jpeg`
    }
    return combined
  }
  if (urls.length > 0 && urls[0]) {
    return resolveQishuiCover(urls[0])
  }
  if (typeof obj.url === 'string' && obj.url) {
    return resolveQishuiCover(obj.url)
  }
  return undefined
}

function getSetCookies(headers: Headers): string[] {
  const h = headers as Headers & { getSetCookie?: () => string[] }
  if (typeof h.getSetCookie === 'function') {
    const list = h.getSetCookie()
    if (Array.isArray(list) && list.length > 0) return list
  }
  const raw = headers.get('set-cookie')
  return raw ? [raw] : []
}

function cookieHeaderFromSetCookies(setCookies: string[]): string {
  const map = new Map<string, string>()
  for (const raw of setCookies) {
    const pair = String(raw).split(';')[0]?.trim()
    if (!pair) continue
    const eq = pair.indexOf('=')
    if (eq <= 0) continue
    const k = pair.slice(0, eq).trim()
    const v = pair.slice(eq + 1).trim()
    if (k && v) map.set(k, v)
  }
  return Array.from(map.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join('; ')
}

function extractSessionId(setCookies: string[]): string {
  for (const raw of setCookies) {
    const m = String(raw).match(/(?:^|[;,]\s*)(?:sessionid|sessionid_ss|sid_tt)=([^;,\s]+)/i)
    if (m?.[1]) return m[1]
  }
  return ''
}

function mergeCookieHeaders(...headers: string[]): string {
  const map = new Map<string, string>()
  for (const h of headers) {
    for (const part of String(h || '').split(';')) {
      const trimmed = part.trim()
      if (!trimmed) continue
      const eq = trimmed.indexOf('=')
      if (eq <= 0) continue
      const k = trimmed.slice(0, eq).trim()
      const v = trimmed.slice(eq + 1).trim()
      if (k && v) map.set(k, v)
    }
  }
  return Array.from(map.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join('; ')
}

/**
 * Parse Qishui verbatim word-by-word lyrics:
 *   [37620,4620]<0,390,0>她<390,330,0>用<720,510,0>一...
 */
function parseQishuiVerbatimLyrics(raw: string): LyricLine[] {
  const lineRe = /^\[(\d+),(\d+)\](.*)$/
  const wordRe = /<(\d+),(\d+)(?:,\d+)?>([^<]*)/g
  const lines: LyricLine[] = []

  for (const rawLine of raw.split(/\r?\n/)) {
    const trimmed = rawLine.trim()
    if (!trimmed) continue
    const m = lineRe.exec(trimmed)
    if (!m) continue
    const startMs = Number(m[1])
    const lineStartSec = startMs / 1000
    const body = m[3] || ''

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
        time: (startMs + Math.max(0, relStartMs)) / 1000,
        duration: Math.max(0.05, durMs / 1000),
        text
      })
    }

    const cleanText = (plain || body.replace(/<\d+,\d+(?:,\d+)?>/g, '')).trim()
    if (!cleanText) continue
    lines.push({
      time: lineStartSec,
      text: cleanText,
      words: words.length > 0 ? words : undefined
    })
  }

  lines.sort((a, b) => a.time - b.time)
  return lines
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function mapQishuiTrack(raw: any, fallbackAlbum?: Partial<Album>): Track {
  const t = raw?.entity?.track_wrapper?.track ?? raw?.entity?.track ?? raw?.track ?? raw
  const id = String(t?.id ?? t?.track_id ?? t?.song_id ?? Math.random().toString(36).slice(2))
  const artistsList: Array<{ id?: unknown; name?: string; user_info?: { id?: unknown; nickname?: string } }> =
    Array.isArray(t?.artists) ? t.artists : []
  const artistNames = artistsList
    .map((a) => String(a?.name || a?.user_info?.nickname || '').trim())
    .filter(Boolean)
  const singerMids = artistsList
    .filter((a) => (a?.name || a?.user_info?.nickname) && (a?.id || a?.user_info?.id))
    .map((a) => `${String(a.name || a.user_info?.nickname).trim()}:${String(a.id || a.user_info?.id).trim()}`)
    .join('|')

  const album = t?.album ?? {}
  const albumId = String(album.id ?? t?.album_id ?? fallbackAlbum?.id ?? `qs-al-${id}`)
  const albumTitle = String(album.name ?? t?.album_name ?? fallbackAlbum?.title ?? '未知专辑')
  const coverUrl =
    resolveQishuiCover(album.url_cover ?? album.cover_url ?? album.cover ?? t?.url_cover ?? t?.cover) ??
    fallbackAlbum?.coverUrl

  const rawDur = Number(t?.duration ?? t?.duration_ms ?? 0)
  const duration = rawDur > 10000 ? rawDur / 1000 : rawDur

  const releaseTs = Number(album.release_date ?? 0)
  const releaseYear =
    releaseTs > 100000000
      ? new Date(releaseTs > 1e12 ? releaseTs : releaseTs * 1000).getFullYear()
      : undefined

  return {
    id,
    source: 'qishui',
    title: String(t?.name ?? t?.title ?? '未知曲目'),
    artist: artistNames.join(' / ') || String(t?.artist_name ?? fallbackAlbum?.artist ?? '未知艺术家'),
    albumId,
    albumTitle,
    duration: Number.isFinite(duration) && duration > 0 ? duration : 0,
    coverUrl,
    liked: false,
    extra: {
      vid: String(t?.vid ?? ''),
      artistId: artistsList[0]?.id ? String(artistsList[0].id) : '',
      singerMids,
      year: releaseYear ? String(releaseYear) : ''
    }
  }
}

interface VodPlayInfoItem {
  Format?: string
  Bitrate?: number
  Size?: number
  MainPlayUrl?: string
  BackupPlayUrl?: string
  PlayAuth?: string
  SpadeA?: string
  spade_a?: string
  FileEncryptKey?: string
}

export class QishuiProvider implements OnlineMusicProvider {
  readonly source = 'qishui' as const
  private readonly ctx: ProviderContext
  private readonly deviceId = randomNumericId(16)
  private readonly installId = randomNumericId(16)
  private readonly qrCookieHeaders = new Map<string, string>()
  private readonly albumSeedTrackMap = new Map<string, string>()
  private readonly artistSeedTrackMap = new Map<string, string>()
  private likedTrackIds = new Set<string>()
  private likedPlaylistId: string | null = null

  constructor(ctx: ProviderContext) {
    this.ctx = ctx
  }

  private getCred() {
    return this.ctx.vault.get('qishui')
  }

  private getCookie(): string {
    return this.getCred()?.cookie?.trim() || ''
  }

  private pcHeaders(cookieOverride?: string): Record<string, string> {
    const cookie = cookieOverride ?? this.getCookie()
    return {
      'User-Agent': QISHUI_PC_UA,
      Accept: 'application/json, text/plain, */*',
      'Content-Type': 'application/json; charset=utf-8',
      ...(cookie ? { Cookie: cookie } : {})
    }
  }

  private appHeaders(cookieOverride?: string): Record<string, string> {
    const cookie = cookieOverride ?? this.getCookie()
    return {
      'User-Agent': QISHUI_APP_UA,
      Accept: 'application/json, text/plain, */*',
      'Content-Type': 'application/json; charset=utf-8',
      ...(cookie ? { Cookie: cookie } : {})
    }
  }

  private webHeaders(cookieOverride?: string): Record<string, string> {
    const cookie = cookieOverride ?? this.getCookie()
    return {
      'User-Agent': QISHUI_WEB_UA,
      Accept: 'application/json, text/plain, */*',
      ...(cookie ? { Cookie: cookie } : {})
    }
  }

  private rememberSeeds(tracks: Track[]): void {
    for (const t of tracks) {
      if (t.albumId && !t.albumId.startsWith('qs-al-') && !this.albumSeedTrackMap.has(t.albumId)) {
        this.albumSeedTrackMap.set(t.albumId, t.id)
      }
      const primaryArtist = t.artist.split(' / ')[0]?.trim().toLowerCase()
      if (primaryArtist && !this.artistSeedTrackMap.has(primaryArtist)) {
        this.artistSeedTrackMap.set(primaryArtist, t.id)
      }
    }
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private async fetchJson(url: string, init: RequestInit = {}, timeoutMs = 12000): Promise<any | null> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const res = await fetch(url, { ...init, signal: controller.signal })
      if (!res.ok) return null
      return await res.json()
    } catch {
      return null
    } finally {
      clearTimeout(timer)
    }
  }

  private async fetchProfile(cookie: string): Promise<AuthUserProfile | null> {
    const url = `${QISHUI_PC_HOST}/luna/pc/me?aid=${PASSPORT_FIXED.aid}`
    const data = await this.fetchJson(url, { headers: this.pcHeaders(cookie) })
    const info = data?.my_info ?? data?.user ?? data?.data?.my_info ?? data?.data?.user
    if (!info || (!info.id && !info.nickname && !info.name)) return null
    const avatarUrl = resolveQishuiCover(
      info.url_avatar ??
        info.medium_avatar_url ??
        info.thumb_avatar_url ??
        info.avatar_url ??
        info.avatar
    )
    return {
      userId: String(info.id ?? info.uid ?? 'qishui'),
      nickname: String(info.nickname || info.name || '汽水音乐用户'),
      avatarUrl
    }
  }

  async getAuthStatus(): Promise<AuthStatus> {
    const cred = this.getCred()
    if (!cred?.cookie) return { source: 'qishui', loggedIn: false }

    // Refresh missing or placeholder profile via /luna/pc/me
    if (!cred.profile?.avatarUrl || cred.profile.nickname === '汽水音乐用户') {
      const fresh = await this.fetchProfile(cred.cookie).catch(() => null)
      if (fresh) {
        this.ctx.vault.set({
          ...cred,
          profile: fresh,
          updatedAt: Date.now()
        })
        return {
          source: 'qishui',
          loggedIn: true,
          profile: fresh,
          loginMethod: cred.loginMethod,
          updatedAt: Date.now()
        }
      }
    }

    return {
      source: 'qishui',
      loggedIn: true,
      profile: cred.profile ?? { userId: 'qishui', nickname: '汽水音乐用户' },
      loginMethod: cred.loginMethod,
      updatedAt: cred.updatedAt
    }
  }

  async startQrLogin(): Promise<QrLoginSession> {
    const params = new URLSearchParams({
      passport_jssdk_version: PASSPORT_FIXED.passport_jssdk_version,
      passport_jssdk_type: PASSPORT_FIXED.passport_jssdk_type,
      is_from_ttaccountsdk: PASSPORT_FIXED.is_from_ttaccountsdk,
      aid: PASSPORT_FIXED.aid,
      next: PASSPORT_FIXED.next,
      need_logo: PASSPORT_FIXED.need_logo,
      need_short_url: PASSPORT_FIXED.need_short_url,
      is_new_login: PASSPORT_FIXED.is_new_login
    })
    const res = await fetch(`${QISHUI_PC_HOST}/passport/web/get_qrcode/?${params.toString()}`, {
      method: 'GET',
      headers: this.webHeaders('')
    })
    if (!res.ok) {
      throw new Error(`获取汽水音乐登录二维码失败 (HTTP ${res.status})`)
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const json = (await res.json()) as any
    const data = json?.data ?? json ?? {}
    const token = String(data.token ?? '').trim()
    const rawQr = String(data.qrcode ?? '').trim()
    if (!token || !rawQr) {
      throw new Error(data.description || '获取汽水音乐二维码失败，请稍后重试或使用官网登录')
    }

    // Must preserve Set-Cookie from get_qrcode for check_qrconnect
    const initCookies = cookieHeaderFromSetCookies(getSetCookies(res.headers))
    if (initCookies) {
      this.qrCookieHeaders.set(token, initCookies)
    }

    const qrDataUrl = rawQr.startsWith('data:image') ? rawQr : `data:image/png;base64,${rawQr}`
    const expireSec = Number(data.expire_time ?? 0)
    const expiresAt = expireSec > 1e9 ? expireSec * 1000 : Date.now() + 3 * 60_000
    const copywriting = String(data.copywriting ?? '')
    const hint = copywriting.includes('抖音')
      ? '请使用 抖音 App 扫一扫登录汽水音乐'
      : '请使用 汽水音乐 / 抖音 App 扫一扫登录'

    return {
      source: 'qishui',
      sessionId: token,
      qrDataUrl,
      expiresAt,
      message: hint
    }
  }

  async pollQrLogin(sessionId: string): Promise<QrPollResult> {
    const query = new URLSearchParams({
      passport_jssdk_version: PASSPORT_FIXED.passport_jssdk_version,
      passport_jssdk_type: PASSPORT_FIXED.passport_jssdk_type,
      is_from_ttaccountsdk: PASSPORT_FIXED.is_from_ttaccountsdk,
      aid: PASSPORT_FIXED.aid,
      iid: PASSPORT_FIXED.iid
    })
    const form = new URLSearchParams({
      need_logo: PASSPORT_FIXED.need_logo,
      need_short_url: PASSPORT_FIXED.need_short_url,
      is_frontier: PASSPORT_FIXED.is_frontier,
      token: sessionId,
      is_new_login: PASSPORT_FIXED.is_new_login,
      next: PASSPORT_FIXED.next
    })
    const initCookie = this.qrCookieHeaders.get(sessionId) ?? ''
    const res = await fetch(`${QISHUI_PC_HOST}/passport/web/check_qrconnect/?${query.toString()}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        ...this.webHeaders(initCookie)
      },
      body: form.toString()
    })

    if (!res.ok) {
      return { status: 'error', message: `汽水扫码状态检查失败 (HTTP ${res.status})` }
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const json = (await res.json()) as any
    const data = json?.data ?? json ?? {}
    const statusRaw = String(data.status ?? '').toLowerCase()

    if (statusRaw === '1' || statusRaw === 'new' || statusRaw === 'waiting') {
      return { status: 'waiting', message: '等待手机端扫码...' }
    }
    if (statusRaw === '2' || statusRaw === 'scanned') {
      return { status: 'scanned', message: '已扫码，请在手机端确认登录' }
    }
    if (statusRaw === '4' || statusRaw === '5' || statusRaw === 'expired' || statusRaw === 'refused') {
      this.qrCookieHeaders.delete(sessionId)
      return { status: 'expired', message: '二维码已过期，请点击刷新' }
    }
    if (statusRaw === '3' || statusRaw === 'confirmed') {
      const setCookies = getSetCookies(res.headers)
      const respCookieHeader = cookieHeaderFromSetCookies(setCookies)
      const sessionid = extractSessionId(setCookies)
      const mergedCookie = mergeCookieHeaders(
        initCookie,
        respCookieHeader,
        sessionid ? `sessionid=${sessionid}` : ''
      )
      this.qrCookieHeaders.delete(sessionId)

      if (!mergedCookie) {
        return { status: 'error', message: '未获取到登录会话，请重试或改用全屏官网登录' }
      }

      const profile: AuthUserProfile =
        (await this.fetchProfile(mergedCookie).catch(() => null)) ?? {
          userId: String(data.user_id ?? data.uid ?? 'qishui'),
          nickname: String(data.name ?? data.screen_name ?? '汽水音乐用户'),
          avatarUrl: resolveQishuiCover(data.avatar_url)
        }

      this.ctx.vault.set({
        source: 'qishui',
        cookie: mergedCookie,
        token: sessionid || undefined,
        profile,
        loginMethod: 'qr',
        updatedAt: Date.now()
      })
      this.ctx.emitLibraryChanged('qishui')
      return { status: 'confirmed', message: '汽水音乐登录成功', profile }
    }

    return { status: 'waiting', message: '等待手机端扫码...' }
  }

  async openWebLoginFallback(): Promise<AuthStatus> {
    const captured = await openWebLoginWindow({
      source: 'qishui',
      title: '登录 汽水音乐',
      // Use real listener web site instead of B2B partner portal music.douyin.com
      url: 'https://www.qishui.com/',
      cookieDomains: ['qishui.com', '.qishui.com', 'douyin.com', '.douyin.com'],
      isAuthenticated: (map) =>
        Boolean(map.get('sessionid') || map.get('sessionid_ss') || map.get('sid_tt')),
      parent: this.ctx.getMainWindow()
    })

    const sessionid =
      captured.cookieMap.get('sessionid') ||
      captured.cookieMap.get('sessionid_ss') ||
      captured.cookieMap.get('sid_tt') ||
      ''
    const cookieHeader = mergeCookieHeaders(
      captured.cookieHeader,
      sessionid ? `sessionid=${sessionid}` : ''
    )

    const profile: AuthUserProfile =
      (await this.fetchProfile(cookieHeader).catch(() => null)) ?? {
        userId: captured.cookieMap.get('uid_tt') || 'qishui',
        nickname: '汽水音乐用户'
      }

    this.ctx.vault.set({
      source: 'qishui',
      cookie: cookieHeader,
      token: sessionid || undefined,
      profile,
      loginMethod: 'web-fallback',
      updatedAt: Date.now()
    })
    this.ctx.emitLibraryChanged('qishui')
    return this.getAuthStatus()
  }

  async logout(): Promise<void> {
    this.qrCookieHeaders.clear()
    this.likedTrackIds.clear()
    this.likedPlaylistId = null
    this.ctx.vault.delete('qishui')
    this.ctx.emitLibraryChanged('qishui')
  }

  async getPlaylists(): Promise<Playlist[]> {
    const cookie = this.getCookie()
    if (!cookie) return []

    const mePlaylistUrl = `${QISHUI_PC_HOST}/luna/pc/me/playlist?aid=${PASSPORT_FIXED.aid}&iid=${PASSPORT_FIXED.iid}&version_code=${PASSPORT_FIXED.version_code}`
    const meMixedUrl = `${QISHUI_PC_HOST}/luna/pc/me/collection/mixed?aid=${PASSPORT_FIXED.aid}`

    const [plData, mixedData] = await Promise.all([
      this.fetchJson(mePlaylistUrl, { headers: this.pcHeaders(cookie) }),
      this.fetchJson(meMixedUrl, { headers: this.pcHeaders(cookie) })
    ])

    const out: Playlist[] = []
    const seen = new Set<string>()
    const cred = this.getCred()

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const pushPlaylist = (p: any, isOwned: boolean) => {
      if (!p?.id) return
      const id = String(p.id)
      if (seen.has(id)) return
      seen.add(id)
      const title = String(p.title ?? p.name ?? '未命名歌单')
      const pType = Number(p.type ?? p.playlist_type ?? 0)
      const isLiked =
        pType === 1 || title.includes('我喜欢') || title.includes('红心') || title.toLowerCase() === 'liked'
      if (isLiked && !this.likedPlaylistId) {
        this.likedPlaylistId = id
      }
      out.push({
        id,
        source: 'qishui',
        title,
        creator: String(p.owner?.nickname ?? (isOwned ? cred?.profile?.nickname || '我' : '汽水音乐')),
        coverUrl: isLiked
          ? LIKED_PLAYLIST_COVER_URL
          : resolveQishuiCover(p.url_cover ?? p.cover_url ?? p.cover),
        trackCount: Number(p.count_tracks ?? p.track_count ?? p.song_count ?? 0),
        isLikedPlaylist: isLiked,
        canEdit: isOwned
      })
    }

    const ownList = Array.isArray(plData?.playlists)
      ? plData.playlists
      : Array.isArray(plData?.data?.playlists)
        ? plData.data.playlists
        : []
    for (const p of ownList) pushPlaylist(p, true)

    const mixedList = Array.isArray(mixedData?.mixed_collections) ? mixedData.mixed_collections : []
    for (const item of mixedList) {
      if (item?.playlist?.id) {
        pushPlaylist(item.playlist, false)
      }
    }

    // Put liked playlist first
    out.sort((a, b) => Number(Boolean(b.isLikedPlaylist)) - Number(Boolean(a.isLikedPlaylist)))
    return out
  }

  async getPlaylistTracks(playlistId: string): Promise<Track[]> {
    const cookie = this.getCookie()
    const isLikedList = Boolean(this.likedPlaylistId && playlistId === this.likedPlaylistId)
    const localCounts = this.ctx.db.getPlayCountMap('qishui')
    const tracks: Track[] = []
    const seen = new Set<string>()
    const seenCursors = new Set<string>()

    let cursor = ''
    for (let page = 0; page < 10; page += 1) {
      const payload: Record<string, unknown> = {
        playlist_id: playlistId,
        count: 50,
        ...(cursor ? { cursor } : {})
      }

      let data = await this.fetchJson(`${QISHUI_LUNA_HOST}/luna/playlist/detail`, {
        method: 'POST',
        headers: this.appHeaders(cookie),
        body: JSON.stringify(payload)
      })

      // Fallback to PC endpoint if beta-luna returns empty on first page
      if (page === 0 && (!data || !Array.isArray(data.media_resources) || data.media_resources.length === 0)) {
        const pcData = await this.fetchJson(
          `${QISHUI_PC_HOST}/luna/pc/playlist/detail?aid=${PASSPORT_FIXED.aid}&playlist_id=${encodeURIComponent(playlistId)}&count=100`,
          { headers: this.pcHeaders(cookie) }
        )
        if (pcData) data = pcData
      }

      const items =
        data?.media_resources ??
        data?.tracks ??
        data?.playlist?.tracks ??
        data?.data?.media_resources ??
        []
      if (!Array.isArray(items) || items.length === 0) break

      for (const item of items) {
        const rawTrack = item?.entity?.track_wrapper?.track ?? item?.entity?.track ?? item?.track ?? item
        if (!rawTrack?.id && !rawTrack?.track_id) continue
        const t = mapQishuiTrack(rawTrack)
        if (seen.has(t.id)) continue
        seen.add(t.id)
        t.playCount = localCounts.get(t.id) ?? 0
        t.liked = isLikedList || this.likedTrackIds.has(t.id)
        if (isLikedList) this.likedTrackIds.add(t.id)
        tracks.push(t)
      }

      const nextCursor = String(data?.next_cursor ?? '').trim()
      if (!nextCursor || seenCursors.has(nextCursor)) break
      seenCursors.add(nextCursor)
      cursor = nextCursor
    }

    this.rememberSeeds(tracks)
    return tracks
  }

  async getAlbumShelf(): Promise<AlbumShelfResult> {
    const cookie = this.getCookie()
    if (!cookie) {
      return {
        source: 'qishui',
        visibleAlbums: [],
        hiddenAlbums: [],
        totalCount: 0,
        maxDefaultCount: 30
      }
    }

    const [playlists, mixedData] = await Promise.all([
      this.getPlaylists(),
      this.fetchJson(`${QISHUI_PC_HOST}/luna/pc/me/collection/mixed?aid=${PASSPORT_FIXED.aid}`, {
        headers: this.pcHeaders(cookie)
      })
    ])

    const allTracks: Track[] = []
    const collectedAlbums: Album[] = []
    const seenTrack = new Set<string>()
    const seenAlbum = new Set<string>()
    const localCounts = this.ctx.db.getPlayCountMap('qishui')

    // Pull liked playlist + top user playlists in parallel
    const targetPlaylists = playlists.slice(0, 6)
    const playlistTrackBatches = await Promise.all(
      targetPlaylists.map((pl) => this.getPlaylistTracks(pl.id).catch(() => []))
    )

    this.likedTrackIds.clear()
    playlistTrackBatches.forEach((batch, idx) => {
      const isLiked = Boolean(targetPlaylists[idx]?.isLikedPlaylist)
      for (const t of batch) {
        if (isLiked) {
          t.liked = true
          this.likedTrackIds.add(t.id)
        }
        if (seenTrack.has(t.id)) continue
        seenTrack.add(t.id)
        t.playCount = localCounts.get(t.id) ?? 0
        allTracks.push(t)
      }
    })

    // Also inspect mixed collections for directly collected tracks or albums
    const mixedList = Array.isArray(mixedData?.mixed_collections) ? mixedData.mixed_collections : []
    for (const item of mixedList) {
      const rawTrack = item?.track ?? item?.media?.track
      if (rawTrack?.id) {
        const t = mapQishuiTrack(rawTrack)
        if (!seenTrack.has(t.id)) {
          seenTrack.add(t.id)
          t.liked = true
          t.playCount = localCounts.get(t.id) ?? 0
          this.likedTrackIds.add(t.id)
          allTracks.push(t)
        }
      }
      const rawAlbum = item?.album ?? item?.media?.album
      if (rawAlbum?.id) {
        const aid = String(rawAlbum.id)
        if (!seenAlbum.has(aid)) {
          seenAlbum.add(aid)
          const releaseTs = Number(rawAlbum.release_date ?? 0)
          collectedAlbums.push({
            id: aid,
            source: 'qishui',
            title: String(rawAlbum.name ?? '未知专辑'),
            artist: Array.isArray(rawAlbum.artists)
              ? rawAlbum.artists.map((a: { name?: string }) => a?.name).filter(Boolean).join(' / ') || '未知艺术家'
              : '未知艺术家',
            coverUrl: resolveQishuiCover(rawAlbum.url_cover ?? rawAlbum.cover_url),
            year: releaseTs > 100000000 ? new Date(releaseTs > 1e12 ? releaseTs : releaseTs * 1000).getFullYear() : undefined,
            trackCount: Number(rawAlbum.count_tracks ?? 0),
            totalPlayCount: 0,
            collectedTrackCount: Number(rawAlbum.count_tracks ?? 0),
            isExplicitlyCollected: true
          })
        }
      }
    }

    this.rememberSeeds(allTracks)
    return buildRankedAlbumShelf({
      source: 'qishui',
      collectedAlbums,
      likedTracks: allTracks,
      playCountMap: localCounts
    })
  }

  async getAlbumDetail(albumId: string, hintAlbum?: Album): Promise<Album | null> {
    const seedTrackId = hintAlbum?.tracks?.[0]?.id ?? this.albumSeedTrackMap.get(albumId)
    if (seedTrackId) {
      const h5 = await this.fetchJson(
        `${QISHUI_LUNA_HOST}/luna/h5/seo_track?track_id=${encodeURIComponent(seedTrackId)}&device_platform=web`,
        { headers: this.webHeaders() }
      )
      const rawAlbumTracks = Array.isArray(h5?.album_tracks) ? h5.album_tracks : []
      if (rawAlbumTracks.length > 0) {
        const seedTrack = h5?.seo_track?.track
        const rawAlbum = seedTrack?.album ?? rawAlbumTracks[0]?.track?.album ?? {}
        const coverUrl = resolveQishuiCover(rawAlbum.url_cover ?? rawAlbum.cover_url) ?? hintAlbum?.coverUrl
        const releaseTs = Number(rawAlbum.release_date ?? 0)
        const year =
          releaseTs > 100000000
            ? new Date(releaseTs > 1e12 ? releaseTs : releaseTs * 1000).getFullYear()
            : hintAlbum?.year
        const base: Partial<Album> = {
          id: String(rawAlbum.id ?? albumId),
          title: String(rawAlbum.name ?? hintAlbum?.title ?? '未知专辑'),
          artist: hintAlbum?.artist || '未知艺术家',
          coverUrl,
          year
        }
        const localCounts = this.ctx.db.getPlayCountMap('qishui')
        const tracks: Track[] = []
        const seen = new Set<string>()
        for (const item of rawAlbumTracks) {
          const t = mapQishuiTrack(item, base)
          if (seen.has(t.id)) continue
          seen.add(t.id)
          t.playCount = localCounts.get(t.id) ?? 0
          t.liked = this.likedTrackIds.has(t.id)
          tracks.push(t)
        }
        if (tracks.length > 0) {
          this.rememberSeeds(tracks)
          return {
            id: base.id!,
            source: 'qishui',
            title: base.title!,
            artist: tracks[0]?.artist || base.artist!,
            coverUrl: base.coverUrl,
            year: base.year,
            trackCount: tracks.length,
            totalPlayCount: tracks.reduce((s, t) => s + (t.playCount ?? 0), 0),
            collectedTrackCount: hintAlbum?.collectedTrackCount ?? tracks.length,
            isExplicitlyCollected: hintAlbum?.isExplicitlyCollected,
            tracks
          }
        }
      }
    }

    if (hintAlbum?.tracks && hintAlbum.tracks.length > 0) return hintAlbum
    if (hintAlbum) {
      const searchRes = await this.search(`${hintAlbum.title} ${hintAlbum.artist}`).catch(() => null)
      const matched =
        searchRes?.tracks.filter(
          (t) =>
            t.albumId === albumId ||
            t.albumTitle.toLowerCase() === hintAlbum.title.toLowerCase()
        ) ?? []
      return {
        ...hintAlbum,
        tracks: matched,
        trackCount: matched.length || hintAlbum.trackCount
      }
    }
    return null
  }

  private buildPcSearchParams(keyword: string, cursor = 0): URLSearchParams {
    return new URLSearchParams({
      aid: PASSPORT_FIXED.aid,
      app_name: 'luna_pc',
      region: 'cn',
      geo_region: 'cn',
      os_region: 'cn',
      sim_region: '',
      device_id: this.deviceId,
      cdid: '',
      iid: this.installId,
      version_name: '3.0.0',
      version_code: '30000000',
      channel: 'official',
      build_mode: 'master',
      network_carrier: '',
      ac: 'wifi',
      tz_name: 'Asia/Shanghai',
      resolution: '',
      device_platform: 'windows',
      device_type: 'Windows',
      os_version: 'Windows 11',
      fp: this.deviceId,
      q: keyword,
      cursor: String(cursor),
      search_id: '',
      search_method: 'input',
      debug_params: '',
      from_search_id: '',
      search_scene: ''
    })
  }

  async search(keyword: string): Promise<SearchResult> {
    const q = keyword.trim()
    if (!q) return { source: 'qishui', keyword: q, tracks: [], albums: [], artists: [] }

    const params = this.buildPcSearchParams(q, 0).toString()
    const [trackData, mixedData] = await Promise.all([
      this.fetchJson(`${QISHUI_PC_HOST}/luna/pc/search/track?${params}`, { headers: this.pcHeaders() }),
      this.fetchJson(`${QISHUI_PC_HOST}/luna/pc/search/mixed?${params}`, { headers: this.pcHeaders() })
    ])

    const rawItems: unknown[] = []
    for (const body of [trackData, mixedData]) {
      const groups = Array.isArray(body?.result_groups) ? body.result_groups : []
      for (const g of groups) {
        if (Array.isArray(g?.data)) rawItems.push(...g.data)
      }
    }

    const tracks: Track[] = []
    const seen = new Set<string>()
    for (const item of rawItems) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const obj = item as any
      const rawTrack = obj?.entity?.track_wrapper?.track ?? obj?.entity?.track ?? obj?.track
      if (!rawTrack?.id) continue
      const t = mapQishuiTrack(rawTrack)
      if (seen.has(t.id)) continue
      seen.add(t.id)
      t.liked = this.likedTrackIds.has(t.id)
      tracks.push(t)
    }

    this.rememberSeeds(tracks)

    const albumMap = new Map<string, Album>()
    const artistMap = new Map<string, ArtistSummary>()
    for (const t of tracks) {
      if (t.albumId && !t.albumId.startsWith('qs-al-') && !albumMap.has(t.albumId)) {
        albumMap.set(t.albumId, {
          id: t.albumId,
          source: 'qishui',
          title: t.albumTitle,
          artist: t.artist,
          coverUrl: t.coverUrl,
          year: t.extra?.year ? Number(t.extra.year) || undefined : undefined,
          trackCount: 1,
          totalPlayCount: 0,
          collectedTrackCount: 0
        })
      }
      const primaryArtist = t.artist.split(' / ')[0]?.trim()
      if (primaryArtist && !artistMap.has(primaryArtist.toLowerCase())) {
        artistMap.set(primaryArtist.toLowerCase(), {
          id: t.extra?.artistId || `qs-ar-${primaryArtist}`,
          source: 'qishui',
          name: primaryArtist,
          avatarUrl: t.coverUrl,
          albumCount: 0
        })
      }
    }

    return {
      source: 'qishui',
      keyword: q,
      tracks,
      albums: Array.from(albumMap.values()).slice(0, 12),
      artists: Array.from(artistMap.values()).slice(0, 8)
    }
  }

  private pickPlayInfoCandidate(list: VodPlayInfoItem[], requestedQuality: AudioQuality): VodPlayInfoItem | null {
    const valid = list.filter((x) => Boolean(x?.MainPlayUrl || x?.BackupPlayUrl))
    if (valid.length === 0) return null

    const flacList = valid.filter((x) => String(x.Format || '').toLowerCase() === 'flac')
    const lossySorted = valid
      .filter((x) => String(x.Format || '').toLowerCase() !== 'flac')
      .sort((a, b) => Number(b.Bitrate ?? 0) - Number(a.Bitrate ?? 0))

    if ((requestedQuality === 'hires' || requestedQuality === 'lossless') && flacList.length > 0) {
      flacList.sort((a, b) => Number(b.Bitrate ?? 0) - Number(a.Bitrate ?? 0))
      return flacList[0]
    }
    if (requestedQuality === 'standard' && lossySorted.length > 0) {
      const mid = lossySorted.find((x) => Number(x.Bitrate ?? 0) >= 96_000 && Number(x.Bitrate ?? 0) <= 160_000)
      return mid ?? lossySorted[lossySorted.length - 1]
    }
    return lossySorted[0] ?? flacList[0] ?? valid[0]
  }

  private async resolveFromPlayerObject(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    trackPlayer: any,
    track: Track,
    requestedQuality: AudioQuality
  ): Promise<StreamResolution | null> {
    if (!trackPlayer) return null

    // 1. Prefer url_player_info -> Volcengine VOD PlayInfoList (supports lossless FLAC + 256k/128k M4A!)
    const urlPlayerInfo = typeof trackPlayer.url_player_info === 'string' ? trackPlayer.url_player_info : ''
    if (urlPlayerInfo) {
      const vodJson = await this.fetchJson(urlPlayerInfo, { headers: this.webHeaders('') })
      const playInfoList: VodPlayInfoItem[] = Array.isArray(vodJson?.Result?.Data?.PlayInfoList)
        ? vodJson.Result.Data.PlayInfoList
        : []
      const picked = this.pickPlayInfoCandidate(playInfoList, requestedQuality)
      if (picked) {
        const audioUrl = picked.MainPlayUrl || picked.BackupPlayUrl || ''
        const spadeA = picked.SpadeA || picked.spade_a || picked.PlayAuth || ''
        const fmt = String(picked.Format || 'm4a').toLowerCase()
        const bitrate = Number(picked.Bitrate ?? 0)
        const size = Number(picked.Size ?? 0)
        const estimatedSec = bitrate > 0 && size > 0 ? (size * 8) / bitrate : 0
        const isPreview = Boolean(track.duration > 60 && estimatedSec > 5 && estimatedSec < 45)

        if (audioUrl && spadeA) {
          const hexKey = decryptSpadeA(spadeA)
          if (hexKey) {
            try {
              const encRes = await fetch(audioUrl, { headers: { 'User-Agent': QISHUI_WEB_UA } })
              if (encRes.ok) {
                const encBuf = new Uint8Array(await encRes.arrayBuffer())
                const dec = decryptQishuiAudioBuffer(encBuf, hexKey)
                const proxyUrl = streamProxy.registerBuffer(dec.buffer, dec.mimeType)
                return {
                  url: proxyUrl,
                  actualQuality: dec.format === 'flac' ? 'lossless' : bitrate >= 200_000 ? 'high' : 'standard',
                  requestedQuality,
                  format: dec.format,
                  isPreviewOnly: isPreview,
                  notice: isPreview ? '当前汽水账号仅可试听此歌曲片段' : undefined
                }
              }
            } catch {
              // Fall through to unencrypted candidates
            }
          }
        }

        if (audioUrl && !spadeA) {
          const mime = fmt === 'flac' ? 'audio/flac' : fmt === 'mp3' ? 'audio/mpeg' : 'audio/mp4'
          const proxyUrl = streamProxy.register(audioUrl, { 'User-Agent': QISHUI_WEB_UA }, mime)
          return {
            url: proxyUrl,
            actualQuality: fmt === 'flac' ? 'lossless' : bitrate >= 200_000 ? 'high' : 'standard',
            requestedQuality,
            format: fmt,
            isPreviewOnly: isPreview,
            notice: isPreview ? '当前汽水账号仅可试听此歌曲片段' : undefined
          }
        }
      }
    }

    // 2. Fallback to embedded video_model JSON (`video_list`)
    let videoModel = trackPlayer.video_model
    if (typeof videoModel === 'string') {
      try {
        videoModel = JSON.parse(videoModel)
      } catch {
        videoModel = null
      }
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const videoList: any[] = Array.isArray(videoModel?.video_list) ? videoModel.video_list : []
    if (videoList.length > 0) {
      const sorted = [...videoList].sort(
        (a, b) => Number(b?.video_meta?.bitrate ?? 0) - Number(a?.video_meta?.bitrate ?? 0)
      )
      const chosen =
        requestedQuality === 'standard' ? sorted[sorted.length - 1] : sorted[0]
      const rawUrl = String(chosen?.main_url || chosen?.backup_url || '')
      if (rawUrl) {
        const vtype = String(chosen?.video_meta?.vtype || 'm4a').toLowerCase()
        const mime = vtype === 'flac' ? 'audio/flac' : vtype === 'mp3' ? 'audio/mpeg' : 'audio/mp4'
        const proxyUrl = streamProxy.register(rawUrl, { 'User-Agent': QISHUI_WEB_UA }, mime)
        return {
          url: proxyUrl,
          actualQuality: vtype === 'flac' ? 'lossless' : requestedQuality === 'standard' ? 'standard' : 'high',
          requestedQuality,
          format: vtype
        }
      }
    }

    return null
  }

  async resolveStreamUrl(track: Track, requestedQuality: AudioQuality): Promise<StreamResolution> {
    const cookie = this.getCookie()

    // 1. When logged in, try PC track_v2 first (unlocks full-length VIP streams!)
    if (cookie) {
      const pcTrack = await this.fetchJson(
        `${QISHUI_PC_HOST}/luna/pc/track_v2?track_id=${encodeURIComponent(track.id)}&media_type=track&aid=${PASSPORT_FIXED.aid}`,
        { headers: this.pcHeaders(cookie) }
      )
      const resolvedPc = await this.resolveFromPlayerObject(
        pcTrack?.track_player ?? pcTrack?.player_info,
        track,
        requestedQuality
      )
      if (resolvedPc?.url) return resolvedPc
    }

    // 2. Query h5_seo_track (works both logged-in and anonymous, provides full FLAC/M4A VOD PlayInfoList)
    const h5 = await this.fetchJson(
      `${QISHUI_LUNA_HOST}/luna/h5/seo_track?track_id=${encodeURIComponent(track.id)}&device_platform=web`,
      { headers: this.webHeaders(cookie) }
    )
    const resolvedH5 = await this.resolveFromPlayerObject(h5?.track_player, track, requestedQuality)
    if (resolvedH5?.url) return resolvedH5

    return {
      url: '',
      actualQuality: requestedQuality,
      requestedQuality,
      notice: cookie ? '汽水音乐暂未返回此曲目的可播放音频流' : '请先扫码登录汽水音乐以获取完整播放权限'
    }
  }

  async getLyrics(track: Track): Promise<LyricResult> {
    try {
      const h5 = await this.fetchJson(
        `${QISHUI_LUNA_HOST}/luna/h5/seo_track?track_id=${encodeURIComponent(track.id)}&device_platform=web`,
        { headers: this.webHeaders() }
      )
      const content = String(h5?.lyric?.content ?? '').trim()
      if (content) {
        const verbatim = parseQishuiVerbatimLyrics(content)
        if (verbatim.length > 0) {
          return { lines: verbatim, raw: content, source: 'online' }
        }
        const parsed = parseLrc(content)
        if (parsed.length > 0) {
          return { lines: parsed, raw: content, source: 'online' }
        }
      }
    } catch {
      // fall through
    }
    return fetchLrclibLyrics(track)
  }

  async getArtistDetail(artistName: string, _hintId?: string): Promise<ArtistDetail | null> {
    const cleanName = artistName.trim()
    if (!cleanName) return null

    const localCounts = this.ctx.db.getPlayCountMap('qishui')
    const tracks: Track[] = []
    const seen = new Set<string>()

    // 1. If we have a seed track for this artist, fetch h5_seo_track's artist_tracks directly
    const seedTrackId = this.artistSeedTrackMap.get(cleanName.toLowerCase())
    if (seedTrackId) {
      const h5 = await this.fetchJson(
        `${QISHUI_LUNA_HOST}/luna/h5/seo_track?track_id=${encodeURIComponent(seedTrackId)}&device_platform=web`,
        { headers: this.webHeaders() }
      )
      const artistTracks = Array.isArray(h5?.artist_tracks) ? h5.artist_tracks : []
      for (const item of artistTracks) {
        const t = mapQishuiTrack(item)
        if (seen.has(t.id)) continue
        seen.add(t.id)
        t.playCount = localCounts.get(t.id) ?? 0
        t.liked = this.likedTrackIds.has(t.id)
        tracks.push(t)
      }
    }

    // 2. Supplement with PC search results
    const searchRes = await this.search(cleanName).catch(() => null)
    for (const t of searchRes?.tracks ?? []) {
      if (seen.has(t.id)) continue
      seen.add(t.id)
      tracks.push(t)
    }

    if (tracks.length === 0) return null

    const albumMap = new Map<string, Album>()
    for (const t of tracks) {
      if (t.albumId && !t.albumId.startsWith('qs-al-') && !albumMap.has(t.albumId)) {
        albumMap.set(t.albumId, {
          id: t.albumId,
          source: 'qishui',
          title: t.albumTitle,
          artist: t.artist,
          coverUrl: t.coverUrl,
          year: t.extra?.year ? Number(t.extra.year) || undefined : undefined,
          trackCount: 1,
          totalPlayCount: 0,
          collectedTrackCount: 0
        })
      }
    }

    return {
      id: tracks[0]?.extra?.artistId || `qs-ar-${cleanName}`,
      source: 'qishui',
      name: cleanName,
      avatarUrl: tracks[0]?.coverUrl,
      bio: '',
      albums: Array.from(albumMap.values()),
      hotTracks: tracks.slice(0, 20)
    }
  }

  async getExploreFeed(refreshSeed = 0): Promise<ExploreFeed> {
    const cookie = this.getCookie()
    const [userPlaylists, discoverMix] = await Promise.all([
      cookie ? this.getPlaylists().catch(() => []) : Promise.resolve([]),
      this.fetchJson(`${QISHUI_LUNA_HOST}/luna/discover/mix`, {
        method: 'POST',
        headers: this.appHeaders(cookie),
        body: JSON.stringify({ count: 10 })
      })
    ])

    const blocks = Array.isArray(discoverMix?.inner_block) ? discoverMix.inner_block : []
    const discoverPlaylists: Playlist[] = []
    for (const b of blocks) {
      const resources = Array.isArray(b?.resources) ? b.resources : []
      for (const r of resources) {
        const p = r?.entity?.playlist ?? r?.playlist
        if (!p?.id) continue
        discoverPlaylists.push({
          id: String(p.id),
          source: 'qishui',
          title: String(p.title ?? p.name ?? '汽水推荐歌单'),
          creator: String(p.owner?.nickname ?? '汽水音乐'),
          coverUrl: resolveQishuiCover(p.url_cover ?? p.cover_url ?? p.cover),
          trackCount: Number(p.count_tracks ?? 0)
        })
      }
    }

    const userSeedTracks = userPlaylists[0]
      ? await this.getPlaylistTracks(userPlaylists[0].id).catch(() => [])
      : []

    const dateLabel = getTodayDateLabel()
    const seed = `qishui-${dateLabel}-${refreshSeed}`

    // Pull tracks from 2 discover playlists for rich guess-you-like & daily recs
    const pickedDiscover = seededShuffle(discoverPlaylists, `${seed}-pl`).slice(0, 2)
    const discoverTrackBatches = await Promise.all(
      pickedDiscover.map((pl) => this.getPlaylistTracks(pl.id).catch(() => []))
    )
    const discoverTracks = discoverTrackBatches.flat()

    const combinedPool = dedupeTracks([...discoverTracks, ...userSeedTracks])
    const localCounts = this.ctx.db.getPlayCountMap('qishui')
    const knownKeys = new Set(userSeedTracks.map(trackDedupKey))
    const freshTracks = combinedPool.filter((t) => !knownKeys.has(trackDedupKey(t)))
    const dailyPool = freshTracks.length >= 8 ? freshTracks : combinedPool
    const daily30 = seededShuffle(dailyPool, `${seed}-daily`).slice(0, 30)
    const used = new Set(daily30.map(trackDedupKey))

    return {
      source: 'qishui',
      dateLabel,
      tasteProfile: analyzeTasteProfile(
        userSeedTracks.length > 0 ? userSeedTracks : combinedPool,
        localCounts
      ),
      daily30,
      guessYouLike: seededShuffle(combinedPool, `${seed}-guess`).slice(0, 12),
      top30Days: combinedPool.slice(0, 20),
      similarTracks: seededShuffle(
        combinedPool.filter((t) => !used.has(trackDedupKey(t))),
        `${seed}-sim`
      ).slice(0, 15),
      similarPlaylists: [...discoverPlaylists, ...userPlaylists].slice(0, 12),
      generatedAt: Date.now()
    }
  }
}
