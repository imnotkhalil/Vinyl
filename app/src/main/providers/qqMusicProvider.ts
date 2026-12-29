import { createHash, randomUUID } from 'crypto'
import { BrowserWindow, session } from 'electron'
import { decryptQrc } from 'qrc-decoder'
import { LIKED_PLAYLIST_COVER_URL } from '../../shared/likedCover'
import { parseLrc, parseQrc } from '../../shared/lrcParser'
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
import { QQMusicMqttQrSession } from './qqMqttQr'

export const BIG_UIN_SENTINEL = '__QQ_EXACT_UIN__'

export function stringifyWithExactUin(payload: Record<string, unknown>, exactUin: string): string {
  const json = JSON.stringify(payload)
  const quotedSentinel = JSON.stringify(BIG_UIN_SENTINEL)
  if (/^\d{1,22}$/.test(exactUin)) {
    return json.replaceAll(quotedSentinel, exactUin)
  }
  return json.replaceAll(quotedSentinel, '0')
}

export function buildQQAuthCookieFromResponse(
  rawText: string,
  setCookies: string[],
  mode: 'qq' | 'wechat' | 'qqmusic',
  seedCookies?: Record<string, string>
): { cookieMap: Map<string, string>; cookieHeader: string } {
  const cookieMap = new Map<string, string>()
  if (seedCookies) {
    for (const [k, v] of Object.entries(seedCookies)) {
      if (k && v) cookieMap.set(k, v)
    }
  }
  for (const c of setCookies) {
    const pair = c.split(';')[0]
    const idx = pair.indexOf('=')
    if (idx > 0) {
      const k = pair.slice(0, idx).trim()
      const v = pair.slice(idx + 1).trim()
      if (k && v) cookieMap.set(k, v)
    }
  }

  // Extract 64-bit numeric IDs from raw text BEFORE JSON.parse to prevent IEEE-754 rounding of 19-digit WeChat musicids!
  const rawStrMusicId =
    /"str_musicid"\s*:\s*"(\d{5,22})"/.exec(rawText)?.[1] ??
    /"musicid"\s*:\s*"?(\d{5,22})"?/.exec(rawText)?.[1] ??
    /"qqmusic_uin"\s*:\s*"?(\d{5,22})"?/.exec(rawText)?.[1] ??
    ''
  const rawEuin =
    /"euin"\s*:\s*"([^"]+)"/.exec(rawText)?.[1] ??
    /"encryptUin"\s*:\s*"([^"]+)"/.exec(rawText)?.[1] ??
    ''

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let data: any = null
  try {
    const parsed = JSON.parse(rawText)
    data = parsed?.req?.data ?? parsed?.req1?.data ?? parsed?.data ?? parsed
  } catch {
    data = null
  }

  const musickey = String(
    data?.musickey ||
      cookieMap.get('qqmusic_key') ||
      cookieMap.get('qm_keyst') ||
      ''
  ).trim()

  if (musickey) {
    cookieMap.set('qqmusic_key', musickey)
    cookieMap.set('qm_keyst', musickey)
  }

  const exactId =
    rawStrMusicId ||
    (cookieMap.get('wxuin') ?? '').replace(/^o0*/, '') ||
    (cookieMap.get('qqmusic_uin') ?? '').replace(/^o0*/, '') ||
    (cookieMap.get('musicid') ?? '').replace(/^o0*/, '') ||
    (cookieMap.get('uin') ?? '').replace(/^o0*/, '')

  const rawLoginType = Number(data?.loginType ?? data?.login_type ?? 0)
  const isWechat =
    rawLoginType === 1 ||
    mode === 'wechat' ||
    musickey.startsWith('W_X_') ||
    Boolean(cookieMap.get('wxuin') || cookieMap.get('wxopenid')) ||
    exactId.length >= 16

  if (exactId) {
    cookieMap.set('musicid', exactId)
    cookieMap.set('uin', exactId)
    if (isWechat) {
      cookieMap.set('wxuin', exactId)
    }
  }
  if (rawEuin) {
    cookieMap.set('euin', rawEuin)
  }
  if (data?.openid) {
    const openid = String(data.openid).trim()
    if (openid) {
      cookieMap.set('openid', openid)
      cookieMap.set(isWechat ? 'wxopenid' : 'psrf_qqopenid', openid)
    }
  }
  if (data?.unionid) {
    const unionid = String(data.unionid).trim()
    if (unionid) {
      cookieMap.set('unionid', unionid)
      cookieMap.set(isWechat ? 'wxunionid' : 'psrf_qqunionid', unionid)
    }
  }
  // Keep refresh_key, refresh_token, access_token, and expired_at strictly separate!
  if (data?.refresh_key) {
    const rk = String(data.refresh_key).trim()
    if (rk) {
      cookieMap.set('refresh_key', rk)
    }
  }
  if (data?.refresh_token) {
    const rt = String(data.refresh_token).trim()
    if (rt) {
      cookieMap.set('refresh_token', rt)
      cookieMap.set(isWechat ? 'wxrefresh_token' : 'psrf_qqrefresh_token', rt)
    }
  } else if (data?.refresh_key && !cookieMap.get(isWechat ? 'wxrefresh_token' : 'psrf_qqrefresh_token')) {
    cookieMap.set(isWechat ? 'wxrefresh_token' : 'psrf_qqrefresh_token', String(data.refresh_key).trim())
  }
  if (data?.access_token) {
    const at = String(data.access_token).trim()
    if (at) {
      cookieMap.set('access_token', at)
      cookieMap.set('psrf_qqaccess_token', at)
    }
  }
  const rawExpiredAt = Number(data?.expired_at ?? data?.expired_in ?? 0)
  if (Number.isFinite(rawExpiredAt) && rawExpiredAt > 0) {
    cookieMap.set('psrf_access_token_expiresAt', String(Math.floor(rawExpiredAt)))
  }
  const rawCreateTime = Number(data?.musickeyCreateTime ?? 0)
  cookieMap.set(
    'psrf_musickey_createtime',
    String(
      Number.isFinite(rawCreateTime) && rawCreateTime > 1_600_000_000
        ? Math.floor(rawCreateTime)
        : Math.floor(Date.now() / 1000)
    )
  )
  const rawKeyExpiresIn = Number(data?.keyExpiresIn ?? 0)
  if (Number.isFinite(rawKeyExpiresIn) && rawKeyExpiresIn > 0) {
    cookieMap.set('psrf_musickey_expires_in', String(Math.floor(rawKeyExpiresIn)))
  }
  const rawNeedRefreshIn = Number(data?.needRefreshKeyIn ?? 0)
  if (Number.isFinite(rawNeedRefreshIn) && rawNeedRefreshIn > 0) {
    cookieMap.set('psrf_musickey_need_refresh_in', String(Math.floor(rawNeedRefreshIn)))
  }

  cookieMap.set('tmeLoginType', isWechat ? '1' : '2')
  cookieMap.set('login_type', isWechat ? '2' : '1')

  const cookieHeader = Array.from(cookieMap.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join('; ')
  return { cookieMap, cookieHeader }
}

export function buildQQRefreshRequest(cookieHeader: string): {
  mode: 'qq' | 'wechat'
  exactUin: string
  bodyText: string
} | null {
  const cm = parseCookieHeader(cookieHeader)
  const currentKey = cm.get('qqmusic_key') ?? cm.get('qm_keyst') ?? ''
  const rawUin =
    cm.get('wxuin') ??
    cm.get('musicid') ??
    cm.get('qqmusic_uin') ??
    cm.get('uin') ??
    cm.get('o_cookie') ??
    ''
  const exactUin = rawUin.replace(/^o0*/, '')
  const isWechat = Boolean(
    cm.get('tmeLoginType') === '1' ||
      currentKey.startsWith('W_X_') ||
      cm.get('wxuin') ||
      cm.get('wxopenid') ||
      cm.get('wxrefresh_token') ||
      exactUin.length >= 16
  )

  const refreshKey =
    cm.get('refresh_key') ??
    (isWechat ? cm.get('wxrefresh_token') : cm.get('psrf_qqrefresh_token')) ??
    cm.get('refresh_token') ??
    ''
  const refreshToken =
    (isWechat ? cm.get('wxrefresh_token') : cm.get('psrf_qqrefresh_token')) ??
    cm.get('refresh_token') ??
    cm.get('refresh_key') ??
    ''
  const accessToken = cm.get('psrf_qqaccess_token') ?? cm.get('access_token') ?? ''
  const expiredAt = Number(cm.get('psrf_access_token_expiresAt') ?? 0) || 0
  const openid = isWechat
    ? cm.get('wxopenid') ?? cm.get('openid') ?? ''
    : cm.get('psrf_qqopenid') ?? cm.get('openid') ?? ''
  const unionid = isWechat
    ? cm.get('wxunionid') ?? cm.get('unionid') ?? ''
    : cm.get('psrf_qqunionid') ?? cm.get('unionid') ?? ''

  if (!refreshKey && !refreshToken) {
    return null
  }
  if (!exactUin && !openid) {
    return null
  }

  const loginType = isWechat ? 1 : 2
  // Official QQ Music refresh protocol (L-1124/QQMusicApi): loginMode MUST ALWAYS be 2 for refresh!
  const param: Record<string, unknown> = isWechat
    ? {
        openid,
        refresh_token: refreshToken,
        str_musicid: exactUin,
        musickey: currentKey,
        unionid,
        refresh_key: refreshKey,
        loginMode: 2
      }
    : {
        openid,
        access_token: accessToken,
        refresh_token: refreshToken,
        expired_in: expiredAt,
        musicid: exactUin ? BIG_UIN_SENTINEL : 0,
        musickey: currentKey,
        refresh_key: refreshKey,
        loginMode: 2
      }

  const payloadObj: Record<string, unknown> = {
    comm: {
      ct: 24,
      cv: 0,
      format: 'json',
      platform: 'yqq',
      tmeAppID: 'qqmusic',
      tmeLoginType: loginType,
      uin: exactUin ? BIG_UIN_SENTINEL : 0,
      authst: currentKey,
      g_tk: getGtk(currentKey)
    },
    req: {
      module: 'music.login.LoginServer',
      method: 'Login',
      param
    }
  }

  const bodyText = stringifyWithExactUin(payloadObj, exactUin)
  return {
    mode: isWechat ? 'wechat' : 'qq',
    exactUin,
    bodyText
  }
}

const QQ_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36'

const ZZC_PART_1_INDEXES = [23, 14, 6, 36, 16, 40, 7, 19]
const ZZC_PART_2_INDEXES = [16, 1, 32, 12, 19, 27, 8, 5]
const ZZC_SCRAMBLE_VALUES = [
  89, 39, 179, 150, 218, 82, 58, 252, 177, 52, 186, 123, 120, 64, 242, 133, 143, 161, 121, 179
]

function zzcSign(payloadText: string): string {
  const hash = createHash('sha1').update(payloadText, 'utf8').digest('hex').toUpperCase()
  const part1 = ZZC_PART_1_INDEXES.map((idx) => hash[idx] ?? '').join('')
  const part2 = ZZC_PART_2_INDEXES.map((idx) => hash[idx] ?? '').join('')
  const scrambled = Buffer.from(
    ZZC_SCRAMBLE_VALUES.map((val, i) => val ^ parseInt(hash.slice(i * 2, i * 2 + 2), 16))
  )
  const b64Part = scrambled.toString('base64').replace(/[\\\/+=]/g, '')
  return `zzc${part1}${b64Part}${part2}`.toLowerCase()
}

function toSonglistWriteType(songType: number): number {
  if (songType === 0 || songType === 1) return 0
  if (songType === 5 || songType === 111 || songType === 112 || songType === 113) return songType
  return 1
}

function hash33(str: string): number {
  let e = 0
  for (let i = 0; i < str.length; i++) {
    e += (e << 5) + str.charCodeAt(i)
  }
  return 2147483647 & e
}

function getGtk(key: string): number {
  let hash = 5381
  for (let i = 0; i < key.length; i++) {
    hash += (hash << 5) + key.charCodeAt(i)
  }
  return hash & 0x7fffffff
}

function parseCookieHeader(cookieHeader: string): Map<string, string> {
  const map = new Map<string, string>()
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=')
    if (idx <= 0) continue
    map.set(part.slice(0, idx).trim(), part.slice(idx + 1).trim())
  }
  return map
}

function qqCoverUrl(albumMid?: string): string | undefined {
  if (!albumMid) return undefined
  return `https://y.gtimg.cn/music/photo_new/T002R800x800M000${albumMid}.jpg`
}

function extractQQYear(raw: Record<string, unknown>): number | undefined {
  const strCandidates = [
    raw.time_public,
    (raw.album as Record<string, unknown> | undefined)?.time_public,
    raw.pub_time,
    raw.publish_date,
    raw.public_time
  ]
  for (const c of strCandidates) {
    if (typeof c === 'string' && /^\d{4}/.test(c)) {
      const y = Number(c.slice(0, 4))
      if (y >= 1900 && y <= 2100) return y
    }
  }
  const ts = Number(raw.pubtime ?? 0)
  if (Number.isFinite(ts) && ts > 100000) {
    const y = new Date(ts * 1000).getFullYear()
    if (y >= 1900 && y <= 2100) return y
  }
  return undefined
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function mapQQTrack(raw: any): Track {
  const singerArr: Array<{ name?: string; mid?: string }> = Array.isArray(raw.singer)
    ? raw.singer
    : []
  const singers = singerArr.map((s) => s.name).filter(Boolean).join(' / ')
  const singerMids = singerArr
    .filter((s) => s.name && s.mid)
    .map((s) => `${s.name}:${s.mid}`)
    .join('|')
  const songmid = String(raw.mid ?? raw.songmid ?? raw.id ?? '')
  const songId = String(raw.id ?? raw.songid ?? '')
  const albumMid = String(raw.album?.mid ?? raw.albummid ?? '')
  const albumTitle = String(raw.album?.name ?? raw.albumname ?? '未知专辑')
  return {
    id: songmid || songId,
    source: 'qq',
    title: String(raw.name ?? raw.songname ?? '未知曲目'),
    artist: singers || '未知艺术家',
    albumId: albumMid || String(raw.album?.id ?? `qq-al-${songmid}`),
    albumTitle,
    duration: Number(raw.interval ?? 0),
    trackNo: raw.index_album ? Number(raw.index_album) : undefined,
    year: extractQQYear(raw),
    coverUrl: qqCoverUrl(albumMid),
    liked: false,
    extra: {
      songmid,
      songId,
      songType: String(raw.type ?? raw.songtype ?? 0),
      mediaMid: String(raw.file?.media_mid ?? raw.strMediaMid ?? songmid),
      albumMid,
      ...(Number(raw.bpm) > 0 ? { bpm: String(Number(raw.bpm)) } : {}),
      ...(singerMids ? { singerMids } : {})
    }
  }
}

type QQSizeField = 'sizeHires' | 'sizeFlac' | 'size320' | 'size128' | 'size96'

const QQ_QUALITY_CASCADE: Record<
  AudioQuality,
  Array<{ quality: AudioQuality; prefix: string; ext: string; sizeKey: QQSizeField }>
> = {
  hires: [
    { quality: 'hires', prefix: 'RS01', ext: '.flac', sizeKey: 'sizeHires' },
    { quality: 'lossless', prefix: 'F000', ext: '.flac', sizeKey: 'sizeFlac' },
    { quality: 'high', prefix: 'M800', ext: '.mp3', sizeKey: 'size320' },
    { quality: 'standard', prefix: 'M500', ext: '.mp3', sizeKey: 'size128' },
    { quality: 'standard', prefix: 'C400', ext: '.m4a', sizeKey: 'size96' }
  ],
  lossless: [
    { quality: 'lossless', prefix: 'F000', ext: '.flac', sizeKey: 'sizeFlac' },
    { quality: 'high', prefix: 'M800', ext: '.mp3', sizeKey: 'size320' },
    { quality: 'standard', prefix: 'M500', ext: '.mp3', sizeKey: 'size128' },
    { quality: 'standard', prefix: 'C400', ext: '.m4a', sizeKey: 'size96' }
  ],
  high: [
    { quality: 'high', prefix: 'M800', ext: '.mp3', sizeKey: 'size320' },
    { quality: 'standard', prefix: 'M500', ext: '.mp3', sizeKey: 'size128' },
    { quality: 'standard', prefix: 'C400', ext: '.m4a', sizeKey: 'size96' }
  ],
  standard: [
    { quality: 'standard', prefix: 'M500', ext: '.mp3', sizeKey: 'size128' },
    { quality: 'standard', prefix: 'C400', ext: '.m4a', sizeKey: 'size96' }
  ]
}

interface QQSongFileSizes {
  mediaMid: string
  sizeHires: number
  sizeFlac: number
  size320: number
  size128: number
  size96: number
}

export class QQMusicProvider implements OnlineMusicProvider {
  readonly source = 'qq' as const
  private readonly ctx: ProviderContext
  private activeQrSessions = new Map<
    string,
    | { kind: 'qq'; qrsig: string; expiresAt: number }
    | { kind: 'wechat'; uuid: string; lastCode?: number; expiresAt: number }
    | { kind: 'qqmusic'; mqtt: QQMusicMqttQrSession; expiresAt: number }
  >()
  private songFileCache = new Map<string, QQSongFileSizes>()
  private likedTrackIds = new Set<string>()
  private collectedAlbumIds = new Set<string>()
  private likedPlaylistId: string | null = null
  private likedLoadedAt = 0
  private refreshInFlight: Promise<boolean> | null = null
  private lastRefreshAttemptAt = 0
  private lastAliveCheckAt = 0
  private lastAliveState: 'unknown' | 'alive' | 'expired' = 'unknown'
  private keepAliveTimer: ReturnType<typeof setInterval> | null = null

  private isTrackLiked(t: Track): boolean {
    if (this.likedTrackIds.has(t.id)) return true
    const mid = t.extra?.songmid
    if (mid && this.likedTrackIds.has(mid)) return true
    const sid = t.extra?.songId
    if (sid && this.likedTrackIds.has(sid)) return true
    return false
  }

  private recordLikedTrack(t: Track, liked: boolean): void {
    const keys = [t.id, t.extra?.songmid, t.extra?.songId].filter((k): k is string => Boolean(k))
    for (const k of keys) {
      if (liked) this.likedTrackIds.add(k)
      else this.likedTrackIds.delete(k)
    }
  }

  private async ensureLikedCache(): Promise<void> {
    const { cookie, uin } = this.getAuthMeta()
    if (!cookie || uin === '0') {
      this.likedTrackIds.clear()
      this.collectedAlbumIds.clear()
      this.likedPlaylistId = null
      this.likedLoadedAt = 0
      return
    }
    if (this.likedLoadedAt > 0 && Date.now() - this.likedLoadedAt < 5 * 60 * 1000) return
    try {
      const playlists = await this.getPlaylists()
      const liked = playlists.find((p) => p.isLikedPlaylist) ?? playlists[0]
      if (liked) {
        this.likedPlaylistId = liked.id
        const tracks = await this.getPlaylistTracks(liked.id)
        this.likedTrackIds.clear()
        for (const t of tracks) this.recordLikedTrack(t, true)
      }
      this.likedLoadedAt = Date.now()
    } catch {
      // keep existing cache on transient error
    }
  }

  constructor(ctx: ProviderContext) {
    this.ctx = ctx
    // Periodically keep QQ Music musickey fresh while the app is open (every 45 minutes)
    this.keepAliveTimer = setInterval(() => {
      if (this.ctx.vault.get('qq')?.cookie) {
        void this.ensureFreshSession(false).catch(() => false)
      }
    }, 45 * 60 * 1000)
    this.keepAliveTimer.unref?.()
  }

  dispose(): void {
    if (this.keepAliveTimer) {
      clearInterval(this.keepAliveTimer)
      this.keepAliveTimer = null
    }
  }

  private getCookie(): string {
    return this.ctx.vault.get('qq')?.cookie ?? ''
  }

  private getAuthMeta(): {
    uin: string
    euin: string
    gtk: number
    authst: string
    loginType: number
    cookie: string
  } {
    const cookie = this.getCookie()
    const map = parseCookieHeader(cookie)
    const rawUin =
      map.get('wxuin') ??
      map.get('musicid') ??
      map.get('qqmusic_uin') ??
      map.get('uin') ??
      map.get('o_cookie') ??
      '0'
    const uin = rawUin.replace(/^o0*/, '') || '0'
    const euin = map.get('euin') ?? ''
    const authst = map.get('qqmusic_key') ?? map.get('qm_keyst') ?? map.get('p_skey') ?? ''
    const isWechat = Boolean(
      map.get('wxuin') ||
        map.get('wxopenid') ||
        map.get('tmeLoginType') === '1' ||
        map.get('login_type') === '2' ||
        authst.startsWith('W_X_') ||
        uin.length >= 16
    )
    const loginType = isWechat ? 1 : 2
    const gtkKey = map.get('qqmusic_key') ?? map.get('qm_keyst') ?? map.get('p_skey') ?? authst
    return { uin, euin, gtk: getGtk(gtkKey), authst, loginType, cookie }
  }

  private async fetchSongFileInfo(songmid: string, fallbackMediaMid: string): Promise<QQSongFileSizes | null> {
    const cached = this.songFileCache.get(songmid)
    if (cached) return cached
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const res = (await this.postMusicu({
        comm: { ct: 24, cv: 0 },
        detail: {
          module: 'music.pf_song_detail_svr',
          method: 'get_song_detail_yqq',
          param: { song_mid: songmid, song_type: 0 }
        }
      })) as any
      const file = res?.detail?.data?.track_info?.file
      if (file) {
        const info: QQSongFileSizes = {
          mediaMid: String(file.media_mid || fallbackMediaMid || songmid),
          sizeHires: Number(file.size_hires ?? 0),
          sizeFlac: Number(file.size_flac ?? 0),
          size320: Number(file.size_320mp3 ?? 0),
          size128: Number(file.size_128mp3 ?? 0),
          size96: Number(file.size_96aac ?? 0)
        }
        if (this.songFileCache.size >= 200 && !this.songFileCache.has(songmid)) {
          const oldest = this.songFileCache.keys().next().value
          if (oldest) this.songFileCache.delete(oldest)
        }
        this.songFileCache.set(songmid, info)
        return info
      }
    } catch {
      // fall back to track extra
    }
    return null
  }

  private async postMusicu(
    payload: Record<string, unknown>,
    overrideCookie?: string
  ): Promise<Record<string, unknown>> {
    const meta = this.getAuthMeta()
    const cookie = overrideCookie ?? meta.cookie
    const map = overrideCookie ? parseCookieHeader(overrideCookie) : null
    const uin = map
      ? (map.get('wxuin') ?? map.get('musicid') ?? map.get('uin') ?? '0').replace(/^o0*/, '') || '0'
      : meta.uin
    const gtk = map
      ? getGtk(map.get('qqmusic_key') ?? map.get('qm_keyst') ?? map.get('p_skey') ?? '')
      : meta.gtk
    const bodyText = stringifyWithExactUin(payload, uin)
    const url = `https://u.y.qq.com/cgi-bin/musicu.fcg?g_tk=${gtk}&format=json`
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Referer: 'https://y.qq.com/',
        Origin: 'https://y.qq.com',
        'User-Agent': QQ_UA,
        ...(cookie ? { Cookie: cookie } : {})
      },
      body: bodyText
    })
    return (await res.json()) as Record<string, unknown>
  }

  private async postSignedMusicu(payload: Record<string, unknown>): Promise<Record<string, unknown>> {
    const { cookie, gtk, uin } = this.getAuthMeta()
    const bodyText = stringifyWithExactUin(payload, uin)
    const sign = zzcSign(bodyText)
    const url = `https://u.y.qq.com/cgi-bin/musics.fcg?sign=${encodeURIComponent(sign)}&g_tk=${gtk}&format=json`
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Referer: 'https://y.qq.com/',
        Origin: 'https://y.qq.com',
        'User-Agent': QQ_UA,
        ...(cookie ? { Cookie: cookie } : {})
      },
      body: bodyText
    })
    return (await res.json()) as Record<string, unknown>
  }

  private async fetchProfile(cookieHeader: string): Promise<AuthUserProfile | undefined> {
    const map = parseCookieHeader(cookieHeader)
    const rawUin =
      map.get('wxuin') ??
      map.get('musicid') ??
      map.get('qqmusic_uin') ??
      map.get('uin') ??
      map.get('o_cookie') ??
      ''
    const uin = rawUin.replace(/^o0*/, '')
    const euin = map.get('euin') ?? ''
    if (!uin && !euin) return undefined

    const key = map.get('qqmusic_key') ?? map.get('qm_keyst') ?? map.get('p_skey') ?? ''
    const isWechat = Boolean(
      map.get('wxuin') ||
        map.get('wxopenid') ||
        map.get('tmeLoginType') === '1' ||
        key.startsWith('W_X_') ||
        uin.length >= 16
    )

    // 1. Try classic profile homepage with exact uin and (if needed) euin
    for (const idParam of [uin, euin].filter(Boolean)) {
      try {
        const res = await fetch(
          `https://c.y.qq.com/rsc/fcgi-bin/fcg_get_profile_homepage.fcg?format=json&inCharset=utf8&outCharset=utf-8&cid=205360838&userid=${encodeURIComponent(idParam)}&reqfrom=1&g_tk=${getGtk(key)}`,
          {
            headers: {
              Referer: 'https://y.qq.com/',
              'User-Agent': QQ_UA,
              Cookie: cookieHeader
            }
          }
        )
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const json = (await res.json()) as any
        const creator = json?.data?.creator
        if (creator?.nick) {
          return {
            userId: uin || euin,
            nickname: String(creator.nick),
            avatarUrl: creator.headpic
              ? String(creator.headpic).replace(/^http:/, 'https:')
              : undefined
          }
        }
      } catch {
        // try next
      }
    }

    // 2. Modern musicu.fcg homepage fallback (works reliably with 64-bit WeChat wxuin & W_X_ musickey)
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const mu = (await this.postMusicu(
        {
          comm: {
            ct: 24,
            cv: 47474,
            uin,
            authst: key,
            tmeLoginType: isWechat ? 1 : 2,
            tmeAppID: 'qqmusic',
            format: 'json'
          },
          homepage: {
            module: 'music.sociality.ProfileHomepage',
            method: 'GetHomepage',
            param: { uin: BIG_UIN_SENTINEL, euin }
          },
          userInfo: {
            module: 'music.UserInfo.userInfoServer',
            method: 'get_user_info',
            param: { vec_uin: [BIG_UIN_SENTINEL] }
          }
        },
        cookieHeader
      )) as any
      const head =
        mu?.homepage?.data?.HeadInfo ??
        mu?.homepage?.data?.creator ??
        mu?.userInfo?.data?.map_userinfo?.[uin] ??
        Object.values(mu?.userInfo?.data?.map_userinfo ?? {})[0]
      const nick = head?.Nick ?? head?.nick ?? head?.name
      const avatar = head?.HeadPic ?? head?.headpic ?? head?.logo ?? head?.avatar
      if (nick) {
        return {
          userId: uin || euin,
          nickname: String(nick),
          avatarUrl: avatar ? String(avatar).replace(/^http:/, 'https:') : undefined
        }
      }
    } catch {
      // fall through
    }

    return {
      userId: uin || euin,
      nickname: `QQ音乐用户 (${(uin || euin).slice(-4)})`
    }
  }

  private isAuthExpiredResponse(payload: unknown): boolean {
    if (!payload || typeof payload !== 'object') return false
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const obj = payload as any
    const codes = [
      obj.code,
      obj.req?.code,
      obj.req1?.code,
      obj.userInfo?.code,
      obj.created?.code,
      obj.favAlbums?.code,
      obj.recentPlays?.code,
      obj.homepage?.code
    ]
    return codes.some(
      (c) =>
        c === 1000 ||
        c === 104400 ||
        c === 104401 ||
        c === 104003 ||
        c === 400001 ||
        c === 100001 ||
        c === 200003
    )
  }

  /**
   * Verifies with Tencent's lightweight `GetLoginUserInfo` endpoint whether the current musickey
   * is genuinely accepted. Returns 'alive', 'expired' (explicit auth rejection), or 'unknown' (network error).
   */
  private async checkSessionAlive(cookieOverride?: string, bypassCache = false): Promise<'alive' | 'expired' | 'unknown'> {
    const cookie = cookieOverride ?? this.ctx.vault.get('qq')?.cookie ?? ''
    if (!cookie) return 'expired'
    if (!cookieOverride && !bypassCache && Date.now() - this.lastAliveCheckAt < 120_000 && this.lastAliveState !== 'unknown') {
      return this.lastAliveState
    }
    const cm = parseCookieHeader(cookie)
    const currentKey = cm.get('qqmusic_key') ?? cm.get('qm_keyst') ?? ''
    const rawUin =
      cm.get('wxuin') ??
      cm.get('musicid') ??
      cm.get('qqmusic_uin') ??
      cm.get('uin') ??
      cm.get('o_cookie') ??
      ''
    const exactUin = rawUin.replace(/^o0*/, '')
    if (!currentKey || !exactUin) return 'expired'

    const isWechat = Boolean(
      cm.get('tmeLoginType') === '1' ||
        currentKey.startsWith('W_X_') ||
        cm.get('wxuin') ||
        cm.get('wxopenid') ||
        exactUin.length >= 16
    )
    const bodyText = stringifyWithExactUin(
      {
        comm: {
          ct: 24,
          cv: 47474,
          format: 'json',
          platform: 'yqq',
          tmeAppID: 'qqmusic',
          tmeLoginType: isWechat ? 1 : 2,
          uin: BIG_UIN_SENTINEL,
          authst: currentKey,
          g_tk: getGtk(currentKey)
        },
        userInfo: {
          module: 'music.UserInfo.userInfoServer',
          method: 'GetLoginUserInfo',
          param: {}
        }
      },
      exactUin
    )

    try {
      const res = await fetch(`https://u.y.qq.com/cgi-bin/musicu.fcg?g_tk=${getGtk(currentKey)}&format=json`, {
        method: 'POST',
        headers: {
          'User-Agent': QQ_UA,
          Referer: 'https://y.qq.com/',
          Origin: 'https://y.qq.com',
          'Content-Type': 'application/json',
          Cookie: cookie
        },
        body: bodyText,
        signal: AbortSignal.timeout(7_000)
      })
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const json = (await res.json()) as any
      const uiCode = Number(json?.userInfo?.code ?? json?.code ?? -1)
      const state: 'alive' | 'expired' =
        uiCode === 0 && !this.isAuthExpiredResponse(json) ? 'alive' : 'expired'
      if (!cookieOverride) {
        this.lastAliveCheckAt = Date.now()
        this.lastAliveState = state
      }
      return state
    } catch {
      return 'unknown'
    }
  }

  /**
   * Fallback for accounts originally signed in via y.qq.com WebView (`persist:vinyl-login-qq`):
   * silently visits y.qq.com in a hidden offscreen window for up to 7s so y.qq.com's own session
   * cookies can renew `qqmusic_key` / `qm_keyst` with zero user prompts.
   */
  private async trySilentWebSessionRefresh(previousKey: string): Promise<{ cookieHeader: string; newKey: string } | null> {
    if (typeof session?.fromPartition !== 'function') return null
    try {
      const ses = session.fromPartition('persist:vinyl-login-qq')
      const readPartitionCookies = async () => {
        const cookieMap = new Map<string, string>()
        for (const domain of ['y.qq.com', '.y.qq.com', '.qq.com']) {
          const list = await ses.cookies.get({ domain })
          for (const c of list) {
            if (c.name && c.value) cookieMap.set(c.name, c.value)
          }
        }
        const key = cookieMap.get('qqmusic_key') ?? cookieMap.get('qm_keyst') ?? ''
        const cookieHeader = Array.from(cookieMap.entries())
          .map(([k, v]) => `${k}=${v}`)
          .join('; ')
        return { cookieMap, cookieHeader, key }
      }

      const initial = await readPartitionCookies()
      if (initial.cookieMap.size === 0) return null
      if (initial.key && initial.key !== previousKey) {
        const alive = await this.checkSessionAlive(initial.cookieHeader, true)
        if (alive === 'alive') {
          return { cookieHeader: initial.cookieHeader, newKey: initial.key }
        }
      }

      // Only spin up a hidden window if the partition actually contains QQ auth cookies
      const hasAnyAuthSeed = Boolean(
        initial.key ||
          initial.cookieMap.get('p_skey') ||
          initial.cookieMap.get('wxrefresh_token') ||
          initial.cookieMap.get('psrf_qqrefresh_token')
      )
      if (!hasAnyAuthSeed || typeof BrowserWindow !== 'function') return null

      return await new Promise<{ cookieHeader: string; newKey: string } | null>((resolve) => {
        let settled = false
        let hiddenWin: BrowserWindow | null = null
        let pollTimer: ReturnType<typeof setInterval> | null = null
        let hardTimer: ReturnType<typeof setTimeout> | null = null

        const finish = (val: { cookieHeader: string; newKey: string } | null) => {
          if (settled) return
          settled = true
          if (pollTimer) clearInterval(pollTimer)
          if (hardTimer) clearTimeout(hardTimer)
          try {
            if (hiddenWin && !hiddenWin.isDestroyed()) hiddenWin.destroy()
          } catch {
            // ignore
          }
          resolve(val)
        }

        try {
          hiddenWin = new BrowserWindow({
            width: 800,
            height: 600,
            show: false,
            skipTaskbar: true,
            webPreferences: {
              partition: 'persist:vinyl-login-qq',
              nodeIntegration: false,
              contextIsolation: true
            }
          })
          hiddenWin.webContents.setAudioMuted(true)
          hiddenWin.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
          pollTimer = setInterval(() => {
            void readPartitionCookies().then(async (cur) => {
              if (cur.key && cur.key !== previousKey) {
                const alive = await this.checkSessionAlive(cur.cookieHeader, true)
                if (alive === 'alive') {
                  finish({ cookieHeader: cur.cookieHeader, newKey: cur.key })
                }
              }
            })
          }, 1200)
          hardTimer = setTimeout(() => {
            void readPartitionCookies().then(async (cur) => {
              if (cur.key) {
                const alive = await this.checkSessionAlive(cur.cookieHeader, true)
                if (alive === 'alive') {
                  finish({ cookieHeader: cur.cookieHeader, newKey: cur.key })
                  return
                }
              }
              finish(null)
            })
          }, 7000)
          void hiddenWin.loadURL('https://y.qq.com/').catch(() => finish(null))
        } catch {
          finish(null)
        }
      })
    } catch {
      return null
    }
  }

  /**
   * Silently renews QQ Music `qqmusic_key` / `qm_keyst` via `music.login.LoginServer.Login`
   * (with `loginMode: 2` and separate `refresh_key` / `refresh_token` / `access_token`)
   * plus a hidden `persist:vinyl-login-qq` fallback, so restarting Vinyl after 24-72h
   * seamlessly preserves account sync without requiring re-login.
   */
  private async ensureFreshSession(force = false): Promise<boolean> {
    const cred = this.ctx.vault.get('qq')
    if (!cred?.cookie) return false

    const map = parseCookieHeader(cred.cookie)
    const musickey = map.get('qqmusic_key') ?? map.get('qm_keyst') ?? ''
    const createSec = Number(map.get('psrf_musickey_createtime') ?? 0)
    const keyIssuedMs =
      Number.isFinite(createSec) && createSec > 1_600_000_000
        ? createSec * 1000
        : cred.updatedAt || 0
    const ageMs = Date.now() - keyIssuedMs

    const keyExpiresSec = Number(map.get('psrf_musickey_expires_in') ?? 0)
    const needRefreshSec = Number(map.get('psrf_musickey_need_refresh_in') ?? 0)
    const proactiveThresholdMs =
      needRefreshSec > 1800
        ? Math.min(4 * 60 * 60 * 1000, needRefreshSec * 1000)
        : keyExpiresSec > 3600
          ? Math.min(4 * 60 * 60 * 1000, Math.max(60 * 60 * 1000, (keyExpiresSec * 1000) / 3))
          : 4 * 60 * 60 * 1000

    // Skip proactive refresh if current key is still fresh and not forced
    if (!force && musickey && ageMs < proactiveThresholdMs) {
      return false
    }
    // Avoid hammering Tencent when a non-forced refresh was already attempted recently
    if (Date.now() - this.lastRefreshAttemptAt < 45_000 && !force) {
      return false
    }
    if (this.refreshInFlight) {
      return this.refreshInFlight
    }

    const runRefresh = async (): Promise<boolean> => {
      this.lastRefreshAttemptAt = Date.now()
      const currentCred = this.ctx.vault.get('qq')
      if (!currentCred?.cookie) return false
      const cm = parseCookieHeader(currentCred.cookie)
      const currentKey = cm.get('qqmusic_key') ?? cm.get('qm_keyst') ?? ''
      const refreshReq = buildQQRefreshRequest(currentCred.cookie)

      if (refreshReq) {
        const sign = zzcSign(refreshReq.bodyText)
        const endpoints = [
          `https://u6.y.qq.com/cgi-bin/musics.fcg?sign=${sign}`,
          `https://u.y.qq.com/cgi-bin/musicu.fcg?g_tk=${getGtk(currentKey)}&format=json`
        ]
        for (const endpoint of endpoints) {
          try {
            const res = await fetch(endpoint, {
              method: 'POST',
              headers: {
                'User-Agent': QQ_UA,
                Referer: 'https://y.qq.com/',
                Origin: 'https://y.qq.com',
                'Content-Type': 'application/json',
                Cookie: currentCred.cookie
              },
              body: refreshReq.bodyText,
              signal: AbortSignal.timeout(10_000)
            })
            const rawText = await res.text()
            let reqCode = -1
            try {
              const parsed = JSON.parse(rawText)
              reqCode = Number(parsed?.req?.code ?? parsed?.code ?? -1)
            } catch {
              reqCode = -1
            }
            if (reqCode !== 0) continue

            const seedCookies = Object.fromEntries(cm.entries())
            const built = buildQQAuthCookieFromResponse(
              rawText,
              res.headers.getSetCookie?.() ?? [],
              refreshReq.mode,
              seedCookies
            )
            const newKey = built.cookieMap.get('qqmusic_key') ?? built.cookieMap.get('qm_keyst') ?? ''
            if (newKey) {
              const refreshedProfile =
                currentCred.profile?.nickname && !currentCred.profile.nickname.startsWith('QQ音乐用户')
                  ? currentCred.profile
                  : (await this.fetchProfile(built.cookieHeader).catch(() => undefined)) ??
                    currentCred.profile
              this.ctx.vault.set({
                ...currentCred,
                cookie: built.cookieHeader,
                profile: refreshedProfile,
                updatedAt: Date.now()
              })
              this.lastAliveCheckAt = Date.now()
              this.lastAliveState = 'alive'
              return true
            }
          } catch {
            // Try next endpoint
          }
        }
      }

      // Secondary fallback: silently refresh from persistent y.qq.com Electron partition if present
      const webRefreshed = await this.trySilentWebSessionRefresh(currentKey)
      if (webRefreshed) {
        const refreshedProfile =
          currentCred.profile?.nickname && !currentCred.profile.nickname.startsWith('QQ音乐用户')
            ? currentCred.profile
            : (await this.fetchProfile(webRefreshed.cookieHeader).catch(() => undefined)) ??
              currentCred.profile
        this.ctx.vault.set({
          ...currentCred,
          cookie: webRefreshed.cookieHeader,
          profile: refreshedProfile,
          updatedAt: Date.now()
        })
        this.lastAliveCheckAt = Date.now()
        this.lastAliveState = 'alive'
        return true
      }

      return false
    }

    this.refreshInFlight = runRefresh().finally(() => {
      this.refreshInFlight = null
    })
    return this.refreshInFlight
  }

  async getAuthStatus(): Promise<AuthStatus> {
    const cred = this.ctx.vault.get('qq')
    if (!cred?.cookie) return { source: 'qq', loggedIn: false }

    // 1. Proactively renew aging musickey before verifying session health
    await this.ensureFreshSession(false).catch(() => false)

    // 2. Verify with Tencent whether current musickey is genuinely valid; force-refresh if rejected
    let alive = await this.checkSessionAlive(undefined, false)
    if (alive === 'expired') {
      const refreshed = await this.ensureFreshSession(true).catch(() => false)
      if (refreshed) {
        alive = 'alive'
      } else {
        // Re-check once; if explicitly rejected by Tencent (not offline), report loggedIn: false
        // instead of showing a misleading green dot over an empty album shelf.
        const latest = this.ctx.vault.get('qq') ?? cred
        return {
          source: 'qq',
          loggedIn: false,
          profile: latest.profile,
          loginMethod: latest.loginMethod,
          updatedAt: latest.updatedAt
        }
      }
    }

    const latest = this.ctx.vault.get('qq') ?? cred
    return {
      source: 'qq',
      loggedIn: true,
      profile: latest.profile,
      loginMethod: latest.loginMethod,
      updatedAt: latest.updatedAt
    }
  }

  async startQrLogin(variant?: string): Promise<QrLoginSession> {
    if (variant === 'qqmusic') {
      const createRes = await fetch('https://u.y.qq.com/cgi-bin/musicu.fcg', {
        method: 'POST',
        headers: {
          'User-Agent': QQ_UA,
          Referer: 'https://y.qq.com/',
          Origin: 'https://y.qq.com',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          comm: {},
          req_0: {
            module: 'music.login.LoginServer',
            method: 'CreateQRCode',
            param: { tmeAppID: 'qqmusic', ct: 11, cv: 0 }
          }
        })
      })
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const json = (await createRes.json().catch(() => null)) as any
      const qrDataUrl = String(json?.req_0?.data?.qrcode ?? json?.req?.data?.qrcode ?? '')
      const qrcodeID = String(json?.req_0?.data?.qrcodeID ?? json?.req?.data?.qrcodeID ?? '')
      if (!qrDataUrl || !qrcodeID) {
        throw new Error('QQ音乐统一扫码二维码暂不可用，请刷新重试')
      }
      const mqtt = new QQMusicMqttQrSession(qrcodeID)
      mqtt.start()
      const sessionId = `qq-app-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
      const expiresAt = Date.now() + 180_000
      this.activeQrSessions.set(sessionId, { kind: 'qqmusic', mqtt, expiresAt })
      return {
        source: 'qq',
        sessionId,
        qrDataUrl,
        expiresAt,
        message: '使用 QQ、微信、QQ音乐三种 App 扫一扫'
      }
    }

    if (variant === 'wechat') {
      const wxPageUrl =
        'https://open.weixin.qq.com/connect/qrconnect?appid=wx48db31d50e334801&redirect_uri=' +
        encodeURIComponent('https://y.qq.com/portal/wx_redirect.html?login_type=2&surl=https://y.qq.com/') +
        '&response_type=code&scope=snsapi_login&state=STATE'
      const pageRes = await fetch(wxPageUrl, {
        headers: { 'User-Agent': QQ_UA, Referer: 'https://y.qq.com/' }
      })
      if (!pageRes.ok) {
        throw new Error('无法拉取微信登录二维码，请使用全屏官网登录')
      }
      const html = await pageRes.text()
      const uuidMatch = /\/connect\/qrcode\/([A-Za-z0-9_-]+)/.exec(html)
      const uuid = uuidMatch?.[1]
      if (!uuid) {
        throw new Error('未解析到微信扫码会话，请刷新重试')
      }
      const imgRes = await fetch(`https://open.weixin.qq.com/connect/qrcode/${encodeURIComponent(uuid)}`, {
        headers: { 'User-Agent': QQ_UA, Referer: 'https://open.weixin.qq.com/' }
      })
      if (!imgRes.ok) {
        throw new Error('微信二维码图片加载失败，请刷新重试')
      }
      const buf = Buffer.from(await imgRes.arrayBuffer())
      const qrDataUrl = `data:image/png;base64,${buf.toString('base64')}`
      const sessionId = `qq-wx-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
      const expiresAt = Date.now() + 180_000
      this.activeQrSessions.set(sessionId, { kind: 'wechat', uuid, expiresAt })
      return {
        source: 'qq',
        sessionId,
        qrDataUrl,
        expiresAt,
        message: '支持手机 QQ 或微信直接扫码登录'
      }
    }

    const url =
      `https://ssl.ptlogin2.qq.com/ptqrshow?appid=716027609&e=2&l=M&s=3&d=72&v=4&t=${Math.random()}&daid=383&pt_3rd_aid=100497308`
    const res = await fetch(url, {
      headers: { 'User-Agent': QQ_UA, Referer: 'https://xui.ptlogin2.qq.com/' }
    })
    if (!res.ok) {
      throw new Error('无法拉取 QQ 二维码，请点击下方使用全屏官网登录')
    }
    const setCookies = res.headers.getSetCookie?.() ?? []
    let qrsig = ''
    for (const c of setCookies) {
      const m = /qrsig=([^;]+)/.exec(c)
      if (m) qrsig = m[1]
    }
    if (!qrsig) {
      throw new Error('未获取到 QQ 登录签名，建议使用全屏官网登录')
    }
    const buf = Buffer.from(await res.arrayBuffer())
    const qrDataUrl = `data:image/png;base64,${buf.toString('base64')}`
    const sessionId = `qq-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
    const expiresAt = Date.now() + 120_000
    this.activeQrSessions.set(sessionId, { kind: 'qq', qrsig, expiresAt })
    return {
      source: 'qq',
      sessionId,
      qrDataUrl,
      expiresAt,
      message: '支持手机 QQ 或微信直接扫码登录'
    }
  }

  async pollQrLogin(sessionId: string): Promise<QrPollResult> {
    const session = this.activeQrSessions.get(sessionId)
    if (!session) return { status: 'expired', message: '二维码已失效，请重新获取' }

    if (session.kind === 'qqmusic') {
      if (Date.now() > session.expiresAt) {
        session.mqtt.close()
        this.activeQrSessions.delete(sessionId)
        return { status: 'expired', message: 'QQ音乐 App 二维码已过期，请刷新' }
      }
      const st = session.mqtt.state
      if (st.status === 'confirmed' && st.cookies) {
        session.mqtt.close()
        this.activeQrSessions.delete(sessionId)
        const { cookieHeader, cookieMap } = buildQQAuthCookieFromResponse(
          st.rawPayload ?? '',
          [],
          'qqmusic',
          st.cookies
        )
        if (!cookieMap.get('qqmusic_key') && !cookieMap.get('qm_keyst')) {
          return { status: 'error', message: 'QQ音乐 App 登录未返回有效会话，请重试' }
        }
        const profile = await this.fetchProfile(cookieHeader)
        this.ctx.vault.set({
          source: 'qq',
          cookie: cookieHeader,
          profile,
          loginMethod: 'qr',
          updatedAt: Date.now()
        })
        this.ctx.emitLibraryChanged('qq')
        return {
          status: 'confirmed',
          message: 'QQ音乐 App 扫码登录成功',
          profile
        }
      }
      if (st.status === 'expired' || st.status === 'error') {
        session.mqtt.close()
        this.activeQrSessions.delete(sessionId)
      }
      return { status: st.status, message: st.message }
    }

    if (session.kind === 'wechat') {
      try {
        const pollUrl =
          `https://lp.open.weixin.qq.com/connect/l/qrconnect?uuid=${encodeURIComponent(session.uuid)}` +
          `${session.lastCode ? `&last=${session.lastCode}` : ''}&_=${Date.now()}`
        const res = await fetch(pollUrl, {
          headers: { 'User-Agent': QQ_UA, Referer: 'https://open.weixin.qq.com/' },
          signal: AbortSignal.timeout(2200)
        })
        const text = await res.text()
        const codeMatch = /wx_errcode=(\d+)/.exec(text)
        const wxCodeMatch = /wx_code='([^']*)'/.exec(text)
        const errCode = codeMatch ? Number(codeMatch[1]) : 408
        if (errCode === 408) {
          return {
            status: 'waiting',
            message: session.lastCode === 404 ? '微信已扫码，请在手机上确认登录' : '支持手机 QQ 或微信直接扫码登录'
          }
        }
        if (errCode === 404) {
          session.lastCode = 404
          return { status: 'scanned', message: '微信已扫码，请在手机上确认登录' }
        }
        if (errCode === 402 || errCode === 403) {
          this.activeQrSessions.delete(sessionId)
          return { status: 'expired', message: '微信二维码已过期，请刷新' }
        }
        if (errCode === 405 && wxCodeMatch?.[1]) {
          this.activeQrSessions.delete(sessionId)
          const wxCode = wxCodeMatch[1]
          const loginPayload = JSON.stringify({
            comm: {
              tmeAppID: 'qqmusic',
              tmeLoginType: '1',
              platform: 'yqq',
              ct: 24,
              cv: 0,
              g_tk: 5381
            },
            req: {
              module: 'music.login.LoginServer',
              method: 'Login',
              param: {
                strAppid: 'wx48db31d50e334801',
                code: wxCode
              }
            }
          })
          const loginRes = await fetch('https://u.y.qq.com/cgi-bin/musicu.fcg', {
            method: 'POST',
            headers: {
              'User-Agent': QQ_UA,
              Referer: 'https://y.qq.com/',
              Origin: 'https://y.qq.com',
              'Content-Type': 'application/x-www-form-urlencoded'
            },
            body: loginPayload
          })
          const rawLoginText = await loginRes.text()
          const { cookieMap, cookieHeader } = buildQQAuthCookieFromResponse(
            rawLoginText,
            loginRes.headers.getSetCookie?.() ?? [],
            'wechat'
          )
          if (!cookieMap.get('qqmusic_key') && !cookieMap.get('qm_keyst')) {
            return { status: 'error', message: '微信授权换取 QQ 音乐会话失败，请重试或使用全屏官网登录' }
          }
          const profile = await this.fetchProfile(cookieHeader)
          this.ctx.vault.set({
            source: 'qq',
            cookie: cookieHeader,
            profile,
            loginMethod: 'qr',
            updatedAt: Date.now()
          })
          this.ctx.emitLibraryChanged('qq')
          return {
            status: 'confirmed',
            message: 'QQ音乐（微信）登录成功',
            profile
          }
        }
        return { status: 'waiting', message: '等待手机微信扫码...' }
      } catch (err) {
        if (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
          return {
            status: 'waiting',
            message: session.lastCode === 404 ? '微信已扫码，请在手机上确认登录' : '支持手机 QQ 或微信直接扫码登录'
          }
        }
        return { status: 'waiting', message: '等待手机微信扫码...' }
      }
    }

    const ptqrtoken = hash33(session.qrsig)
    const pollUrl =
      `https://ssl.ptlogin2.qq.com/ptqrlogin?u1=${encodeURIComponent('https://graph.qq.com/oauth2.0/login_jump')}` +
      `&ptqrtoken=${ptqrtoken}&ptredirect=0&h=1&t=1&g=1&from_ui=1&ptlang=2052&action=0-0-${Date.now()}` +
      `&js_ver=20102616&js_type=1&pt_uistyle=40&aid=716027609&daid=383&pt_3rd_aid=100497308`

    const res = await fetch(pollUrl, {
      headers: {
        'User-Agent': QQ_UA,
        Referer: 'https://xui.ptlogin2.qq.com/',
        Cookie: `qrsig=${session.qrsig}`
      }
    })
    const text = await res.text()
    const match = /ptuiCB\('(\d+)','[^']*','([^']*)','[^']*','([^']*)'/.exec(text)
    if (!match) {
      return { status: 'error', message: 'QQ 登录接口返回异常，请改用内置官方窗口登录' }
    }
    const [, code, redirectUrl, msg] = match
    if (code === '66') return { status: 'waiting', message: '等待手机 QQ 扫码...' }
    if (code === '67') return { status: 'scanned', message: '已扫码，请在手机上确认登录' }
    if (code === '65') {
      this.activeQrSessions.delete(sessionId)
      return { status: 'expired', message: '二维码已过期，请刷新' }
    }
    if (code === '0') {
      this.activeQrSessions.delete(sessionId)
      const graphCookies = new Map<string, string>()
      const absorb = (list: string[]) => {
        for (const c of list) {
          const pair = c.split(';')[0]
          const idx = pair.indexOf('=')
          if (idx > 0) {
            const k = pair.slice(0, idx).trim()
            const v = pair.slice(idx + 1).trim()
            if (k && v) graphCookies.set(k, v)
          }
        }
      }
      absorb(res.headers.getSetCookie?.() ?? [])
      if (redirectUrl) {
        try {
          const jumpRes = await fetch(redirectUrl, {
            redirect: 'manual',
            headers: {
              'User-Agent': QQ_UA,
              Cookie: Array.from(graphCookies.entries())
                .map(([k, v]) => `${k}=${v}`)
                .join('; ')
            }
          })
          absorb(jumpRes.headers.getSetCookie?.() ?? [])
        } catch {
          // ignore
        }
      }

      // Complete official QQ Connect OAuth2 -> QQConnectLogin.LoginServer.QQLogin to obtain qqmusic_key & qm_keyst!
      const pSkey = graphCookies.get('p_skey') || graphCookies.get('skey') || ''
      const graphCookieHeader = Array.from(graphCookies.entries())
        .map(([k, v]) => `${k}=${v}`)
        .join('; ')
      const redirectUri = 'https://y.qq.com/portal/wx_redirect.html?login_type=1&surl=https%3A%2F%2Fy.qq.com%2F'
      let finalCookieHeader = graphCookieHeader
      let hasMusicKey = false

      if (pSkey) {
        try {
          const authForm = new URLSearchParams({
            response_type: 'code',
            client_id: '100497308',
            redirect_uri: redirectUri,
            scope: 'get_user_info,get_app_friends',
            state: 'state',
            switch: '',
            from_ptlogin: '1',
            src: '1',
            update_auth: '1',
            openapi: '1010_1030',
            g_tk: String(getGtk(pSkey)),
            auth_time: String(Date.now()),
            ui: randomUUID().toUpperCase()
          })
          const authRes = await fetch('https://graph.qq.com/oauth2.0/authorize', {
            method: 'POST',
            redirect: 'manual',
            headers: {
              'User-Agent': QQ_UA,
              'Content-Type': 'application/x-www-form-urlencoded',
              Origin: 'https://graph.qq.com',
              Referer: `https://graph.qq.com/oauth2.0/show?which=Login&display=pc&response_type=code&client_id=100497308&redirect_uri=${encodeURIComponent(redirectUri)}`,
              Cookie: graphCookieHeader
            },
            body: authForm.toString()
          })
          const loc = authRes.headers.get('location') ?? ''
          const authCode = /[?&]code=([^&]+)/.exec(loc)?.[1] ?? ''
          if (authCode) {
            const loginPayload = JSON.stringify({
              comm: { g_tk: 5381, platform: 'yqq', tmeAppID: 'qqmusic', tmeLoginType: 2, ct: 24, cv: 0 },
              req: {
                module: 'QQConnectLogin.LoginServer',
                method: 'QQLogin',
                param: { code: authCode }
              }
            })
            const qqLoginRes = await fetch('https://u.y.qq.com/cgi-bin/musicu.fcg', {
              method: 'POST',
              headers: {
                'User-Agent': QQ_UA,
                Referer: 'https://y.qq.com/',
                Origin: 'https://y.qq.com',
                'Content-Type': 'application/x-www-form-urlencoded'
              },
              body: loginPayload
            })
            const rawQQText = await qqLoginRes.text()
            const seedObj = Object.fromEntries(graphCookies.entries())
            const built = buildQQAuthCookieFromResponse(
              rawQQText,
              qqLoginRes.headers.getSetCookie?.() ?? [],
              'qq',
              seedObj
            )
            finalCookieHeader = built.cookieHeader
            hasMusicKey = Boolean(built.cookieMap.get('qqmusic_key') || built.cookieMap.get('qm_keyst'))
          }
        } catch {
          // fall through
        }
      }

      if (!hasMusicKey) {
        return {
          status: 'error',
          message: 'QQ 授权换取 QQ 音乐凭证失败，请尝试「QQ音乐 App 扫码」或「全屏官网登录」'
        }
      }

      const profile = await this.fetchProfile(finalCookieHeader)
      this.ctx.vault.set({
        source: 'qq',
        cookie: finalCookieHeader,
        profile,
        loginMethod: 'qr',
        updatedAt: Date.now()
      })
      this.ctx.emitLibraryChanged('qq')
      return {
        status: 'confirmed',
        message: 'QQ音乐登录成功',
        profile
      }
    }
    return { status: 'error', message: msg || '扫码失败，建议使用内置官方窗口登录' }
  }

  async openWebLoginFallback(): Promise<AuthStatus> {
    const captured = await openWebLoginWindow({
      source: 'qq',
      title: 'QQ音乐登录（支持 QQ / 微信扫码）',
      url: 'https://y.qq.com/',
      cookieDomains: ['y.qq.com', '.y.qq.com', '.qq.com'],
      isAuthenticated: (map) => Boolean(map.get('qqmusic_key') || map.get('qm_keyst')),
      parent: this.ctx.getMainWindow()
    })
    const profile = await this.fetchProfile(captured.cookieHeader)
    const now = Date.now()
    this.ctx.vault.set({
      source: 'qq',
      cookie: captured.cookieHeader,
      profile,
      loginMethod: 'web-fallback',
      updatedAt: now
    })
    this.ctx.emitLibraryChanged('qq')
    return {
      source: 'qq',
      loggedIn: true,
      profile,
      loginMethod: 'web-fallback',
      updatedAt: now
    }
  }

  async logout(): Promise<void> {
    this.likedTrackIds.clear()
    this.collectedAlbumIds.clear()
    this.likedPlaylistId = null
    this.likedLoadedAt = 0
    this.lastAliveCheckAt = 0
    this.lastAliveState = 'unknown'
    this.ctx.vault.delete('qq')
    this.ctx.emitLibraryChanged('qq')
  }

  async getPlaylists(allowRefreshRetry = true): Promise<Playlist[]> {
    await this.ensureFreshSession(false).catch(() => false)
    const { uin, euin, gtk, authst, loginType, cookie } = this.getAuthMeta()
    if (!cookie || (uin === '0' && !euin)) return []

    const playlists: Playlist[] = []
    const seenIds = new Set<string>()
    let sawAuthError = false

    // 1. Try classic profile homepage with exact uin, falling back to euin if needed
    for (const idParam of [uin, euin].filter((x) => x && x !== '0')) {
      try {
        const res = await fetch(
          `https://c.y.qq.com/rsc/fcgi-bin/fcg_get_profile_homepage.fcg?format=json&inCharset=utf8&outCharset=utf-8&cid=205360838&userid=${encodeURIComponent(idParam)}&reqfrom=1&g_tk=${gtk}`,
          {
            headers: { Referer: 'https://y.qq.com/', 'User-Agent': QQ_UA, Cookie: cookie }
          }
        )
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const json = (await res.json()) as any
        if (this.isAuthExpiredResponse(json)) sawAuthError = true

        const mymusic = json?.data?.mymusic ?? []
        if (Array.isArray(mymusic) && mymusic[0]?.id) {
          const likedId = String(mymusic[0].id)
          this.likedPlaylistId = likedId
          if (!seenIds.has(likedId)) {
            seenIds.add(likedId)
            playlists.push({
              id: likedId,
              source: 'qq',
              title: String(mymusic[0].title ?? '我喜欢'),
              creator: json?.data?.creator?.nick ?? '我的收藏',
              coverUrl: LIKED_PLAYLIST_COVER_URL,
              trackCount: Number(mymusic[0].num0 ?? 0),
              isLikedPlaylist: true,
              canEdit: true,
              extra: { dirId: '201' }
            })
          }
        }

        const mydiss = json?.data?.mydiss?.list ?? []
        if (Array.isArray(mydiss)) {
          for (const d of mydiss) {
            const pid = String(d.dissid ?? '')
            if (!pid || seenIds.has(pid)) continue
            seenIds.add(pid)
            const rawDirId = d.dirid ?? d.dirId
            playlists.push({
              id: pid,
              source: 'qq',
              title: String(d.title ?? '未命名歌单'),
              creator: json?.data?.creator?.nick ?? '',
              coverUrl: d.picurl ? String(d.picurl).replace(/^http:/, 'https:') : undefined,
              trackCount: Number(d.subtitle?.match(/\d+/)?.[0] ?? 0),
              canEdit: true,
              extra:
                rawDirId !== undefined && rawDirId !== null ? { dirId: String(rawDirId) } : undefined
            })
          }
        }
        if (playlists.length > 0) return playlists
      } catch {
        // try next
      }
    }

    // 2. Modern musicu.fcg fallback (works seamlessly with WeChat 64-bit wxuin & W_X_ musickey!)
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const mu = (await this.postMusicu({
        comm: {
          ct: 24,
          cv: 47474,
          uin,
          authst,
          tmeLoginType: loginType,
          tmeAppID: 'qqmusic',
          format: 'json'
        },
        created: {
          module: 'music.musicasset.PlaylistBaseRead',
          method: 'GetPlaylistByUin',
          param: { uin: BIG_UIN_SENTINEL }
        }
      })) as any
      if (this.isAuthExpiredResponse(mu)) sawAuthError = true
      const vList =
        mu?.created?.data?.v_playlist ??
        mu?.created?.data?.list ??
        mu?.created?.data?.disslist ??
        []
      if (Array.isArray(vList)) {
        for (const d of vList) {
          const dirId = Number(d.dirId ?? d.dirid ?? 0)
          const pid = String(d.tid ?? d.dissid ?? d.id ?? '')
          if (!pid || pid === '0' || seenIds.has(pid)) continue
          seenIds.add(pid)
          const isLiked = dirId === 201 || String(d.dirName ?? d.title ?? '').includes('我喜欢')
          if (isLiked) this.likedPlaylistId = pid
          playlists.push({
            id: pid,
            source: 'qq',
            title: isLiked ? '我喜欢' : String(d.dirName ?? d.title ?? '未命名歌单'),
            creator: String(d.creator ?? ''),
            coverUrl: isLiked
              ? LIKED_PLAYLIST_COVER_URL
              : d.picUrl || d.picurl
                ? String(d.picUrl || d.picurl).replace(/^http:/, 'https:')
                : undefined,
            trackCount: Number(d.songNum ?? d.song_num ?? d.num ?? 0),
            isLikedPlaylist: isLiked,
            canEdit: true,
            extra: dirId > 0 ? { dirId: String(dirId) } : undefined
          })
        }
        playlists.sort((a, b) => Number(Boolean(b.isLikedPlaylist)) - Number(Boolean(a.isLikedPlaylist)))
      }
    } catch {
      // ignore
    }

    if (playlists.length === 0 && allowRefreshRetry) {
      const refreshed = await this.ensureFreshSession(true).catch(() => false)
      if (refreshed) {
        return this.getPlaylists(false)
      }
      if (sawAuthError) {
        // Signal silent refresh attempt exhausted
      }
    }

    return playlists
  }

  async getAlbumShelf(allowRefreshRetry = true): Promise<AlbumShelfResult> {
    await this.ensureFreshSession(false).catch(() => false)
    const { cookie, uin, authst, loginType } = this.getAuthMeta()
    if (!cookie || uin === '0') {
      return {
        source: 'qq',
        visibleAlbums: [],
        hiddenAlbums: [],
        totalCount: 0,
        maxDefaultCount: 30
      }
    }

    const playCountMap = new Map<string, number>(this.ctx.db.getPlayCountMap('qq'))
    const collectedAlbums: Album[] = []
    const likedTracks: Track[] = []
    let sawAuthError = false

    // 1. Fetch cloud play counts / listening history + explicitly collected albums in parallel
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const res = (await this.postMusicu({
        comm: { ct: 24, cv: 47474, uin, authst, tmeLoginType: loginType, format: 'json' },
        favAlbums: {
          module: 'music.musicasset.AlbumFavRead',
          method: 'GetAlbumFavInfo',
          param: { start: 0, size: 120, uin: BIG_UIN_SENTINEL }
        },
        recentPlays: {
          module: 'music.musicasset.PlayRecentlyRead',
          method: 'GetPlayRecentlyInfo',
          param: { requestCnt: 2500, type: 2, updateTime: 0, lastTime: 0 }
        }
      })) as any

      if (this.isAuthExpiredResponse(res) && allowRefreshRetry) {
        sawAuthError = true
        const refreshed = await this.ensureFreshSession(true).catch(() => false)
        if (refreshed) {
          return this.getAlbumShelf(false)
        }
      }

      const albumList = res?.favAlbums?.data?.v_list ?? []
      if (Array.isArray(albumList)) {
        this.collectedAlbumIds.clear()
        for (const a of albumList) {
          const albId = String(a.album_mid ?? a.album_id)
          if (albId) this.collectedAlbumIds.add(albId)
          collectedAlbums.push({
            id: albId,
            source: 'qq',
            title: String(a.album_name ?? '未知专辑'),
            artist: String(a.singer_name ?? '未知艺术家'),
            coverUrl: qqCoverUrl(a.album_mid),
            year: extractQQYear(a),
            trackCount: Number(a.song_num ?? 0),
            totalPlayCount: 0,
            collectedTrackCount: 0,
            isExplicitlyCollected: true
          })
        }
      }

      const recentList =
        res?.recentPlays?.data?.data?.songList ??
        res?.recentPlays?.data?.songList ??
        res?.recentPlays?.data?.list ??
        res?.recentPlays?.data?.vec_info ??
        []
      if (Array.isArray(recentList)) {
        for (let i = 0; i < recentList.length; i++) {
          const item = recentList[i]
          const trackObj = item?.track ?? item?.songInfo ?? item?.song ?? item
          const mid = String(trackObj?.mid ?? trackObj?.songmid ?? item?.mid ?? '')
          const sid = String(trackObj?.id ?? trackObj?.songid ?? item?.id ?? '')
          const rawCnt = Number(
            item?.listenCnt ??
              item?.listen_cnt ??
              item?.playCount ??
              item?.play_cnt ??
              item?.playcount ??
              item?.cnt ??
              0
          )
          // Use exact cloud listenCnt when returned, otherwise minimum 1 for recently played tracks
          const cloudCnt = rawCnt > 0 ? rawCnt : 1
          if (mid) {
            playCountMap.set(mid, (playCountMap.get(mid) ?? 0) + cloudCnt)
          }
          if (sid && sid !== mid) {
            playCountMap.set(sid, (playCountMap.get(sid) ?? 0) + cloudCnt)
          }
        }
      }
    } catch {
      // continue with liked tracks & local counts
    }

    // 2. Fetch liked playlist songs
    try {
      const playlists = await this.getPlaylists()
      const liked = playlists.find((p) => p.isLikedPlaylist) ?? playlists[0]
      if (liked) {
        this.likedPlaylistId = liked.id
        const list = await this.getPlaylistTracks(liked.id)
        this.likedTrackIds.clear()
        for (const t of list) {
          t.liked = true
          this.recordLikedTrack(t, true)
        }
        this.likedLoadedAt = Date.now()
        likedTracks.push(...list)
      }
    } catch {
      // ignore
    }

    if (collectedAlbums.length === 0 && likedTracks.length === 0 && allowRefreshRetry && !sawAuthError) {
      const refreshed = await this.ensureFreshSession(true).catch(() => false)
      if (refreshed) {
        return this.getAlbumShelf(false)
      }
    }

    return buildRankedAlbumShelf({
      source: 'qq',
      collectedAlbums,
      likedTracks,
      playCountMap
    })
  }

  async getPlaylistTracks(playlistId: string): Promise<Track[]> {
    const { cookie, gtk, uin, authst, loginType } = this.getAuthMeta()
    const localCounts = this.ctx.db.getPlayCountMap('qq')

    // Prefer modern musicu uniform_get_Dissinfo (returns exact time_public year & file.media_mid)
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const mRes = (await this.postMusicu({
        comm: { ct: 24, cv: 4747474, uin, authst, tmeLoginType: loginType, format: 'json' },
        diss: {
          module: 'music.srfDissInfo.aiDissInfo',
          method: 'uniform_get_Dissinfo',
          param: {
            disstid: Number(playlistId) || 0,
            enc_host_uin: '',
            tag: 1,
            userinfo: 1,
            song_begin: 0,
            song_num: 1000,
            onlysonglist: 0,
            orderlist: true
          }
        }
      })) as any
      const list = mRes?.diss?.data?.songlist ?? []
      if (Array.isArray(list) && list.length > 0) {
        const isLikedList = Boolean(this.likedPlaylistId && playlistId === this.likedPlaylistId)
        if (!isLikedList) await this.ensureLikedCache()
        return list.map((s) => {
          const t = mapQQTrack(s)
          t.playCount = localCounts.get(t.id) ?? 0
          t.liked = isLikedList ? true : this.isTrackLiked(t)
          return t
        })
      }
    } catch {
      // fallback to legacy c.y.qq.com endpoint
    }

    try {
      const res = await fetch(
        `https://c.y.qq.com/qzone/fcg-bin/fcg_ucc_getcdinfo_byids_cp.fcg?type=1&json=1&utf8=1&onlysong=0&disstid=${encodeURIComponent(playlistId)}&format=json&g_tk=${gtk}`,
        {
          headers: { Referer: 'https://y.qq.com/', 'User-Agent': QQ_UA, Cookie: cookie }
        }
      )
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const json = (await res.json()) as any
      const songlist = json?.cdlist?.[0]?.songlist ?? []
      if (!Array.isArray(songlist)) return []
      const isLikedList = Boolean(this.likedPlaylistId && playlistId === this.likedPlaylistId)
      if (!isLikedList) await this.ensureLikedCache()
      return songlist.map((s) => {
        const t = mapQQTrack(s)
        t.playCount = localCounts.get(t.id) ?? 0
        t.liked = isLikedList ? true : this.isTrackLiked(t)
        return t
      })
    } catch {
      return []
    }
  }

  async getAlbumDetail(albumId: string, hintAlbum?: Album): Promise<Album | null> {
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const res = (await this.postMusicu({
        comm: { ct: 24, cv: 0 },
        albumInfo: {
          module: 'music.musichallAlbum.AlbumInfoServer',
          method: 'GetAlbumDetail',
          param: { albumMid: albumId }
        },
        songList: {
          module: 'music.musichallAlbum.AlbumSongList',
          method: 'GetAlbumSongList',
          param: { albumMid: albumId, begin: 0, num: 100, order: 2 }
        }
      })) as any

      const basic = res?.albumInfo?.data?.basicInfo
      const songItems = res?.songList?.data?.songList ?? []
      await this.ensureLikedCache()
      const localCounts = this.ctx.db.getPlayCountMap('qq')
      const tracks: Track[] = Array.isArray(songItems)
        ? songItems.map((entry: { songInfo?: unknown }) => {
            const t = mapQQTrack(entry.songInfo ?? entry)
            t.playCount = localCounts.get(t.id) ?? 0
            t.liked = this.isTrackLiked(t)
            return t
          })
        : []

      return {
        id: albumId,
        source: 'qq',
        title: String(basic?.albumName ?? hintAlbum?.title ?? '未知专辑'),
        artist: String(
          res?.albumInfo?.data?.singer?.singerList?.map((s: { name?: string }) => s.name).join(' / ') ||
            hintAlbum?.artist ||
            '未知艺术家'
        ),
        coverUrl: qqCoverUrl(albumId) ?? hintAlbum?.coverUrl,
        year: basic?.publishDate ? Number(String(basic.publishDate).slice(0, 4)) || undefined : hintAlbum?.year,
        genre: basic?.genre ? String(basic.genre) : hintAlbum?.genre,
        trackCount: tracks.length || hintAlbum?.trackCount || 0,
        totalPlayCount: hintAlbum?.totalPlayCount ?? tracks.reduce((s, t) => s + (t.playCount ?? 0), 0),
        collectedTrackCount: tracks.filter((t) => t.liked).length,
        isExplicitlyCollected:
          this.collectedAlbumIds.has(albumId) || Boolean(hintAlbum?.isExplicitlyCollected),
        tracks
      }
    } catch {
      return hintAlbum ?? null
    }
  }

  async search(keyword: string): Promise<SearchResult> {
    const q = keyword.trim()
    if (!q) return { source: 'qq', keyword, albums: [], tracks: [], artists: [], playlists: [] }

    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const res = (await this.postMusicu({
        comm: { ct: 24, cv: 0 },
        songSearch: {
          module: 'music.search.SearchCgiService',
          method: 'DoSearchForQQMusicDesktop',
          param: { query: q, page_num: 1, num_per_page: 25, search_type: 0 }
        },
        albumSearch: {
          module: 'music.search.SearchCgiService',
          method: 'DoSearchForQQMusicDesktop',
          param: { query: q, page_num: 1, num_per_page: 20, search_type: 2 }
        },
        artistSearch: {
          module: 'music.search.SearchCgiService',
          method: 'DoSearchForQQMusicDesktop',
          param: { query: q, page_num: 1, num_per_page: 20, search_type: 9 }
        }
      })) as any

      const rawSongs = res?.songSearch?.data?.body?.song?.list ?? []
      const rawAlbums = res?.albumSearch?.data?.body?.album?.list ?? []
      const rawSingers = res?.artistSearch?.data?.body?.singer?.list ?? []

      await this.ensureLikedCache()
      const tracks: Track[] = Array.isArray(rawSongs)
        ? rawSongs.map((raw) => {
            const t = mapQQTrack(raw)
            t.liked = this.isTrackLiked(t)
            return t
          })
        : []
      const albums: Album[] = Array.isArray(rawAlbums)
        ? rawAlbums.map((a) => ({
            id: String(a.albumMID ?? a.albumID),
            source: 'qq' as const,
            title: String(a.albumName ?? '未知专辑'),
            artist: String(a.singerName ?? '未知艺术家'),
            coverUrl: qqCoverUrl(a.albumMID),
            year: a.publicTime ? Number(String(a.publicTime).slice(0, 4)) || undefined : undefined,
            trackCount: Number(a.song_count ?? 0),
            totalPlayCount: 0,
            collectedTrackCount: 0
          }))
        : []

      const artists: ArtistSummary[] = Array.isArray(rawSingers)
        ? rawSingers
            .map((s) => {
              const mid = String(s.singerMID ?? s.singer_mid ?? s.singerID ?? '')
              const name = String(s.singerName ?? s.singer_name ?? '').trim()
              const rawPic = String(s.singerPic ?? s.singer_pic ?? '').replace(/^http:/, 'https:')
              const avatarUrl =
                rawPic ||
                (mid ? `https://y.qq.com/music/photo_new/T001R500x500M000${mid}.jpg` : undefined)
              return {
                id: mid || name,
                source: 'qq' as const,
                name,
                avatarUrl,
                albumCount: Number(s.albumNum ?? s.album_num ?? 0) || undefined,
                trackCount: Number(s.songNum ?? s.song_num ?? 0) || undefined
              }
            })
            .filter((a) => Boolean(a.name))
        : []

      return { source: 'qq', keyword: q, albums, tracks, artists, playlists: [] }
    } catch {
      return { source: 'qq', keyword: q, albums: [], tracks: [], artists: [], playlists: [] }
    }
  }

  async getArtistDetail(artistName: string, hintId?: string): Promise<ArtistDetail | null> {
    const cleanName = artistName.trim()
    if (!cleanName) return null

    try {
      let singerMid = hintId?.trim() || ''
      const normTarget = cleanName.toLowerCase()

      if (!singerMid) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const searchRes = (await this.postMusicu({
          singerSearch: {
            module: 'music.search.SearchCgiService',
            method: 'DoSearchForQQMusicDesktop',
            param: { query: cleanName, page_num: 1, num_per_page: 8, search_type: 9 }
          },
          songSearch: {
            module: 'music.search.SearchCgiService',
            method: 'DoSearchForQQMusicDesktop',
            param: { query: cleanName, page_num: 1, num_per_page: 10, search_type: 0 }
          }
        })) as any

        const singerHits = searchRes?.singerSearch?.data?.body?.singer?.list ?? []
        if (Array.isArray(singerHits) && singerHits.length > 0) {
          const exact = singerHits.find(
            (s: { singerName?: string }) => String(s.singerName ?? '').trim().toLowerCase() === normTarget
          )
          const picked = exact ?? singerHits[0]
          singerMid = String(picked?.singerMID ?? picked?.singerMid ?? '')
        }

        if (!singerMid) {
          const songHits = searchRes?.songSearch?.data?.body?.song?.list ?? []
          for (const song of songHits) {
            for (const sg of song?.singer ?? []) {
              const nm = String(sg?.name ?? '').trim().toLowerCase()
              if (nm === normTarget || nm.includes(normTarget) || normTarget.includes(nm)) {
                if (sg?.mid) {
                  singerMid = String(sg.mid)
                  break
                }
              }
            }
            if (singerMid) break
          }
        }
      }

      if (!singerMid) {
        const fb = await this.search(cleanName)
        return {
          id: `qq-artist-${cleanName}`,
          source: 'qq',
          name: cleanName,
          avatarUrl: fb.tracks[0]?.coverUrl ?? fb.albums[0]?.coverUrl,
          bio: '暂无更多歌手详细介绍。',
          hotTracks: fb.tracks.slice(0, 30),
          albums: fb.albums.sort((a, b) => (b.year ?? 0) - (a.year ?? 0))
        }
      }

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const res = (await this.postMusicu({
        singerInfo: {
          module: 'music.musichallSinger.SingerInfoInter',
          method: 'GetSingerDetail',
          param: {
            singer_mids: [singerMid],
            pic: 1,
            group_singer: 1,
            wiki_singer: 1,
            ex_singer: 1
          }
        },
        songList: {
          module: 'music.musichallSong.SongListInter',
          method: 'GetSingerSongList',
          param: { singerMid, begin: 0, num: 30, order: 1 }
        },
        albumList: {
          module: 'music.musichallAlbum.AlbumListServer',
          method: 'GetAlbumList',
          param: { singerMid, order: 0, begin: 0, num: 50 }
        }
      })) as any

      const info = res?.singerInfo?.data?.singer_list?.[0]
      const resolvedName = String(info?.basic_info?.name || cleanName)
      const rawPic = String(info?.pic?.pic || '')
      const avatarUrl = rawPic
        ? rawPic.replace(/^http:/, 'https:').replace(/T001R\d+x\d+M000/, 'T001R500x500M000')
        : `https://y.gtimg.cn/music/photo_new/T001R500x500M000${singerMid}.jpg`
      const bio = String(info?.ex_info?.desc || '').trim() || '暂无更多歌手详细介绍。'

      await this.ensureLikedCache()
      const rawSongs = res?.songList?.data?.songList ?? []
      const hotTracks: Track[] = Array.isArray(rawSongs)
        ? rawSongs
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            .map((entry: any) => {
              const t = mapQQTrack(entry?.songInfo ?? entry)
              t.liked = this.isTrackLiked(t)
              return t
            })
            .filter((t) => Boolean(t.id && t.title))
        : []

      const rawAlbums = res?.albumList?.data?.albumList ?? []
      const albums: Album[] = Array.isArray(rawAlbums)
        ? rawAlbums
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            .map((a: any) => {
              const albMid = String(a.albumMid ?? a.albumMID ?? '')
              const pubDate = String(a.publishDate ?? a.publicTime ?? '').trim()
              const year = pubDate ? Number(pubDate.slice(0, 4)) || undefined : undefined
              return {
                id: albMid || String(a.albumID ?? ''),
                source: 'qq' as const,
                title: String(a.albumName ?? '未知专辑'),
                artist: String(a.singerName || resolvedName),
                coverUrl: qqCoverUrl(albMid),
                year,
                releaseDate: pubDate || undefined,
                genre: a.albumType ? String(a.albumType) : undefined,
                trackCount: Number(a.totalNum ?? a.song_count ?? 0),
                totalPlayCount: 0,
                collectedTrackCount: 0
              }
            })
            .filter((a) => Boolean(a.id && a.title))
            .sort((a, b) => {
              const da = a.releaseDate || `${a.year ?? 0}-00-00`
              const db = b.releaseDate || `${b.year ?? 0}-00-00`
              return db.localeCompare(da)
            })
        : []

      return {
        id: singerMid,
        source: 'qq',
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

  async resolveStreamUrl(track: Track, requestedQuality: AudioQuality): Promise<StreamResolution> {
    const { uin, authst, loginType, cookie } = this.getAuthMeta()
    const songmid = track.extra?.songmid || track.id
    const fileInfo = await this.fetchSongFileInfo(songmid, track.extra?.mediaMid || songmid)
    const mediaMid = fileInfo?.mediaMid || track.extra?.mediaMid || songmid

    // Filter cascade by formats that actually exist on QQ's servers when fileInfo is known
    const fullCascade = QQ_QUALITY_CASCADE[requestedQuality]
    const candidates = fileInfo
      ? fullCascade.filter((c) => fileInfo[c.sizeKey] > 0)
      : fullCascade
    const activeCascade = candidates.length > 0 ? candidates : fullCascade

    const filenames = activeCascade.map((c) => `${c.prefix}${mediaMid}${c.ext}`)
    const guid = String(Math.floor(1000000000 + Math.random() * 8999999999))
    const streamHeaders: Record<string, string> = {
      Referer: 'https://y.qq.com/',
      'User-Agent': QQ_UA,
      ...(cookie ? { Cookie: cookie } : {})
    }

    // Batch-fetch vkeys for all viable qualities + a default server-chosen fallback in one RPC
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const res = (await this.postMusicu({
        comm: {
          ct: 24,
          cv: 0,
          uin: uin || '0',
          authst,
          tmeLoginType: loginType,
          format: 'json'
        },
        req: {
          module: 'vkey.GetVkeyServer',
          method: 'CgiGetVkey',
          param: {
            guid,
            songmid: filenames.map(() => songmid),
            songtype: filenames.map(() => 0),
            uin: uin || '0',
            loginflag: 1,
            platform: '20',
            filename: filenames
          }
        },
        fallbackReq: {
          module: 'vkey.GetVkeyServer',
          method: 'CgiGetVkey',
          param: {
            guid,
            songmid: [songmid],
            songtype: [0],
            uin: uin || '0',
            loginflag: 1,
            platform: '20'
          }
        }
      })) as any

      const rawSips: string[] = [
        ...(Array.isArray(res?.req?.data?.sip) ? res.req.data.sip : []),
        ...(Array.isArray(res?.fallbackReq?.data?.sip) ? res.fallbackReq.data.sip : []),
        'http://isure.stream.qqmusic.qq.com/',
        'https://ws.stream.qqmusic.qq.com/'
      ].filter(Boolean)
      const sips = Array.from(new Set(rawSips))

      const buildMirrorUrls = (purl: string): string[] => {
        if (/^https?:\/\//i.test(purl)) return [purl]
        return sips.map((sip) => `${sip.endsWith('/') ? sip : `${sip}/`}${purl.replace(/^\/+/, '')}`)
      }

      const midurlinfo: Array<{ purl?: string; filename?: string }> = res?.req?.data?.midurlinfo ?? []
      for (let i = 0; i < activeCascade.length; i++) {
        const info = midurlinfo[i]
        if (!info?.purl) continue
        const candidate = activeCascade[i]
        const probed = await streamProxy.probeAndRegister(buildMirrorUrls(info.purl), {
          headers: streamHeaders,
          fallbackMime: extToAudioMime(candidate.ext)
        })
        if (probed) {
          const downgraded = candidate.quality !== requestedQuality
          return {
            url: probed.proxyUrl,
            actualQuality: candidate.quality,
            requestedQuality,
            format: candidate.ext.slice(1),
            notice: downgraded
              ? `该曲目暂不支持 ${requestedQuality.toUpperCase()}，已自动回退至 ${candidate.quality.toUpperCase()}`
              : undefined
          }
        }
      }

      // Final fallback: server-selected default purl (handles M4A / preview / legacy IDs)
      const fbInfo = res?.fallbackReq?.data?.midurlinfo?.[0]
      if (fbInfo?.purl) {
        const extMatch = /\.([a-z0-9]+)(?:\?|$)/i.exec(fbInfo.purl)
        const ext = extMatch?.[1] ?? 'm4a'
        const probed = await streamProxy.probeAndRegister(buildMirrorUrls(fbInfo.purl), {
          headers: streamHeaders,
          fallbackMime: extToAudioMime(ext)
        })
        if (probed) {
          return {
            url: probed.proxyUrl,
            actualQuality: 'standard',
            requestedQuality,
            format: ext,
            notice:
              requestedQuality !== 'standard'
                ? '已自动回退至该曲目可用的标准音质播放'
                : undefined
          }
        }
      }
    } catch {
      // fall through to clear error message
    }

    throw new Error('该 QQ音乐 曲目暂无法获取可播放音频流（可能需要绿钻/对应数字专辑权限，或尝试重新登录）')
  }

  async toggleLikeTrack(track: Track, targetLiked: boolean): Promise<LikeSyncResult> {
    const { cookie, uin, gtk, authst, loginType } = this.getAuthMeta()
    if (!cookie || uin === '0') {
      return { ok: false, liked: !targetLiked, synced: false, message: '请先登录 QQ音乐账号' }
    }

    // Ensure we know the user's real "我喜欢" playlist tid (disstid) before writing
    if (!this.likedPlaylistId) {
      await this.ensureLikedCache()
    }
    const likedTid = Number(this.likedPlaylistId) || 0

    const songmid = track.extra?.songmid || track.id
    let numSongId = Number(track.extra?.songId || 0)
    let rawSongType = Number(track.extra?.songType ?? 0)

    if (!numSongId && songmid) {
      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const detail = (await this.postMusicu({
          comm: { ct: 24, cv: 0 },
          detail: {
            module: 'music.pf_song_detail_svr',
            method: 'get_song_detail_yqq',
            param: { song_mid: songmid, song_type: 0 }
          }
        })) as any
        numSongId = Number(detail?.detail?.data?.track_info?.id ?? 0)
        if (detail?.detail?.data?.track_info?.type !== undefined) {
          rawSongType = Number(detail.detail.data.track_info.type)
        }
      } catch {
        // continue with fallback
      }
    }

    const writeSongType = toSonglistWriteType(rawSongType)

    const commCandidates: Array<Record<string, string>> = [
      {
        ct: '11',
        cv: '13020508',
        v: '13020508',
        tmeAppID: 'qqmusic',
        qq: uin,
        uin,
        authst,
        tmeLoginType: String(loginType),
        g_tk: String(gtk),
        format: 'json'
      },
      {
        ct: '24',
        cv: '4747474',
        platform: 'yqq.json',
        uin,
        authst,
        tmeLoginType: String(loginType),
        g_tk: String(gtk),
        format: 'json'
      }
    ]

    const finishSuccess = (): LikeSyncResult => {
      this.recordLikedTrack(
        {
          ...track,
          extra: {
            ...track.extra,
            songId: numSongId ? String(numSongId) : (track.extra?.songId ?? ''),
            songmid,
            songType: String(rawSongType)
          }
        },
        targetLiked
      )
      // Force next playlist reload to fetch fresh cloud "我喜欢" list
      this.likedLoadedAt = Date.now()
      return {
        ok: true,
        liked: targetLiked,
        synced: true,
        message: targetLiked ? '已喜欢并同步到 QQ音乐「我喜欢」' : '已取消喜欢并同步到 QQ音乐'
      }
    }

    let lastCode: number | string | undefined
    let lastMsg = ''

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const isPlaylistWriteOk = (resp: any): boolean => {
      if (!resp || resp.code !== 0) return false
      const d = resp.data
      if (!d) return false
      if (typeof d.retCode === 'number') return d.retCode === 0
      if (typeof d.code === 'number') return d.code === 0
      return true
    }

    // 1. Primary modern signed QQ Music RPC: music.musicasset.PlaylistDetailWrite (AddSonglist / DelSonglist)
    // Sends dirId=201 ("我喜欢"), real likedTid, bFmtUtf8=true, and zzc signature on musics.fcg!
    if (numSongId > 0) {
      for (const comm of commCandidates) {
        try {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const mRes = (await this.postSignedMusicu({
            comm,
            fav: {
              module: 'music.musicasset.PlaylistDetailWrite',
              method: targetLiked ? 'AddSonglist' : 'DelSonglist',
              param: {
                dirId: 201,
                tid: likedTid,
                bFmtUtf8: true,
                v_songInfo: [{ songId: numSongId, songType: writeSongType }]
              }
            }
          })) as any
          if (isPlaylistWriteOk(mRes?.fav)) return finishSuccess()
          lastCode = mRes?.fav?.data?.retCode ?? mRes?.fav?.code
          lastMsg = String(mRes?.fav?.data?.msg ?? mRes?.fav?.data?.retMsg ?? '')
        } catch {
          // try next comm profile
        }
      }

      // 2. Secondary signed RPC: music.musicasset.SongFavWrite (AddSongFav / DelSongFav)
      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const mRes2 = (await this.postSignedMusicu({
          comm: commCandidates[0],
          fav: {
            module: 'music.musicasset.SongFavWrite',
            method: targetLiked ? 'AddSongFav' : 'DelSongFav',
            param: {
              v_songInfo: [{ songId: numSongId, songType: writeSongType }]
            }
          }
        })) as any
        if (isPlaylistWriteOk(mRes2?.fav)) return finishSuccess()
        if (lastCode === undefined) lastCode = mRes2?.fav?.data?.retCode ?? mRes2?.fav?.code
        if (!lastMsg) lastMsg = String(mRes2?.fav?.data?.msg ?? '')
      } catch {
        // fall through to classic web endpoint
      }
    }

    // 3. Fallback classic QQ Music web dirid=201 ("我喜欢") endpoint (strict code === 0 check!)
    try {
      const url = targetLiked
        ? `https://c.y.qq.com/splcloud/fcgi-bin/fcg_music_add2songdir.fcg?g_tk=${gtk}`
        : `https://c.y.qq.com/qzone/fcg-bin/fcg_music_delbatchsong.fcg?g_tk=${gtk}`
      const body = targetLiked
        ? new URLSearchParams({
            loginUin: uin,
            hostUin: '0',
            format: 'json',
            inCharset: 'utf8',
            outCharset: 'utf-8',
            notice: '0',
            platform: 'yqq.post',
            needNewCode: '0',
            uin,
            midlist: songmid,
            typelist: '13',
            dirid: '201',
            addtype: '',
            formsender: '4',
            source: '153',
            r2: '0',
            r3: '1',
            utf8: '1',
            g_tk: String(gtk)
          })
        : new URLSearchParams({
            loginUin: uin,
            hostUin: '0',
            format: 'json',
            inCharset: 'utf8',
            outCharset: 'utf-8',
            notice: '0',
            platform: 'yqq.post',
            needNewCode: '0',
            uin,
            dirid: '201',
            ids: String(numSongId || songmid),
            source: '103',
            types: '3',
            formsender: '4',
            flag: '2',
            from: '3',
            utf8: '1',
            g_tk: String(gtk)
          })

      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Referer: 'https://y.qq.com/',
          Origin: 'https://y.qq.com',
          'User-Agent': QQ_UA,
          Cookie: cookie
        },
        body: body.toString()
      })
      const text = await res.text()
      const jsonMatch = /\{[\s\S]*\}/.exec(text)
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const parsed = jsonMatch ? (JSON.parse(jsonMatch[0]) as any) : null
      // Strict check: NEVER treat code !== 0 with subcode === 0 as success!
      if (parsed && parsed.code === 0 && (parsed.subcode === undefined || parsed.subcode === 0)) {
        return finishSuccess()
      }
      const errCode = parsed?.code ?? lastCode
      const errMsg = parsed?.msg || lastMsg
      const isAuthExpired =
        errCode === 1000 || errCode === 100001 || errCode === 401 || errCode === 2000
      return {
        ok: false,
        liked: !targetLiked,
        synced: false,
        message: isAuthExpired
          ? 'QQ音乐登录态写入权限不足，请在左下角音源中心重新登录 QQ音乐'
          : errMsg
            ? `QQ音乐云端收藏失败：${errMsg}`
            : `QQ音乐云端收藏未成功 (code: ${String(errCode ?? 'unknown')})`
      }
    } catch {
      return { ok: false, liked: !targetLiked, synced: false, message: '同步 QQ音乐收藏失败，请检查网络' }
    }
  }

  private async resolvePlaylistDirId(playlist: Playlist): Promise<number> {
    if (playlist.isLikedPlaylist) return 201
    const fromExtra = Number(playlist.extra?.dirId || 0)
    if (fromExtra > 0) return fromExtra

    const { cookie, uin, gtk, authst, loginType } = this.getAuthMeta()
    if (!cookie || uin === '0') return 0

    // 1. Try modern music.musicasset.PlaylistBaseRead.GetPlaylistByUin
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const res = (await this.postMusicu({
        comm: { ct: 24, cv: 4747474, uin, authst, tmeLoginType: loginType, format: 'json' },
        list: {
          module: 'music.musicasset.PlaylistBaseRead',
          method: 'GetPlaylistByUin',
          param: { uin: Number(uin) || 0 }
        }
      })) as any
      const vList = res?.list?.data?.v_playlist ?? []
      if (Array.isArray(vList)) {
        const match = vList.find((p: { tid?: string | number }) => String(p.tid) === String(playlist.id))
        const dirId = Number(match?.dirId ?? match?.dirid ?? 0)
        if (dirId > 0) return dirId
      }
    } catch {
      // fallback to classic homepage
    }

    // 2. Fallback: classic homepage mydiss lookup
    try {
      const res = await fetch(
        `https://c.y.qq.com/rsc/fcgi-bin/fcg_get_profile_homepage.fcg?format=json&inCharset=utf8&outCharset=utf-8&cid=205360838&userid=${encodeURIComponent(uin)}&reqfrom=1&g_tk=${gtk}`,
        { headers: { Referer: 'https://y.qq.com/', 'User-Agent': QQ_UA, Cookie: cookie } }
      )
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const json = (await res.json()) as any
      const mydiss = json?.data?.mydiss?.list ?? []
      if (Array.isArray(mydiss)) {
        const match = mydiss.find(
          (d: { dissid?: string | number }) => String(d.dissid) === String(playlist.id)
        )
        const dirId = Number(match?.dirid ?? match?.dirId ?? 0)
        if (dirId > 0) return dirId
      }
    } catch {
      // ignore
    }
    return 0
  }

  async addTrackToPlaylist(playlist: Playlist, track: Track): Promise<PlaylistMutationResult> {
    if (playlist.isLikedPlaylist) {
      const res = await this.toggleLikeTrack(track, true)
      return { ok: res.ok, synced: res.synced, message: res.message }
    }

    const { cookie, uin, gtk, authst, loginType } = this.getAuthMeta()
    if (!cookie || uin === '0') {
      return { ok: false, synced: false, message: '请先登录 QQ音乐账号' }
    }

    const dirId = await this.resolvePlaylistDirId(playlist)
    const tid = Number(playlist.id) || 0
    const songmid = track.extra?.songmid || track.id
    let numSongId = Number(track.extra?.songId || 0)
    let rawSongType = Number(track.extra?.songType ?? 0)

    if (!numSongId && songmid) {
      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const detail = (await this.postMusicu({
          comm: { ct: 24, cv: 0 },
          detail: {
            module: 'music.pf_song_detail_svr',
            method: 'get_song_detail_yqq',
            param: { song_mid: songmid, song_type: 0 }
          }
        })) as any
        numSongId = Number(detail?.detail?.data?.track_info?.id ?? 0)
        if (detail?.detail?.data?.track_info?.type !== undefined) {
          rawSongType = Number(detail.detail.data.track_info.type)
        }
      } catch {
        // continue with fallback
      }
    }

    const writeSongType = toSonglistWriteType(rawSongType)
    const commCandidates: Array<Record<string, string>> = [
      {
        ct: '11',
        cv: '13020508',
        v: '13020508',
        tmeAppID: 'qqmusic',
        qq: uin,
        uin,
        authst,
        tmeLoginType: String(loginType),
        g_tk: String(gtk),
        format: 'json'
      },
      {
        ct: '24',
        cv: '4747474',
        platform: 'yqq.json',
        uin,
        authst,
        tmeLoginType: String(loginType),
        g_tk: String(gtk),
        format: 'json'
      }
    ]

    let lastCode: number | string | undefined
    let lastMsg = ''

    // 1. Primary modern signed QQ Music RPC: music.musicasset.PlaylistDetailWrite.AddSonglist
    if (numSongId > 0 && (dirId > 0 || tid > 0)) {
      for (const comm of commCandidates) {
        try {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const mRes = (await this.postSignedMusicu({
            comm,
            add: {
              module: 'music.musicasset.PlaylistDetailWrite',
              method: 'AddSonglist',
              param: {
                dirId,
                tid,
                bFmtUtf8: true,
                v_songInfo: [{ songId: numSongId, songType: writeSongType }]
              }
            }
          })) as any
          const resp = mRes?.add
          const retCode = resp?.data?.retCode ?? resp?.data?.code ?? resp?.code
          const msg = String(resp?.data?.msg ?? resp?.data?.retMsg ?? '')
          if (resp?.code === 0 && (retCode === 0 || retCode === undefined)) {
            return {
              ok: true,
              synced: true,
              message: `已添加到 QQ音乐歌单「${playlist.title}」`
            }
          }
          if (msg.includes('已存在') || msg.toLowerCase().includes('exist')) {
            return {
              ok: true,
              synced: true,
              alreadyExists: true,
              message: `歌曲已在「${playlist.title}」中`
            }
          }
          lastCode = retCode
          lastMsg = msg
        } catch {
          // try next comm profile
        }
      }
    }

    // 2. Fallback classic QQ Music web endpoint
    if (dirId > 0 && songmid) {
      try {
        const body = new URLSearchParams({
          loginUin: uin,
          hostUin: '0',
          format: 'json',
          inCharset: 'utf8',
          outCharset: 'utf-8',
          notice: '0',
          platform: 'yqq.post',
          needNewCode: '0',
          uin,
          midlist: songmid,
          typelist: '13',
          dirid: String(dirId),
          addtype: '',
          formsender: '4',
          source: '153',
          r2: '0',
          r3: '1',
          utf8: '1',
          g_tk: String(gtk)
        })
        const res = await fetch(`https://c.y.qq.com/splcloud/fcgi-bin/fcg_music_add2songdir.fcg?g_tk=${gtk}`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            Referer: 'https://y.qq.com/',
            Origin: 'https://y.qq.com',
            'User-Agent': QQ_UA,
            Cookie: cookie
          },
          body: body.toString()
        })
        const text = await res.text()
        const jsonMatch = /\{[\s\S]*\}/.exec(text)
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const parsed = jsonMatch ? (JSON.parse(jsonMatch[0]) as any) : null
        if (parsed && parsed.code === 0 && (parsed.subcode === undefined || parsed.subcode === 0)) {
          return {
            ok: true,
            synced: true,
            message: `已添加到 QQ音乐歌单「${playlist.title}」`
          }
        }
        const msg = String(parsed?.msg ?? '')
        if (msg.includes('已存在') || msg.toLowerCase().includes('exist')) {
          return {
            ok: true,
            synced: true,
            alreadyExists: true,
            message: `歌曲已在「${playlist.title}」中`
          }
        }
        lastCode = parsed?.code ?? lastCode
        lastMsg = msg || lastMsg
      } catch {
        // fall through
      }
    }

    const isAuthExpired =
      lastCode === 1000 || lastCode === 100001 || lastCode === 401 || lastCode === 2000
    return {
      ok: false,
      synced: false,
      message: isAuthExpired
        ? 'QQ音乐登录态写入权限不足，请在左下角音源中心重新登录 QQ音乐'
        : lastMsg
          ? `添加到 QQ音乐歌单失败：${lastMsg}`
          : `添加到 QQ音乐歌单未成功 (code: ${String(lastCode ?? 'unknown')})`
    }
  }

  async createPlaylist(title: string): Promise<CreatePlaylistResult> {
    const cleanTitle = title.trim()
    if (!cleanTitle) return { ok: false, message: '请输入歌单名称' }
    const { cookie, uin, gtk, authst, loginType } = this.getAuthMeta()
    if (!cookie || uin === '0') {
      return { ok: false, message: '请先登录 QQ音乐账号' }
    }

    // 1. Try modern signed RPC: music.musicasset.PlaylistBaseWrite.CreatePlaylist
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const mRes = (await this.postSignedMusicu({
        comm: {
          ct: '11',
          cv: '13020508',
          v: '13020508',
          tmeAppID: 'qqmusic',
          qq: uin,
          uin,
          authst,
          tmeLoginType: String(loginType),
          g_tk: String(gtk),
          format: 'json'
        },
        create: {
          module: 'music.musicasset.PlaylistBaseWrite',
          method: 'CreatePlaylist',
          param: {
            dirName: cleanTitle,
            bFmtUtf8: true
          }
        }
      })) as any
      const resp = mRes?.create
      const retCode = resp?.data?.retCode ?? resp?.data?.code ?? resp?.code
      if (resp?.code === 0 && (retCode === 0 || retCode === undefined)) {
        const dirId = resp?.data?.dirId ?? resp?.data?.dirid
        const tid = resp?.data?.tid ?? resp?.data?.dissid
        if (tid) {
          return {
            ok: true,
            playlist: {
              id: String(tid),
              source: 'qq',
              title: cleanTitle,
              trackCount: 0,
              canEdit: true,
              extra: dirId !== undefined ? { dirId: String(dirId) } : undefined
            },
            message: `已创建 QQ音乐歌单「${cleanTitle}」`
          }
        }
        const refreshed = await this.getPlaylists()
        const found = refreshed.find((p) => p.title === cleanTitle && !p.isLikedPlaylist)
        if (found) {
          return { ok: true, playlist: found, message: `已创建 QQ音乐歌单「${cleanTitle}」` }
        }
      }
    } catch {
      // fallback to classic endpoint
    }

    // 2. Fallback classic web endpoint
    try {
      const body = new URLSearchParams({
        loginUin: uin,
        hostUin: '0',
        format: 'json',
        inCharset: 'utf8',
        outCharset: 'utf-8',
        notice: '0',
        platform: 'yqq.post',
        needNewCode: '0',
        uin,
        dir_name: cleanTitle,
        formsender: '4',
        source: '153',
        utf8: '1',
        g_tk: String(gtk)
      })
      const res = await fetch(`https://c.y.qq.com/splcloud/fcgi-bin/create_playlist.fcg?g_tk=${gtk}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Referer: 'https://y.qq.com/',
          Origin: 'https://y.qq.com',
          'User-Agent': QQ_UA,
          Cookie: cookie
        },
        body: body.toString()
      })
      const text = await res.text()
      const jsonMatch = /\{[\s\S]*\}/.exec(text)
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const parsed = jsonMatch ? (JSON.parse(jsonMatch[0]) as any) : null
      if (parsed && parsed.code === 0) {
        const dirId = parsed.dirid ?? parsed.dirId
        const tid = parsed.tid ?? parsed.dissid
        if (tid) {
          return {
            ok: true,
            playlist: {
              id: String(tid),
              source: 'qq',
              title: cleanTitle,
              trackCount: 0,
              canEdit: true,
              extra: dirId !== undefined ? { dirId: String(dirId) } : undefined
            },
            message: `已创建 QQ音乐歌单「${cleanTitle}」`
          }
        }
        const refreshed = await this.getPlaylists()
        const found = refreshed.find((p) => p.title === cleanTitle && !p.isLikedPlaylist)
        return {
          ok: true,
          playlist: found,
          message: `已创建 QQ音乐歌单「${cleanTitle}」`
        }
      }
      return {
        ok: false,
        message: parsed?.msg ? `创建歌单失败：${parsed.msg}` : '创建 QQ音乐歌单失败，请检查登录状态'
      }
    } catch {
      return { ok: false, message: '网络异常，创建 QQ音乐歌单失败' }
    }
  }

  async toggleCollectAlbum(album: Album, targetCollected: boolean): Promise<CollectAlbumResult> {
    const { cookie, uin, authst, loginType } = this.getAuthMeta()
    if (!cookie || uin === '0') {
      return { ok: false, collected: !targetCollected, synced: false, message: '请先登录 QQ音乐账号' }
    }
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const res = (await this.postMusicu({
        comm: { ct: 24, cv: 4747474, uin, authst, tmeLoginType: loginType, format: 'json' },
        fav: {
          module: 'music.musicasset.AlbumFavWrite',
          method: targetCollected ? 'AddAlbumFav' : 'DelAlbumFav',
          param: {
            v_albumMid: [album.id]
          }
        }
      })) as any
      if (res?.fav?.code === 0) {
        if (targetCollected) this.collectedAlbumIds.add(album.id)
        else this.collectedAlbumIds.delete(album.id)
        return {
          ok: true,
          collected: targetCollected,
          synced: true,
          message: targetCollected ? '已收藏专辑并同步到 QQ音乐' : '已取消收藏专辑并同步到 QQ音乐'
        }
      }
      return {
        ok: false,
        collected: !targetCollected,
        synced: false,
        message: 'QQ音乐收藏专辑同步失败，请检查登录状态'
      }
    } catch {
      return { ok: false, collected: !targetCollected, synced: false, message: '网络异常，收藏专辑失败' }
    }
  }

  async getLyrics(track: Track): Promise<LyricResult> {
    const songmid = track.extra?.songmid || track.id
    const songIdNum = Number(track.extra?.songid || 0) || 0
    const cacheKey = `qq-v3::${songmid}`
    const cached = this.ctx.cache.getLyric(cacheKey)
    if (cached) {
      try {
        const parsed = JSON.parse(cached) as { qrc?: string; lrc?: string; trans?: string }
        if (parsed.qrc) {
          const qrcLines = parseQrc(parsed.qrc, parsed.trans)
          if (qrcLines.length >= 2) {
            return { lines: qrcLines, raw: parsed.qrc, source: 'cache' }
          }
        }
        if (parsed.lrc) {
          return { lines: parseLrc(parsed.lrc, parsed.trans), raw: parsed.lrc, source: 'cache' }
        }
      } catch {
        return { lines: parseLrc(cached), raw: cached, source: 'cache' }
      }
    }

    const decodeQrcField = (raw?: string): string => {
      if (!raw || typeof raw !== 'string') return ''
      const trimmed = raw.trim()
      if (!trimmed) return ''
      try {
        const dec = decryptQrc(trimmed)
        if (dec && dec.trim()) return dec
      } catch {
        // fallback to base64 if unencrypted
      }
      try {
        const b64 = Buffer.from(trimmed, 'base64').toString('utf-8')
        if (b64.includes('[')) return b64
      } catch {
        // ignore
      }
      return ''
    }

    let qrcText = ''
    let qrcTrans = ''

    // 1. Prefer QQ Music official GetPlayLyricInfo for millisecond-exact word-by-word QRC lyrics!
    try {
      const qrcRes = await fetch('https://u.y.qq.com/cgi-bin/musicu.fcg', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Referer: 'https://y.qq.com/',
          'User-Agent': QQ_UA,
          Cookie: this.getCookie()
        },
        body: JSON.stringify({
          comm: { ct: 19, cv: 1859, uin: 0 },
          req: {
            module: 'music.musichallSong.PlayLyricInfo',
            method: 'GetPlayLyricInfo',
            param: {
              songMID: songmid,
              songID: songIdNum,
              qrc: 1,
              trans: 1,
              roma: 0,
              crypt: 1
            }
          }
        })
      })
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const qrcJson = (await qrcRes.json()) as any
      const qrcData = qrcJson?.req?.data
      if (qrcData?.lyric) {
        qrcText = decodeQrcField(String(qrcData.lyric))
      }
      if (qrcData?.trans) {
        qrcTrans = decodeQrcField(String(qrcData.trans))
      }
    } catch {
      // fallback to classic fcg_query_lyric_new below
    }

    if (qrcText) {
      const qrcLines = parseQrc(qrcText, qrcTrans)
      if (qrcLines.length >= 2) {
        this.ctx.cache.putLyric(cacheKey, JSON.stringify({ qrc: qrcText, trans: qrcTrans }))
        return { lines: qrcLines, raw: qrcText, source: 'online' }
      }
    }

    // 2. Fallback to standard line-level LRC endpoint
    try {
      const res = await fetch(
        `https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?songmid=${encodeURIComponent(songmid)}&format=json&nobase64=0`,
        {
          headers: { Referer: 'https://y.qq.com/', 'User-Agent': QQ_UA, Cookie: this.getCookie() }
        }
      )
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const json = (await res.json()) as any
      const lrc = json?.lyric ? Buffer.from(String(json.lyric), 'base64').toString('utf-8') : ''
      const trans = json?.trans ? Buffer.from(String(json.trans), 'base64').toString('utf-8') : ''
      if (lrc) {
        this.ctx.cache.putLyric(cacheKey, JSON.stringify({ lrc, trans: trans || qrcTrans }))
        return { lines: parseLrc(lrc, trans || qrcTrans), raw: lrc, source: 'online' }
      }
    } catch {
      // ignore
    }
    return { lines: [], source: 'none' }
  }

  async getExploreFeed(refreshSeed = 0): Promise<ExploreFeed> {
    const dateLabel = getTodayDateLabel()
    const { cookie, uin, gtk, authst, loginType } = this.getAuthMeta()
    if (!cookie || uin === '0') {
      return {
        source: 'qq',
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

    const localRecentRows = this.ctx.db.getRecentPlayCounts('qq', 30)
    const localRecentMap = new Map<string, number>(localRecentRows.map((r) => [r.trackId, r.count]))
    const allLocalCounts = this.ctx.db.getPlayCountMap('qq')
    const cutoffSec = Math.floor((Date.now() - 30 * 24 * 60 * 60 * 1000) / 1000)

    const signedComm = {
      ct: '11',
      cv: '13020508',
      v: '13020508',
      tmeAppID: 'qqmusic',
      qq: uin,
      uin,
      authst,
      tmeLoginType: String(loginType),
      g_tk: String(gtk),
      format: 'json'
    }

    // 1. Fetch official account recommendations directly via signed musics.fcg:
    //    - PlayRecentlyRead (近 30 天听歌记录)
    //    - MbTrackRadioSvr.get_radio_track id=99 (官方「猜你喜欢」)
    //    - TrackRelationServer.GetRadarSong (官方「今日雷达推荐」)
    //    - RecommendFeed.get_recommend_feed (官方首页推荐流，含「每日30首」动态歌单)
    //    - PlaylistSquare.GetRecommendFeed (官方「为你推荐歌单」)
    const [musicuRes, likedTracks] = await Promise.all([
      this.postSignedMusicu({
        comm: signedComm,
        recentPlays: {
          module: 'music.musicasset.PlayRecentlyRead',
          method: 'GetPlayRecentlyInfo',
          param: { requestCnt: 500, type: 2, updateTime: 0, lastTime: 0 }
        },
        guessRadio1: {
          module: 'music.radioProxy.MbTrackRadioSvr',
          method: 'get_radio_track',
          param: { id: 99, num: 15, from: 0, scene: 0, song_ids: [] }
        },
        guessRadio2: {
          module: 'music.radioProxy.MbTrackRadioSvr',
          method: 'get_radio_track',
          param: { id: 99, num: 15, from: 1, scene: 0, song_ids: [] }
        },
        radarRec: {
          module: 'music.recommend.TrackRelationServer',
          method: 'GetRadarSong',
          param: { Page: 1 + (refreshSeed % 3), ReqType: 0, FavSongs: [], EntranceSongs: [] }
        },
        homeFeed: {
          module: 'music.recommend.RecommendFeed',
          method: 'get_recommend_feed',
          param: { direction: 0, page: 1, v_cache: [], v_uniq: [], s_num: 0 }
        },
        recSonglists: {
          module: 'music.playlist.PlaylistSquare',
          method: 'GetRecommendFeed',
          param: { From: (refreshSeed % 3) * 10, Size: 12 }
        }
      }).catch(() => ({})),
      (async () => {
        try {
          const playlists = await this.getPlaylists()
          const liked = playlists.find((p) => p.isLikedPlaylist) ?? playlists[0]
          if (!liked) return [] as Track[]
          this.likedPlaylistId = liked.id
          const list = await this.getPlaylistTracks(liked.id)
          this.likedTrackIds.clear()
          for (const t of list) {
            t.liked = true
            this.recordLikedTrack(t, true)
          }
          this.likedLoadedAt = Date.now()
          return list
        } catch {
          return [] as Track[]
        }
      })()
    ])

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const mRes = musicuRes as any
    const likedMap = new Map<string, Track>()
    for (const t of likedTracks) likedMap.set(t.id, t)

    // Parse 30-day most played tracks (cloud PlayRecentlyRead + local SQLite 30-day plays)
    const rawRecentList =
      mRes?.recentPlays?.data?.data?.songList ??
      mRes?.recentPlays?.data?.songList ??
      mRes?.recentPlays?.data?.list ??
      mRes?.recentPlays?.data?.vec_info ??
      []
    const recentTrackPool: Track[] = []
    const top30Candidates = new Map<string, { track: Track; score: number; count: number }>()

    if (Array.isArray(rawRecentList)) {
      for (let i = 0; i < rawRecentList.length; i++) {
        const item = rawRecentList[i]
        const rawSong = item?.track ?? item?.songInfo ?? item?.song ?? item
        if (!rawSong || (!rawSong.mid && !rawSong.songmid && !rawSong.id && !rawSong.songid)) continue
        const track = mapQQTrack(rawSong)
        if (!track.title || track.title === '未知曲目') continue
        track.liked = this.isTrackLiked(track)
        const playTs = Number(item?.lastTime ?? item?.playTime ?? item?.updateTime ?? item?.time ?? 0)
        const cloudCnt = Number(
          item?.listenCnt ?? item?.listen_cnt ?? item?.playCount ?? item?.play_cnt ?? item?.cnt ?? 0
        )
        const localCnt = localRecentMap.get(track.id) ?? 0
        const combinedCnt = Math.max(cloudCnt, 0) + localCnt
        const within30d = playTs === 0 || playTs >= cutoffSec || localCnt > 0
        track.playCount = combinedCnt > 0 ? combinedCnt : Math.max(1, localCnt)
        recentTrackPool.push(track)

        if (within30d) {
          // Recency tie-breaker when cloud doesn't expose raw listenCnt
          const score = (combinedCnt > 0 ? combinedCnt * 100 : 100) + Math.max(0, 60 - i)
          const existing = top30Candidates.get(track.id)
          if (!existing || score > existing.score) {
            top30Candidates.set(track.id, {
              track,
              score,
              count: track.playCount
            })
          }
        }
      }
    }

    // Merge local 30-day plays for tracks found in liked library
    for (const row of localRecentRows) {
      const existing = top30Candidates.get(row.trackId)
      if (existing) {
        existing.count = Math.max(existing.count, row.count)
        existing.track.playCount = existing.count
        existing.score += row.count * 120
      } else {
        const found = likedMap.get(row.trackId)
        if (found) {
          top30Candidates.set(row.trackId, {
            track: { ...found, playCount: row.count },
            score: row.count * 120 + 50,
            count: row.count
          })
        }
      }
    }

    let top30Days = Array.from(top30Candidates.values())
      .sort((a, b) => b.score - a.score)
      .map((x) => x.track)
      .slice(0, 20)

    if (top30Days.length < 10 && likedTracks.length > 0) {
      const fallbackTop = [...likedTracks]
        .sort((a, b) => (allLocalCounts.get(b.id) ?? 0) - (allLocalCounts.get(a.id) ?? 0))
        .slice(0, 20)
      top30Days = dedupeTracks([...top30Days, ...fallbackTop]).slice(0, 20)
    }

    // Parse official QQ Music "猜你喜欢" (MbTrackRadioSvr.get_radio_track id=99)
    const rawRadioSongs = [
      ...(Array.isArray(mRes?.guessRadio1?.data?.tracks) ? mRes.guessRadio1.data.tracks : []),
      ...(Array.isArray(mRes?.guessRadio2?.data?.tracks) ? mRes.guessRadio2.data.tracks : [])
    ]
    const officialGuessTracks: Track[] = dedupeTracks(
      rawRadioSongs
        .map((s) => {
          const t = mapQQTrack(s)
          t.liked = this.isTrackLiked(t)
          return t
        })
        .filter((t) => t.title && t.title !== '未知曲目')
    )

    // Parse official QQ Music "雷达 / 今日推荐" (TrackRelationServer.GetRadarSong)
    const rawRadar = mRes?.radarRec?.data?.VecSongs ?? []
    const officialRadarTracks: Track[] = Array.isArray(rawRadar)
      ? dedupeTracks(
          rawRadar
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            .map((item: any) => {
              const rawSong = item?.Track ?? item?.track ?? item
              if (!rawSong) return null
              const t = mapQQTrack(rawSong)
              t.liked = this.isTrackLiked(t)
              return t
            })
            .filter((t): t is Track => Boolean(t && t.title && t.title !== '未知曲目'))
        )
      : []

    // Parse official RecommendFeed shelves: locate the real account "每日30首" dynamic playlist ID + recommended playlists
    const feedPlaylists: Playlist[] = []
    let officialDaily30Id = ''
    const feedShelves = mRes?.homeFeed?.data?.v_shelf ?? mRes?.homeFeed?.data?.v_card ?? []
    if (Array.isArray(feedShelves)) {
      for (const shelf of feedShelves) {
        const niches = Array.isArray(shelf?.v_niche) ? shelf.v_niche : [{ v_card: shelf?.v_card ?? [] }]
        for (const niche of niches) {
          const cards = Array.isArray(niche?.v_card) ? niche.v_card : []
          for (const c of cards) {
            const id = String(c?.id ?? c?.content_id ?? c?.m_id ?? c?.jump_info?.id ?? '')
            const title = String(c?.title ?? c?.name ?? c?.cover_title ?? '').trim()
            const subTitle = String(c?.sub_title ?? c?.username ?? '').trim()
            const subtype = Number(c?.subtype ?? c?.sub_type ?? c?.card_type ?? 0)
            const cover = String(c?.cover ?? c?.pic_url ?? '').replace(/^http:/, 'https:')

            if (
              !officialDaily30Id &&
              id &&
              /^\d+$/.test(id) &&
              (subtype === 510 ||
                /每日\s*30|每日推荐|今日推荐/.test(title) ||
                /每日\s*30|每日推荐/.test(subTitle))
            ) {
              officialDaily30Id = id
              continue
            }

            if (id && /^\d+$/.test(id) && title && cover) {
              feedPlaylists.push({
                id,
                source: 'qq',
                title,
                creator: subTitle || 'QQ音乐账号推荐',
                coverUrl: cover,
                trackCount: Number(c?.cnt ?? 0)
              })
            }
          }
        }
      }
    }

    // Parse official PlaylistSquare recommended playlists
    const squareList = mRes?.recSonglists?.data?.List ?? []
    if (Array.isArray(squareList)) {
      for (const item of squareList) {
        const basic = item?.Playlist?.basic
        const id = String(basic?.tid ?? basic?.id ?? '')
        const title = String(basic?.title ?? '').trim()
        const cover = String(basic?.cover?.default_url ?? '').replace(/^http:/, 'https:')
        if (id && /^\d+$/.test(id) && title) {
          feedPlaylists.push({
            id,
            source: 'qq',
            title,
            creator: String(basic?.creator?.nick ?? 'QQ音乐推荐歌单'),
            coverUrl: cover || undefined,
            trackCount: Number(basic?.song_cnt ?? basic?.songnum ?? 0)
          })
        }
      }
    }

    // Fetch the real tracks of the account's official "每日30首" dynamic playlist!
    let officialDaily30Tracks: Track[] = []
    if (officialDaily30Id) {
      try {
        const list = await this.getPlaylistTracks(officialDaily30Id)
        officialDaily30Tracks = dedupeTracks(list)
      } catch {
        // fall through to radar/guess official streams
      }
    }

    // 2. Analyze user's real listening taste profile
    const seedProfile = analyzeTasteProfile([...recentTrackPool, ...likedTracks], allLocalCounts)
    const primaryArtists = seedProfile.topArtists.slice(0, 3)
    const primaryGenres = seedProfile.topGenres.slice(0, 2)

    // 3. Batch-query similar artists, taste-matched fresh tracks, and taste-matched playlists in one fast musicu call
    const discoveredSimilarArtists: string[] = []
    const batchReq: Record<string, unknown> = {
      comm: { ct: 24, cv: 4747474, uin, authst, tmeLoginType: loginType, format: 'json' }
    }

    // Search similar-artist tracks + genre playlists
    const simArtistQueries = seededShuffle(
      seedProfile.similarArtists,
      `${dateLabel}::qq-sim-artists::${refreshSeed}`
    ).slice(0, 4)

    simArtistQueries.forEach((artist, idx) => {
      batchReq[`simTrack_${idx}`] = {
        module: 'music.search.SearchCgiService',
        method: 'DoSearchForQQMusicDesktop',
        param: { query: artist, page_num: 1, num_per_page: 10, search_type: 0 }
      }
    })

    // Also pull fresh catalog songs from top 2 favorite artists (deep cuts not yet liked)
    primaryArtists.slice(0, 2).forEach((artist, idx) => {
      batchReq[`topArt_${idx}`] = {
        module: 'music.search.SearchCgiService',
        method: 'DoSearchForQQMusicDesktop',
        param: { query: artist, page_num: 1 + (refreshSeed % 2), num_per_page: 15, search_type: 0 }
      }
    })

    // Search playlists tailored to user's listening genres & top artists
    const playlistQueries = [
      primaryGenres[0] ? `${primaryGenres[0].split('/')[0].trim()} 精选` : '华语 精选',
      primaryArtists[0] ? `${primaryArtists[0]} 相似` : '宝藏歌单',
      primaryGenres[1] ? `${primaryGenres[1].split('/')[0].trim()} 歌单` : '氛围 R&B'
    ]
    playlistQueries.forEach((q, idx) => {
      batchReq[`pl_${idx}`] = {
        module: 'music.search.SearchCgiService',
        method: 'DoSearchForQQMusicDesktop',
        param: { query: q, page_num: 1 + (refreshSeed % 2), num_per_page: 8, search_type: 3 }
      }
    })

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const batchRes = (await this.postMusicu(batchReq).catch(() => ({}))) as any

    const similarTrackPool: Track[] = []
    const topArtistFreshPool: Track[] = []
    const playlistPool: Playlist[] = [...feedPlaylists]

    for (let i = 0; i < simArtistQueries.length; i++) {
      const list = batchRes?.[`simTrack_${i}`]?.data?.body?.song?.list ?? []
      if (Array.isArray(list)) {
        for (const raw of list.slice(0, 8)) {
          const t = mapQQTrack(raw)
          t.liked = this.isTrackLiked(t)
          if (t.title && t.title !== '未知曲目') {
            similarTrackPool.push(t)
            if (t.artist && !discoveredSimilarArtists.includes(simArtistQueries[i])) {
              discoveredSimilarArtists.push(simArtistQueries[i])
            }
          }
        }
      }
    }

    for (let i = 0; i < Math.min(2, primaryArtists.length); i++) {
      const list = batchRes?.[`topArt_${i}`]?.data?.body?.song?.list ?? []
      if (Array.isArray(list)) {
        for (const raw of list) {
          const t = mapQQTrack(raw)
          t.liked = this.isTrackLiked(t)
          if (t.title && t.title !== '未知曲目') topArtistFreshPool.push(t)
        }
      }
    }

    for (let i = 0; i < playlistQueries.length; i++) {
      const list = batchRes?.[`pl_${i}`]?.data?.body?.songlist?.list ?? []
      if (Array.isArray(list)) {
        for (const p of list) {
          const id = String(p.dissid ?? p.tid ?? p.id ?? '')
          const title = String(p.dissname ?? p.title ?? '').replace(/<[^>]+>/g, '').trim()
          const coverUrl = p.imgurl ? String(p.imgurl).replace(/^http:/, 'https:') : undefined
          if (!id || !title) continue
          playlistPool.push({
            id,
            source: 'qq',
            title,
            creator: String(p.creator?.name ?? p.nickname ?? '精选歌单'),
            coverUrl,
            trackCount: Number(p.song_count ?? p.songnum ?? 0)
          })
        }
      }
    }

    const tasteProfile = analyzeTasteProfile(
      [...recentTrackPool, ...likedTracks],
      allLocalCounts,
      discoveredSimilarArtists
    )

    // 4. Assemble sections:
    //    - 猜你喜欢 (guessYouLike): Directly use official QQ Music MbTrackRadioSvr (id=99) + Radar tracks!
    //    - 每日推荐 30 首 (daily30): Directly use the account's official 每日30首 dynamic playlist tracks!
    const likedKeys = new Set(likedTracks.map(trackDedupKey))
    const freshUnlikedTopArt = topArtistFreshPool.filter((t) => !likedKeys.has(trackDedupKey(t)))
    const freshUnlikedSim = similarTrackPool.filter((t) => !likedKeys.has(trackDedupKey(t)))

    const officialGuessCombined = dedupeTracks([...officialGuessTracks, ...officialRadarTracks])
    const guessYouLike =
      officialGuessCombined.length >= 6
        ? officialGuessCombined.slice(0, 20)
        : dedupeTracks([
            ...officialGuessCombined,
            ...seededShuffle(freshUnlikedTopArt, `${dateLabel}::qq-guess-top::${refreshSeed}`),
            ...seededShuffle(freshUnlikedSim, `${dateLabel}::qq-guess-sim::${refreshSeed}`),
            ...seededShuffle(likedTracks, `${dateLabel}::qq-guess-fb::${refreshSeed}`)
          ]).slice(0, 18)

    const daily30 =
      officialDaily30Tracks.length >= 15
        ? officialDaily30Tracks.slice(0, 30)
        : dedupeTracks([
            ...officialDaily30Tracks,
            ...officialRadarTracks,
            ...officialGuessTracks,
            ...seededShuffle(freshUnlikedSim, `${dateLabel}::qq-daily-s::${refreshSeed}`).slice(0, 12),
            ...seededShuffle(freshUnlikedTopArt, `${dateLabel}::qq-daily-t::${refreshSeed}`).slice(0, 10),
            ...seededShuffle(likedTracks, `${dateLabel}::qq-daily-l::${refreshSeed}`).slice(0, 12)
          ]).slice(0, 30)

    const usedInGuess = new Set(guessYouLike.slice(0, 8).map(trackDedupKey))
    const similarTracks = dedupeTracks(
      [
        ...seededShuffle(freshUnlikedSim, `${dateLabel}::qq-sim::${refreshSeed}`),
        ...seededShuffle(similarTrackPool, `${dateLabel}::qq-sim2::${refreshSeed}`),
        ...seededShuffle(freshUnlikedTopArt, `${dateLabel}::qq-sim3::${refreshSeed}`)
      ],
      usedInGuess
    ).slice(0, 20)

    const seenPlIds = new Set<string>()
    const dedupedFeedPl = feedPlaylists.filter((p) => {
      if (!p.id || seenPlIds.has(p.id)) return false
      seenPlIds.add(p.id)
      return true
    })
    const dedupedSearchPl = seededShuffle(playlistPool, `${dateLabel}::qq-pl::${refreshSeed}`).filter((p) => {
      if (!p.id || seenPlIds.has(p.id)) return false
      seenPlIds.add(p.id)
      return true
    })
    const similarPlaylists = [...dedupedFeedPl, ...dedupedSearchPl].slice(0, 10)

    return {
      source: 'qq',
      generatedAt: Date.now(),
      dateLabel,
      guessYouLike,
      daily30,
      top30Days,
      similarTracks,
      similarPlaylists,
      tasteProfile
    }
  }

  async getGuessYouLikeBatch(excludeSongIds: string[] = []): Promise<Track[]> {
    const { cookie, uin, gtk, authst, loginType } = this.getAuthMeta()
    if (!cookie || uin === '0') return []
    await this.ensureLikedCache()

    const excludeSet = new Set(excludeSongIds)
    const numericHistory = excludeSongIds
      .map((x) => Number(x))
      .filter((n) => Number.isFinite(n) && n > 0)
      .slice(-25)
    const randPage = 1 + Math.floor(Math.random() * 5)

    const signedComm = {
      ct: '11',
      cv: '13020508',
      v: '13020508',
      tmeAppID: 'qqmusic',
      qq: uin,
      uin,
      authst,
      tmeLoginType: String(loginType),
      g_tk: String(gtk),
      format: 'json'
    }

    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const mRes = (await this.postSignedMusicu({
        comm: signedComm,
        guess1: {
          module: 'music.radioProxy.MbTrackRadioSvr',
          method: 'get_radio_track',
          param: { id: 99, num: 12, from: 0, scene: 0, song_ids: numericHistory }
        },
        guess2: {
          module: 'music.radioProxy.MbTrackRadioSvr',
          method: 'get_radio_track',
          param: { id: 99, num: 12, from: 1, scene: 0, song_ids: numericHistory }
        },
        radar: {
          module: 'music.recommend.TrackRelationServer',
          method: 'GetRadarSong',
          param: {
            Page: randPage,
            ReqType: 0,
            FavSongs: [],
            EntranceSongs: numericHistory.slice(-5)
          }
        }
      })) as any

      const rawRadio = [
        ...(Array.isArray(mRes?.guess1?.data?.tracks) ? mRes.guess1.data.tracks : []),
        ...(Array.isArray(mRes?.guess2?.data?.tracks) ? mRes.guess2.data.tracks : [])
      ]
      const rawRadar = Array.isArray(mRes?.radar?.data?.VecSongs)
        ? // eslint-disable-next-line @typescript-eslint/no-explicit-any
          mRes.radar.data.VecSongs.map((item: any) => item?.Track ?? item?.track ?? item)
        : []

      const mapped = [...rawRadio, ...rawRadar]
        .filter(Boolean)
        .map((s) => {
          const t = mapQQTrack(s)
          t.liked = this.isTrackLiked(t)
          return t
        })
        .filter(
          (t) =>
            t.title &&
            t.title !== '未知曲目' &&
            !excludeSet.has(t.id) &&
            !(t.extra?.songId && excludeSet.has(t.extra.songId))
        )

      return dedupeTracks(mapped).slice(0, 14)
    } catch {
      return []
    }
  }

  async resolveTracksByIds(trackIds: string[]): Promise<Map<string, Track>> {
    const result = new Map<string, Track>()
    const uniqueIds = Array.from(new Set(trackIds.map((id) => id.trim()).filter(Boolean)))
    if (uniqueIds.length === 0) return result
    const wanted = new Set(uniqueIds)

    const registerIfWanted = (track: Track): void => {
      if (!track.title || track.title === '未知曲目') return
      if (wanted.has(track.id) && !result.has(track.id)) {
        result.set(track.id, track)
      }
      const sid = track.extra?.songId
      if (sid && wanted.has(sid) && !result.has(sid)) {
        result.set(sid, { ...track, id: sid })
      }
    }

    // 1. Fast bulk lookup: user's recent cloud history (up to 2500 songs) + liked playlist in parallel
    await this.ensureFreshSession(false).catch(() => false)
    const { cookie, uin, authst, loginType } = this.getAuthMeta()
    await Promise.all([
      (async () => {
        if (!cookie || uin === '0') return
        try {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const res = (await this.postMusicu({
            comm: { ct: 24, cv: 47474, uin, authst, tmeLoginType: loginType, format: 'json' },
            recentPlays: {
              module: 'music.musicasset.PlayRecentlyRead',
              method: 'GetPlayRecentlyInfo',
              param: { requestCnt: 2500, type: 2, updateTime: 0, lastTime: 0 }
            }
          })) as any
          const recentList =
            res?.recentPlays?.data?.data?.songList ??
            res?.recentPlays?.data?.songList ??
            res?.recentPlays?.data?.list ??
            res?.recentPlays?.data?.vec_info ??
            []
          if (Array.isArray(recentList)) {
            for (const item of recentList) {
              const rawSong = item?.track ?? item?.songInfo ?? item?.song ?? item
              if (!rawSong || (!rawSong.mid && !rawSong.songmid && !rawSong.id && !rawSong.songid)) continue
              registerIfWanted(mapQQTrack(rawSong))
            }
          }
        } catch {
          // fall through to batched detail lookup
        }
      })(),
      (async () => {
        if (!cookie || uin === '0') return
        try {
          const playlists = await this.getPlaylists()
          const liked = playlists.find((p) => p.isLikedPlaylist) ?? playlists[0]
          if (!liked) return
          const tracks = await this.getPlaylistTracks(liked.id)
          for (const t of tracks) registerIfWanted(t)
        } catch {
          // ignore
        }
      })()
    ])

    // 2. Batch resolve any remaining track IDs via music.pf_song_detail_svr (works even without auth cookie)
    const remaining = uniqueIds.filter((id) => !result.has(id)).slice(0, 1000)
    if (remaining.length > 0) {
      const BATCH_SIZE = 25
      const batches: string[][] = []
      for (let i = 0; i < remaining.length; i += BATCH_SIZE) {
        batches.push(remaining.slice(i, i + BATCH_SIZE))
      }

      const CONCURRENCY = 3
      let cursor = 0
      const workers = Array.from({ length: Math.min(CONCURRENCY, batches.length) }, async () => {
        while (cursor < batches.length) {
          const batch = batches[cursor++]
          const payload: Record<string, unknown> = { comm: { ct: 24, cv: 0 } }
          batch.forEach((rawId, idx) => {
            const isNumeric = /^\d+$/.test(rawId)
            payload[`s_${idx}`] = {
              module: 'music.pf_song_detail_svr',
              method: 'get_song_detail_yqq',
              param: isNumeric
                ? { song_id: Number(rawId), song_type: 0 }
                : { song_mid: rawId, song_type: 0 }
            }
          })
          try {
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const res = (await this.postMusicu(payload)) as any
            batch.forEach((rawId, idx) => {
              const info = res?.[`s_${idx}`]?.data?.track_info
              if (!info) return
              const mapped = mapQQTrack(info)
              if (!mapped.title || mapped.title === '未知曲目') return
              if (!result.has(rawId)) {
                result.set(rawId, { ...mapped, id: rawId })
              }
            })
          } catch {
            // continue other batches
          }
        }
      })
      await Promise.all(workers)
    }

    return result
  }

}
