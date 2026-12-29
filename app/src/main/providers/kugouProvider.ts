import { createHash } from 'crypto'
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
import { buildRankedAlbumShelf } from '../domain/albumAggregator'
import {
  analyzeTasteProfile,
  dedupeTracks,
  getTodayDateLabel,
  seededShuffle,
  trackDedupKey
} from '../domain/exploreTaste'
import { streamProxy } from '../protocol/streamProxy'
import { isKugouAuthExpiredError, KugouApiBridge, type KugouSourceKey } from './kugouApiBridge'
import { fetchLrclibLyrics } from './sharedLyrics'
import type { LikeSyncResult, OnlineMusicProvider, ProviderContext } from './types'

const KUGOU_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36'
const ANONYMOUS_SEARCH_SALT = 'LnT6xpN3khm36zse0QzvmgTZ3waWdRSA'
const KUGOU_MAX_PAGE_SIZE = 100
const KUGOU_PREVIEW_MAX_BYTES = 200 * 1024

const KUGOU_QUALITY_RANK: Record<AudioQuality, number> = {
  standard: 0,
  high: 1,
  lossless: 2,
  hires: 3
}

const KUGOU_INDEXED_QUALITIES: AudioQuality[] = ['standard', 'high', 'lossless', 'hires']

function qualityToKugouParam(q: AudioQuality): string {
  switch (q) {
    case 'hires':
      return 'high'
    case 'lossless':
      return 'flac'
    case 'high':
      return '320'
    default:
      return '128'
  }
}

function qualityFallbacks(q: AudioQuality): AudioQuality[] {
  switch (q) {
    case 'hires':
      return ['hires', 'lossless', 'high', 'standard']
    case 'lossless':
      return ['lossless', 'high', 'standard']
    case 'high':
      return ['high', 'standard']
    default:
      return ['standard']
  }
}

function md5Hex(input: string): string {
  return createHash('md5').update(input).digest('hex')
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function dataOf(raw: any): any {
  return raw?.data ?? raw?.body?.data ?? raw?.body ?? raw
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function listOf(raw: any): any[] {
  const d = dataOf(raw)
  if (Array.isArray(d)) return d
  for (const key of ['info', 'lists', 'songs', 'song_list', 'list', 'data', 'items']) {
    if (Array.isArray(d?.[key])) return d[key]
  }
  return []
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function valueOf(raw: any, ...keys: string[]): any {
  if (!raw || typeof raw !== 'object') return undefined
  for (const k of keys) {
    if (raw[k] !== undefined && raw[k] !== null && raw[k] !== '') return raw[k]
  }
  return undefined
}

function normalizeKugouCover(url?: unknown, size = 400): string | undefined {
  if (typeof url !== 'string' || !url.trim()) return undefined
  const s = url.trim().replace(/\{size\}/g, String(size))
  if (!/^https?:\/\//i.test(s)) return undefined
  return s.replace(/^http:\/\//i, 'https://')
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function coverOf(raw: any, size = 400): string | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const direct = valueOf(
    raw,
    'trans_param_union_cover',
    'union_cover',
    'img',
    'pic',
    'sizable_cover',
    'album_sizable_cover',
    'cover',
    'avatar',
    'user_pic'
  )
  if (typeof direct === 'string') return normalizeKugouCover(direct, size)
  const tpCover = raw?.trans_param?.union_cover
  if (typeof tpCover === 'string') return normalizeKugouCover(tpCover, size)
  const albumCover = raw?.album_info?.sizable_cover ?? raw?.album_info?.cover
  if (typeof albumCover === 'string') return normalizeKugouCover(albumCover, size)
  return undefined
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function audioUrlOf(raw: any): string | undefined {
  if (!raw) return undefined
  if (typeof raw === 'string') {
    const trimmed = raw.trim()
    return /^https?:\/\//i.test(trimmed) ? trimmed : undefined
  }
  if (Array.isArray(raw)) {
    for (const item of raw) {
      const found = audioUrlOf(item)
      if (found) return found
    }
    return undefined
  }
  if (typeof raw === 'object') {
    return audioUrlOf(raw.url ?? raw.play_url ?? raw.playUrl ?? raw.backup_url ?? raw.backupUrl)
  }
  return undefined
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function isKugouEncryptedAudio(url: string, payload?: any): boolean {
  const lower = url.toLowerCase().split('?')[0]
  if (/\.(kgm|kgma|vpr|mflac|mgg|ncm|qmc\d*)$/.test(lower)) return true
  const ext = String(valueOf(payload, 'extName', 'extname', 'ext', 'format') ?? '').toLowerCase()
  if (['kgm', 'kgma', 'vpr', 'mflac', 'mgg'].includes(ext)) return true
  return false
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function isTooSmallForTrack(payload: any): boolean {
  const size = Number(valueOf(payload, 'fileSize', 'file_size', 'filesize', 'size'))
  return Number.isFinite(size) && size > 0 && size < KUGOU_PREVIEW_MAX_BYTES
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function isKugouPrivilegedPreview(payload: any): boolean {
  if (!payload || typeof payload !== 'object') return false
  if (Number(valueOf(payload, 'fail_process')) > 0) return true
  if (isTooSmallForTrack(payload)) return true
  const status = Number(valueOf(payload, 'status'))
  if (Number.isFinite(status) && status === 0) return true
  return false
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function isKugouPurchasePreview(payload: any): boolean {
  if (!payload || typeof payload !== 'object') return false
  if (isTooSmallForTrack(payload)) return true
  const transParam = payload.trans_param ?? {}
  if (Number(transParam.musicpack_advance) === 1 && Number(payload.privilege ?? payload.priv_status ?? 0) === 0) {
    return true
  }
  const timeLen = Number(valueOf(payload, 'timeLength', 'time_length'))
  const fileSize = Number(valueOf(payload, 'fileSize', 'file_size'))
  if (Number.isFinite(timeLen) && timeLen > 0 && timeLen <= 62 && Number.isFinite(fileSize) && fileSize < 1_100_000) {
    return true
  }
  return false
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function inferKugouQuality(payload: any, fallback: AudioQuality): AudioQuality {
  const explicit = String(valueOf(payload, 'quality') ?? '').toLowerCase()
  if (explicit === 'high' || explicit === 'hires') return 'hires'
  if (explicit === 'flac' || explicit === 'lossless') return 'lossless'
  if (explicit === '320') return 'high'
  if (explicit === '128') return 'standard'
  const ext = String(valueOf(payload, 'extName', 'extname', 'ext') ?? '').toLowerCase()
  if (ext === 'flac') return 'lossless'
  const br = Number(valueOf(payload, 'bitRate', 'bitrate'))
  if (Number.isFinite(br) && br > 0) {
    const kbps = br > 10_000 ? br / 1000 : br
    if (kbps >= 950) return 'hires'
    if (kbps >= 500) return 'lossless'
    if (kbps >= 250) return 'high'
    return 'standard'
  }
  return fallback
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function isKugouAlbumItem(raw: any): boolean {
  return Number(valueOf(raw, 'source')) === 2 || valueOf(raw, 'musiclib_id', 'musicLibId') !== undefined
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function isKugouOwnedPlaylist(raw: any): boolean {
  const t = valueOf(raw, 'type')
  return t === undefined || t === null || Number(t) === 0
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function isKugouLikedPlaylist(raw: any): boolean {
  const listId = String(valueOf(raw, 'listid', 'list_id') ?? '')
  const name = String(valueOf(raw, 'name', 'listname') ?? '').trim()
  return listId === '2' || name === '我喜欢' || name === '我喜欢的音乐'
}

function getTodayReceiveDay(): string {
  const now = new Date()
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, '0')
  const d = String(now.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

/**
 * Parse decoded KRC word-by-word lyrics:
 *   [lineStartMs,lineDurMs]<wordRelStartMs,wordDurMs,0>字<...>字...
 */
function parseKugouKrc(raw: string): LyricLine[] {
  const lineRe = /^\[(\d+),(\d+)\](.*)$/
  const wordRe = /<(\d+),(\d+)(?:,\d+)?>([^<]*)/g
  const lines: LyricLine[] = []

  for (const rawLine of raw.split(/\r?\n/)) {
    const trimmed = rawLine.trim()
    if (!trimmed) continue
    const m = lineRe.exec(trimmed)
    if (!m) continue
    const lineStartMs = Number(m[1])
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
        time: (lineStartMs + Math.max(0, relStartMs)) / 1000,
        duration: Math.max(0.05, durMs / 1000),
        text
      })
    }

    const cleanText = (plain || body.replace(/<\d+,\d+(?:,\d+)?>/g, '')).trim()
    if (!cleanText) continue
    lines.push({
      time: lineStartMs / 1000,
      text: cleanText,
      words: words.length > 0 ? words : undefined
    })
  }

  lines.sort((a, b) => a.time - b.time)
  return lines
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function mapKugouTrack(raw: any, source: KugouSourceKey, fallbackAlbum?: Partial<Album>): Track {
  const baseInfo = raw?.base ?? {}
  const audioInfo = raw?.audio_info ?? raw?.audioInfo ?? {}
  const hash = String(
    valueOf(raw, 'FileHash', 'fileHash', 'hash', 'Hash', 'audio_hash', 'audioHash', 'sqhash', 'hqhash') ??
      valueOf(audioInfo, 'hash', 'hash_128', 'hash_320', 'hash_flac', 'hash_high') ??
      valueOf(baseInfo, 'hash', 'FileHash', 'audio_hash') ??
      ''
  ).toUpperCase()

  const rawName = String(
    valueOf(
      raw,
      'SongName',
      'songname',
      'songName',
      'song_name',
      'ori_audio_name',
      'oriAudioName',
      'OriSongName',
      'ori_song_name',
      'oriSongName',
      'FileName',
      'filename',
      'fileName',
      'audio_name',
      'audioName',
      'name'
    ) ??
      valueOf(audioInfo, 'ori_audio_name', 'oriAudioName', 'audio_name', 'audioName', 'songname') ??
      valueOf(baseInfo, 'SongName', 'songname', 'songName', 'audio_name', 'audioName', 'name') ??
      ''
  ).trim()

  // Extract artists from singerinfo / authors / singername / base / "Artist - Title" filename
  let artistList: Array<{ id?: string; name: string }> = []
  const rawSingers =
    raw?.singerinfo ?? raw?.Singers ?? raw?.authors ?? raw?.singer_info ?? baseInfo?.authors
  if (Array.isArray(rawSingers) && rawSingers.length > 0) {
    artistList = rawSingers
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .map((s: any) => ({
        id:
          s?.id || s?.author_id || s?.singerid
            ? String(s.id ?? s.author_id ?? s.singerid)
            : undefined,
        name: String(s?.name ?? s?.author_name ?? s?.singername ?? '').trim()
      }))
      .filter((s) => Boolean(s.name))
  }

  let title = rawName
  let artist = artistList.map((a) => a.name).join(' / ')

  if (!artist) {
    const singerStr = String(
      valueOf(raw, 'SingerName', 'singername', 'author_name', 'artist_name', 'artist') ??
        valueOf(baseInfo, 'author_name', 'singername', 'artist_name') ??
        ''
    ).trim()
    if (singerStr) {
      artist = singerStr
        .split(/\s*[、,&]\s*/)
        .map((s) => s.trim())
        .filter(Boolean)
        .join(' / ')
    }
  }

  if (title.includes(' - ')) {
    const idx = title.indexOf(' - ')
    const left = title.slice(0, idx).trim()
    const right = title.slice(idx + 3).trim()
    if (right) {
      if (!artist && left) artist = left.replace(/\s*[、,&]\s*/g, ' / ')
      title = right
    }
  }

  const nestedAlbum = valueOf(raw, 'album_info', 'albumInfo', 'albuminfo', 'album') ?? {}
  const albumId = String(
    valueOf(raw, 'AlbumID', 'album_id', 'albumid') ??
      valueOf(nestedAlbum, 'album_id', 'albumId', 'id') ??
      valueOf(baseInfo, 'album_id', 'albumId') ??
      fallbackAlbum?.id ??
      ''
  )
  const albumTitle = String(
    valueOf(raw, 'AlbumName', 'album_name', 'albumname') ??
      valueOf(nestedAlbum, 'album_name', 'albumName', 'name') ??
      valueOf(baseInfo, 'album_name', 'albumName') ??
      fallbackAlbum?.title ??
      (title || '未知专辑')
  )
  const coverUrl = coverOf(raw, 400) ?? fallbackAlbum?.coverUrl

  const rawDur = Number(
    valueOf(raw, 'Duration', 'duration', 'timelen', 'time_length', 'timeLength', 'timelength') ??
      valueOf(audioInfo, 'duration', 'timelength', 'duration_128') ??
      valueOf(baseInfo, 'duration', 'timelength') ??
      0
  )
  const duration = rawDur > 10_000 ? rawDur / 1000 : rawDur

  const albumAudioId = String(
    valueOf(raw, 'MixSongID', 'mixsongid', 'album_audio_id', 'albumAudioId', 'audio_id', 'scid') ??
      valueOf(baseInfo, 'MixSongID', 'mixsongid', 'album_audio_id', 'albumAudioId') ??
      ''
  )
  const fileId = String(valueOf(raw, 'FileID', 'fileid', 'fileId', 'file_id') ?? '')
  const addTime = Number(
    valueOf(raw, 'addtime', 'add_time', 'addTime', 'create_time', 'createtime') ?? 0
  )
  const singerMids = artistList
    .filter((a) => a.name && a.id)
    .map((a) => `${a.name}:${a.id}`)
    .join('|')

  return {
    id: hash || albumAudioId || `kg-${Math.random().toString(36).slice(2)}`,
    source,
    title: title || '未知曲目',
    artist: artist || fallbackAlbum?.artist || '未知艺术家',
    albumId: albumId && albumId !== '0' ? albumId : `kg-al-${hash || title}`,
    albumTitle,
    duration: Number.isFinite(duration) && duration > 0 ? duration : 0,
    coverUrl,
    liked: false,
    extra: {
      hash,
      albumId: albumId && albumId !== '0' ? albumId : '',
      albumAudioId,
      mixsongid: albumAudioId,
      fileId,
      ...(Number.isFinite(addTime) && addTime > 0 ? { addTime: String(addTime) } : {}),
      artistId: artistList[0]?.id ?? '',
      singerMids
    }
  }
}

export class KugouProvider implements OnlineMusicProvider {
  readonly source: KugouSourceKey
  private readonly ctx: ProviderContext
  private readonly bridge: KugouApiBridge
  private readonly playlistListIdMap = new Map<string, string>()
  private readonly playlistTrackCountMap = new Map<string, number>()
  private readonly likedFileIdByHash = new Map<string, string>()
  private likedPlaylistRef: { listId: string; globalCollectionId: string } | null = null
  private likedTrackIds = new Set<string>()
  private youthVipClaimedDay = ''
  private sessionValidatedToken = ''

  constructor(ctx: ProviderContext, source: KugouSourceKey = 'kugou') {
    this.ctx = ctx
    this.source = source
    this.bridge = new KugouApiBridge(source, ctx.vault)
  }

  private get brandName(): string {
    return this.source === 'kugou_lite' ? '酷狗概念版' : '酷狗音乐'
  }

  /**
   * Folia parity: auto-claim Concept Edition daily VIP (`youth_day_vip` + `youth_day_vip_upgrade`)
   * once per day on signed-in accounts so VIP/lossless playback stays unlocked automatically.
   */
  private async ensureYouthVip(userId: string): Promise<void> {
    const today = getTodayReceiveDay()
    if (!userId || this.youthVipClaimedDay === today) return
    this.youthVipClaimedDay = today
    try {
      const unionRes = await this.bridge.request('youth_union_vip', { userid: userId })
      const unionData = dataOf(unionRes)
      const isVip = Number(valueOf(unionData, 'is_vip', 'vip_type', 'busi_vip') ?? 0) > 0
      if (!isVip) {
        await this.bridge
          .request('youth_day_vip', { userid: userId, receive_day: today })
          .catch(() => null)
        await this.bridge
          .request('youth_day_vip_upgrade', { userid: userId })
          .catch(() => null)
      }
    } catch {
      // non-fatal
    }
  }

  private async fetchUserProfile(
    userId: string
  ): Promise<{ profile: AuthUserProfile | null; authExpired: boolean }> {
    if (!userId) return { profile: null, authExpired: false }
    try {
      const res = await this.bridge.request('user_detail', { userid: userId })
      const data = dataOf(res)
      const profile = valueOf(data, 'user_info', 'userinfo', 'profile') ?? data
      const nickname = String(
        valueOf(profile, 'nickname', 'nick_name', 'username', 'name') ?? ''
      ).trim()
      const avatarUrl = coverOf(profile, 400) ?? normalizeKugouCover(valueOf(profile, 'pic', 'avatar'))
      if (!nickname && !avatarUrl) return { profile: null, authExpired: false }
      return {
        profile: {
          userId,
          nickname: nickname || `${this.brandName}用户`,
          avatarUrl
        },
        authExpired: false
      }
    } catch (err) {
      return { profile: null, authExpired: isKugouAuthExpiredError(err) }
    }
  }

  async getAuthStatus(): Promise<AuthStatus> {
    if (!this.bridge.hasAuthenticatedSession()) {
      return { source: this.source, loggedIn: false }
    }
    const cred = this.ctx.vault.get(this.source)
    const userId = this.bridge.getUserId()
    const token = this.bridge.getToken()

    let profile = cred?.profile
    const needsValidation =
      this.sessionValidatedToken !== token ||
      cred?.loginMethod === 'web-fallback' ||
      !profile?.nickname ||
      !profile.avatarUrl ||
      profile.nickname.includes('用户')

    if (needsValidation) {
      const { profile: fresh, authExpired } = await this.fetchUserProfile(userId)
      if (authExpired) {
        // Folia parity (signInRanOut): stale or incompatible web-fallback token rejected by Kugou
        this.sessionValidatedToken = ''
        this.bridge.logout()
        return { source: this.source, loggedIn: false }
      }
      if (fresh) {
        profile = fresh
        this.bridge.updateProfile(fresh)
        this.sessionValidatedToken = token
      } else if (cred?.loginMethod === 'web-fallback') {
        // Legacy web-fallback tokens (appid=1014) cannot access gateway.kugou.com (appid=3116)
        this.sessionValidatedToken = ''
        this.bridge.logout()
        return { source: this.source, loggedIn: false }
      }
    }

    // Trigger daily Concept VIP claim in background (non-blocking)
    void this.ensureYouthVip(userId)

    return {
      source: this.source,
      loggedIn: true,
      profile: profile ?? { userId, nickname: `${this.brandName}用户` },
      loginMethod: cred?.loginMethod ?? 'qr',
      updatedAt: cred?.updatedAt ?? Date.now()
    }
  }

  async startQrLogin(): Promise<QrLoginSession> {
    const keyRes = await this.bridge.request('login_qr_key')
    const keyData = dataOf(keyRes)
    const key = String(valueOf(keyData, 'qrcode', 'qrkey', 'key', 'ticket') ?? '').trim()
    if (!key) {
      throw new Error(`获取${this.brandName}登录二维码失败`)
    }

    const createRes = await this.bridge.request('login_qr_create', { key, qrimg: true })
    const createData = dataOf(createRes)
    const rawImg = String(valueOf(createData, 'base64', 'qrimg', 'qrcode') ?? '').trim()
    if (!rawImg) {
      throw new Error(`生成${this.brandName}二维码图片失败`)
    }
    const qrDataUrl = rawImg.startsWith('data:image') ? rawImg : `data:image/png;base64,${rawImg}`

    return {
      source: this.source,
      sessionId: key,
      qrDataUrl,
      expiresAt: Date.now() + 3 * 60_000,
      message: `请使用酷狗音乐 / 酷狗概念版 App 扫一扫登录`
    }
  }

  async pollQrLogin(sessionId: string): Promise<QrPollResult> {
    try {
      const res = await this.bridge.request('login_qr_check', { key: sessionId, qrcode: sessionId })
      const data = dataOf(res)
      const status = Number(valueOf(data, 'status', 'code') ?? valueOf(res, 'status', 'code'))

      if (status === 0) {
        return { status: 'expired', message: '二维码已过期，请点击刷新' }
      }
      if (status === 1) {
        return { status: 'waiting', message: `等待酷狗 App 扫码...` }
      }
      if (status === 2 || status === 3) {
        return { status: 'scanned', message: '已扫码，请在手机端确认登录' }
      }
      // Folia D604 parity: ONLY confirm on status === 4 when bridge actually adopted token + userid
      if (status === 4 && this.bridge.hasAuthenticatedSession()) {
        const userId = this.bridge.getUserId()
        this.sessionValidatedToken = this.bridge.getToken()
        const { profile: fetched } = await this.fetchUserProfile(userId)
        const profile: AuthUserProfile = fetched ?? {
          userId: userId || String(data?.userid ?? 'kugou'),
          nickname: String(data?.nickname || `${this.brandName}用户`),
          avatarUrl: normalizeKugouCover(data?.pic)
        }
        this.bridge.updateProfile(profile)
        void this.ensureYouthVip(profile.userId)
        this.ctx.emitLibraryChanged(this.source)
        return {
          status: 'confirmed',
          message: `${this.brandName}登录成功`,
          profile
        }
      }
      return {
        status: 'error',
        message: String(valueOf(data, 'message', 'msg', 'error') ?? `${this.brandName}扫码登录失败`)
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : `${this.brandName}扫码状态检查失败`
      if (/ECONN|ETIMEDOUT|EAI_AGAIN|socket|timeout|network/i.test(msg)) {
        return { status: 'waiting', message: '网络波动，正在继续检查扫码状态...' }
      }
      return {
        status: 'error',
        message: msg
      }
    }
  }

  async openWebLoginFallback(): Promise<AuthStatus> {
    throw new Error(
      `${this.brandName}网页版凭证无法同步云端歌单，请直接使用手机「酷狗音乐 / 酷狗概念版」App 扫描二维码登录`
    )
  }

  async logout(): Promise<void> {
    this.playlistListIdMap.clear()
    this.playlistTrackCountMap.clear()
    this.likedFileIdByHash.clear()
    this.likedPlaylistRef = null
    this.likedTrackIds.clear()
    this.youthVipClaimedDay = ''
    this.sessionValidatedToken = ''
    this.bridge.logout()
    this.ctx.emitLibraryChanged(this.source)
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private async fetchAllUserCollectionItems(): Promise<any[]> {
    const userId = this.bridge.getUserId()
    if (!userId) return []
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const all: any[] = []
    for (let page = 1; page <= 10; page += 1) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let res: any = null
      try {
        res = await this.bridge.request('user_playlist', {
          userid: userId,
          page,
          pagesize: KUGOU_MAX_PAGE_SIZE
        })
      } catch (err) {
        if (isKugouAuthExpiredError(err)) {
          this.sessionValidatedToken = ''
          this.bridge.logout()
          this.ctx.emitLibraryChanged(this.source)
        }
        break
      }
      if (!res) break
      const rawItems = listOf(res)
      if (rawItems.length === 0) break
      all.push(...rawItems)
      const data = dataOf(res)
      const total = Number(valueOf(data, 'total', 'list_count', 'total_count') ?? Number.NaN)
      if (rawItems.length < KUGOU_MAX_PAGE_SIZE) break
      if (Number.isFinite(total) && total > KUGOU_MAX_PAGE_SIZE && all.length >= total) break
    }
    return all
  }

  async getPlaylists(): Promise<Playlist[]> {
    if (!this.bridge.hasAuthenticatedSession()) return []
    const userId = this.bridge.getUserId()
    const rawItems = await this.fetchAllUserCollectionItems()
    const cred = this.ctx.vault.get(this.source)

    const out: Playlist[] = []
    const seen = new Set<string>()
    const needCoverFallback: Array<{ index: number; gid: string }> = []

    for (const raw of rawItems) {
      if (isKugouAlbumItem(raw)) continue
      const gid = String(valueOf(raw, 'global_collection_id', 'globalCollectionId', 'specialid', 'id') ?? '').trim()
      const listId = String(valueOf(raw, 'listid', 'list_id') ?? '').trim()
      if (!gid || seen.has(gid)) continue
      seen.add(gid)
      if (listId) this.playlistListIdMap.set(gid, listId)

      const isOwned = isKugouOwnedPlaylist(raw)
      const isLiked = isKugouLikedPlaylist(raw)
      const reportedCount = Number(valueOf(raw, 'count', 'song_count', 'm_count', 'total') ?? 0)
      if (reportedCount > 0) this.playlistTrackCountMap.set(gid, reportedCount)
      if (isLiked && listId) {
        this.likedPlaylistRef = { listId, globalCollectionId: gid }
      }

      const coverUrl = isLiked ? LIKED_PLAYLIST_COVER_URL : coverOf(raw, 400)
      const idx = out.length
      out.push({
        id: gid,
        source: this.source,
        title: String(valueOf(raw, 'name', 'listname', 'specialname') ?? (isLiked ? '我喜欢' : '未命名歌单')),
        creator: String(
          valueOf(raw, 'list_create_username', 'nickname') ??
            (isOwned ? cred?.profile?.nickname || '我' : this.brandName)
        ),
        coverUrl,
        trackCount: reportedCount,
        isLikedPlaylist: isLiked,
        canEdit: isOwned && !isLiked
      })

      if (!coverUrl && isOwned && !isLiked && needCoverFallback.length < 6) {
        needCoverFallback.push({ index: idx, gid })
      }
    }

    // Folia parity: fill empty cover on owned playlists using their first track's cover
    if (needCoverFallback.length > 0) {
      await Promise.all(
        needCoverFallback.map(async ({ index, gid }) => {
          const res = await this.bridge
            .request('playlist_track_all', { id: gid, page: 1, pagesize: 1 })
            .catch(() => null)
          const first = listOf(res)[0]
          const cover = first ? coverOf(first, 400) : undefined
          if (cover && out[index]) out[index].coverUrl = cover
        })
      )
    }

    // Keep "我喜欢" first
    out.sort((a, b) => Number(Boolean(b.isLikedPlaylist)) - Number(Boolean(a.isLikedPlaylist)))
    void this.ensureYouthVip(userId)
    return out
  }

  private async paginatePlaylistEndpoint(
    operation: 'playlist_track_all_new' | 'playlist_track_all',
    buildParams: (page: number) => Record<string, unknown>,
    isLikedList: boolean,
    localCounts: Map<string, number>,
    expectedTotal: number
  ): Promise<Track[]> {
    const tracks: Track[] = []
    const seen = new Set<string>()
    let fetchedRaw = 0
    let firstPageLen = 0
    const MAX_PAGES = 100 // Up to 10,000 tracks

    for (let page = 1; page <= MAX_PAGES; page += 1) {
      const res = await this.bridge.request(operation, buildParams(page)).catch(() => null)
      if (!res) break
      const rawItems = listOf(res)
      if (rawItems.length === 0) break
      if (page === 1) firstPageLen = rawItems.length
      fetchedRaw += rawItems.length

      let addedThisPage = 0
      for (const raw of rawItems) {
        const t = mapKugouTrack(raw, this.source)
        if (!t.id || seen.has(t.id)) continue
        seen.add(t.id)
        t.playCount = localCounts.get(t.id) ?? 0
        t.liked = isLikedList || this.likedTrackIds.has(t.id)
        if (isLikedList) {
          this.likedTrackIds.add(t.id)
          if (t.extra?.fileId && t.extra?.hash) {
            this.likedFileIdByHash.set(t.extra.hash, t.extra.fileId)
          }
        }
        tracks.push(t)
        addedThisPage += 1
      }

      // Stop if server returned a repeated/duplicate page
      if (addedThisPage === 0) break

      const data = dataOf(res)
      const apiTotal = Number(valueOf(data, 'total', 'total_count', 'count') ?? Number.NaN)
      const apiCountsWhole = Number.isFinite(apiTotal) && apiTotal > Math.max(firstPageLen, KUGOU_MAX_PAGE_SIZE)
      const knownTotal = Math.max(
        apiCountsWhole ? apiTotal : 0,
        expectedTotal > 0 ? expectedTotal : 0
      )

      if (knownTotal > 0) {
        if (fetchedRaw >= knownTotal || tracks.length >= knownTotal) break
        // Only stop on a genuinely tiny tail page when we have no more items; tolerate 1-3 skipped unavailable songs
        const expectedPageSize = Math.min(KUGOU_MAX_PAGE_SIZE, firstPageLen || KUGOU_MAX_PAGE_SIZE)
        if (rawItems.length < Math.max(1, expectedPageSize - 5) && fetchedRaw >= knownTotal - 5) break
      } else {
        const expectedPageSize = Math.min(KUGOU_MAX_PAGE_SIZE, firstPageLen || KUGOU_MAX_PAGE_SIZE)
        if (rawItems.length < expectedPageSize) break
      }
    }

    return tracks
  }

  async getPlaylistTracks(playlistId: string): Promise<Track[]> {
    const localCounts = this.ctx.db.getPlayCountMap(this.source)

    // Ensure playlist metadata (listId + reported trackCount) is known for user-owned playlists
    if (this.bridge.hasAuthenticatedSession() && !this.playlistListIdMap.has(playlistId)) {
      const items = await this.fetchAllUserCollectionItems().catch(() => [])
      for (const raw of items) {
        if (isKugouAlbumItem(raw)) continue
        const gid = String(valueOf(raw, 'global_collection_id', 'globalCollectionId', 'specialid', 'id') ?? '').trim()
        const lid = String(valueOf(raw, 'listid', 'list_id') ?? '').trim()
        const cnt = Number(valueOf(raw, 'count', 'song_count', 'm_count', 'total') ?? 0)
        if (gid && lid) this.playlistListIdMap.set(gid, lid)
        if (gid && cnt > 0) this.playlistTrackCountMap.set(gid, cnt)
        if (gid && lid && isKugouLikedPlaylist(raw)) {
          this.likedPlaylistRef = { listId: lid, globalCollectionId: gid }
        }
      }
    }

    const isLikedList = Boolean(
      (this.likedPlaylistRef && playlistId === this.likedPlaylistRef.globalCollectionId) ||
        playlistId === '2'
    )
    const expectedTotal = this.playlistTrackCountMap.get(playlistId) ?? 0

    // Resolve private cloudlist `listid` (for 「我喜欢」 listid=2 and user playlists).
    // KuGou's public `/pubsongs/v2/get_other_list_file_nofilt` caps personal 「我喜欢」 at 300 songs,
    // whereas `/v4/get_list_all_file` (`playlist_track_all_new`) returns the complete user playlist!
    let listId =
      this.playlistListIdMap.get(playlistId) ??
      (isLikedList ? this.likedPlaylistRef?.listId : undefined)
    if (!listId && this.bridge.hasAuthenticatedSession()) {
      const m = /^collection_\d+_(\d+)_(\d+)_\d+$/.exec(playlistId)
      if (m && m[1] === this.bridge.getUserId()) {
        listId = m[2]
      }
    }

    let cloudTracks: Track[] = []
    if (this.bridge.hasAuthenticatedSession() && listId) {
      cloudTracks = await this.paginatePlaylistEndpoint(
        'playlist_track_all_new',
        (page) => ({ listid: Number(listId) || listId, page, pagesize: KUGOU_MAX_PAGE_SIZE }),
        isLikedList,
        localCounts,
        expectedTotal
      )
    }

    const sortNewestFirst = (list: Track[], fromCloudlist: boolean): Track[] => {
      if (!isLikedList || list.length <= 1) return list
      const timedCount = list.filter((t) => Number(t.extra?.addTime ?? 0) > 0).length
      if (timedCount >= Math.max(2, Math.floor(list.length * 0.5))) {
        return [...list].sort(
          (a, b) => Number(b.extra?.addTime ?? 0) - Number(a.extra?.addTime ?? 0)
        )
      }
      // `/v4/get_list_all_file` returns oldest-to-newest with ascending `fileId`
      const firstFid = Number(list[0]?.extra?.fileId ?? 0)
      const lastFid = Number(list[list.length - 1]?.extra?.fileId ?? 0)
      if (firstFid > 0 && lastFid > 0 && firstFid < lastFid) {
        return [...list].reverse()
      }
      return fromCloudlist ? [...list].reverse() : list
    }

    // If cloudlist already gave us the complete playlist (or >= expectedTotal), return immediately!
    if (cloudTracks.length > 0 && (expectedTotal === 0 || cloudTracks.length >= expectedTotal - 3)) {
      return sortNewestFirst(cloudTracks, true)
    }

    // Fallback / supplement with `playlist_track_all` (required for public/third-party playlists)
    const pubTracks = await this.paginatePlaylistEndpoint(
      'playlist_track_all',
      (page) => ({ id: playlistId, page, pagesize: KUGOU_MAX_PAGE_SIZE }),
      isLikedList,
      localCounts,
      expectedTotal
    )

    if (cloudTracks.length === 0) return sortNewestFirst(pubTracks, false)
    if (pubTracks.length === 0) return sortNewestFirst(cloudTracks, true)

    // Merge whichever endpoint returned more songs while keeping unique entries from both
    const cloudIsPrimary = cloudTracks.length >= pubTracks.length
    const primary = sortNewestFirst(cloudIsPrimary ? cloudTracks : pubTracks, cloudIsPrimary)
    const secondary = sortNewestFirst(cloudIsPrimary ? pubTracks : cloudTracks, !cloudIsPrimary)
    const seenIds = new Set(primary.map((t) => t.id))
    const merged = [...primary]
    for (const t of secondary) {
      if (!seenIds.has(t.id)) {
        seenIds.add(t.id)
        merged.push(t)
      }
    }
    return sortNewestFirst(merged, false)
  }

  async getAlbumShelf(): Promise<AlbumShelfResult> {
    if (!this.bridge.hasAuthenticatedSession()) {
      return {
        source: this.source,
        visibleAlbums: [],
        hiddenAlbums: [],
        totalCount: 0,
        maxDefaultCount: 30
      }
    }

    const rawItems = await this.fetchAllUserCollectionItems()
    const collectedAlbums: Album[] = []
    const seenAlbums = new Set<string>()
    let likedGid = this.likedPlaylistRef?.globalCollectionId ?? ''

    for (const raw of rawItems) {
      if (isKugouAlbumItem(raw)) {
        const id = String(
          valueOf(raw, 'album_id', 'AlbumID', 'albumId', 'musiclib_id', 'musicLibId', 'list_create_listid') ?? ''
        ).trim()
        if (!id || id === '0' || seenAlbums.has(id)) continue
        seenAlbums.add(id)
        collectedAlbums.push({
          id,
          source: this.source,
          title: String(valueOf(raw, 'name', 'album_name', 'listname') ?? '未知专辑'),
          artist: String(valueOf(raw, 'singername', 'author_name', 'list_create_username') ?? '未知艺术家'),
          coverUrl: coverOf(raw, 400),
          trackCount: Number(valueOf(raw, 'count', 'song_count', 'm_count') ?? 0),
          totalPlayCount: 0,
          collectedTrackCount: Number(valueOf(raw, 'count', 'song_count', 'm_count') ?? 0),
          isExplicitlyCollected: true
        })
      } else if (isKugouLikedPlaylist(raw)) {
        const gid = String(valueOf(raw, 'global_collection_id', 'globalCollectionId') ?? '').trim()
        const listId = String(valueOf(raw, 'listid', 'list_id') ?? '').trim()
        const cnt = Number(valueOf(raw, 'count', 'song_count', 'm_count', 'total') ?? 0)
        if (gid) {
          likedGid = gid
          if (listId) {
            this.playlistListIdMap.set(gid, listId)
            this.likedPlaylistRef = { listId, globalCollectionId: gid }
          }
          if (cnt > 0) this.playlistTrackCountMap.set(gid, cnt)
        }
      }
    }

    const localCounts = this.ctx.db.getPlayCountMap(this.source)
    let likedTracks: Track[] = []
    if (likedGid) {
      this.likedTrackIds.clear()
      this.likedFileIdByHash.clear()
      likedTracks = await this.getPlaylistTracks(likedGid)
    }

    return buildRankedAlbumShelf({
      source: this.source,
      collectedAlbums,
      likedTracks,
      playCountMap: localCounts
    })
  }

  async getAlbumDetail(albumId: string, hintAlbum?: Album): Promise<Album | null> {
    if (!albumId || albumId.startsWith('kg-al-')) {
      return hintAlbum ?? null
    }

    const [detailRes, firstSongsRes] = await Promise.all([
      this.bridge.request('album_detail', { id: albumId }).catch(() => null),
      this.bridge.request('album_songs', { id: albumId, page: 1, pagesize: 30 }).catch(() => null)
    ])

    const rawAlbum = listOf(detailRes)[0] ?? dataOf(detailRes)?.album ?? dataOf(detailRes)
    const rawSongs = [...listOf(firstSongsRes)]

    // Paginate remaining album songs if album has > 30 tracks
    if (rawSongs.length >= 30) {
      for (let page = 2; page <= 5; page += 1) {
        const nextRes = await this.bridge
          .request('album_songs', { id: albumId, page, pagesize: 30 })
          .catch(() => null)
        const batch = listOf(nextRes)
        if (batch.length === 0) break
        rawSongs.push(...batch)
        if (batch.length < 30) break
      }
    }

    if (!rawAlbum && rawSongs.length === 0) return hintAlbum ?? null

    const base: Partial<Album> = {
      id: String(valueOf(rawAlbum, 'album_id', 'AlbumID', 'albumId') ?? albumId),
      title: String(valueOf(rawAlbum, 'album_name', 'name') ?? hintAlbum?.title ?? '未知专辑'),
      artist: String(valueOf(rawAlbum, 'author_name', 'singername') ?? hintAlbum?.artist ?? '未知艺术家'),
      coverUrl: coverOf(rawAlbum, 400) ?? hintAlbum?.coverUrl,
      year: valueOf(rawAlbum, 'publish_date', 'publish_time', 'release_date')
        ? Number.parseInt(String(valueOf(rawAlbum, 'publish_date', 'publish_time', 'release_date')).slice(0, 4), 10) ||
          hintAlbum?.year
        : hintAlbum?.year
    }

    const localCounts = this.ctx.db.getPlayCountMap(this.source)
    const seen = new Set<string>()
    const tracks: Track[] = []
    for (const raw of rawSongs) {
      const t = mapKugouTrack(raw, this.source, base)
      if (!t.id || seen.has(t.id)) continue
      seen.add(t.id)
      t.playCount = localCounts.get(t.id) ?? 0
      t.liked = this.likedTrackIds.has(t.id)
      tracks.push(t)
    }

    return {
      id: base.id!,
      source: this.source,
      title: base.title!,
      artist: base.artist!,
      coverUrl: base.coverUrl,
      year: base.year,
      trackCount: tracks.length || hintAlbum?.trackCount || 0,
      totalPlayCount: tracks.reduce((s, t) => s + (t.playCount ?? 0), 0),
      collectedTrackCount: hintAlbum?.collectedTrackCount ?? tracks.length,
      isExplicitlyCollected: hintAlbum?.isExplicitlyCollected,
      tracks
    }
  }

  /**
   * Folia `kugouRequests.ts` parity: signed anonymous Android search fallback
   * (`http://complexsearch.kugou.com/v2/search/song`) when unauthenticated or when
   * an authenticated search returns an empty page.
   */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private async anonymousAndroidSearch(keyword: string, page = 1, pagesize = 30): Promise<any[]> {
    const now = Date.now()
    const clienttime = Math.floor(now / 1000)
    const mid = md5Hex(String(now))
    const params: Record<string, string | number> = {
      sorttype: '0',
      keyword: keyword.slice(0, 200),
      pagesize,
      page,
      userid: '0',
      appid: '3116',
      token: '',
      clienttime,
      iscorrection: '1',
      uuid: '-',
      mid,
      dfid: '-',
      clientver: '11070',
      platform: 'AndroidFilter'
    }
    const sigSource = Object.keys(params)
      .sort()
      .map((k) => `${k}=${params[k]}`)
      .join('')
    params.signature = md5Hex(`${ANONYMOUS_SEARCH_SALT}${sigSource}${ANONYMOUS_SEARCH_SALT}`)

    const url = new URL('http://complexsearch.kugou.com/v2/search/song')
    for (const [k, v] of Object.entries(params)) {
      url.searchParams.set(k, String(v))
    }

    try {
      const res = await fetch(url.toString(), {
        headers: {
          'User-Agent': 'Android14-1070-11070-201-0-SearchSong-wifi',
          'KG-Rec': '1',
          'KG-RC': '1',
          'KG-CLIENTTIMEMS': String(now),
          mid,
          'x-router': 'complexsearch.kugou.com'
        }
      })
      if (!res.ok) return []
      const json = await res.json()
      return listOf(json)
    } catch {
      return []
    }
  }

  async search(keyword: string): Promise<SearchResult> {
    const q = keyword.trim()
    if (!q) return { source: this.source, keyword: q, tracks: [], albums: [], artists: [] }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let rawSongs: any[] = []
    if (this.bridge.hasAuthenticatedSession()) {
      const res = await this.bridge
        .request('search', { keywords: q, keyword: q, type: 'song', page: 1, pagesize: 30 })
        .catch(() => null)
      rawSongs = listOf(res)
    }
    // Folia parity: fallback to signed anonymous Android search if unauthenticated or empty
    if (rawSongs.length === 0) {
      rawSongs = await this.anonymousAndroidSearch(q, 1, 30)
    }

    const albumRes = await this.bridge
      .request('search', { keywords: q, keyword: q, type: 'album', page: 1, pagesize: 12 })
      .catch(() => null)
    const rawAlbums = listOf(albumRes)

    const seenTrack = new Set<string>()
    const tracks: Track[] = []
    for (const raw of rawSongs) {
      const t = mapKugouTrack(raw, this.source)
      if (!t.id || seenTrack.has(t.id)) continue
      seenTrack.add(t.id)
      t.liked = this.likedTrackIds.has(t.id)
      tracks.push(t)
    }

    const albumMap = new Map<string, Album>()
    for (const al of rawAlbums) {
      const id = String(valueOf(al, 'albumid', 'album_id', 'AlbumID') ?? '').trim()
      if (!id || albumMap.has(id)) continue
      albumMap.set(id, {
        id,
        source: this.source,
        title: String(valueOf(al, 'albumname', 'album_name', 'name') ?? '未知专辑'),
        artist: String(valueOf(al, 'singer', 'singername', 'author_name') ?? '未知艺术家'),
        coverUrl: coverOf(al, 400),
        year: valueOf(al, 'publish_time', 'publish_date')
          ? Number.parseInt(String(valueOf(al, 'publish_time', 'publish_date')).slice(0, 4), 10) || undefined
          : undefined,
        trackCount: Number(valueOf(al, 'songcount', 'song_count') ?? 0),
        totalPlayCount: 0,
        collectedTrackCount: 0
      })
    }

    const artistMap = new Map<string, ArtistSummary>()
    for (const t of tracks) {
      if (t.albumId && !t.albumId.startsWith('kg-al-') && !albumMap.has(t.albumId)) {
        albumMap.set(t.albumId, {
          id: t.albumId,
          source: this.source,
          title: t.albumTitle,
          artist: t.artist,
          coverUrl: t.coverUrl,
          trackCount: 1,
          totalPlayCount: 0,
          collectedTrackCount: 0
        })
      }
      const primaryArtist = t.artist.split(' / ')[0]?.trim()
      if (primaryArtist && !artistMap.has(primaryArtist.toLowerCase())) {
        artistMap.set(primaryArtist.toLowerCase(), {
          id: t.extra?.artistId || `kg-ar-${primaryArtist}`,
          source: this.source,
          name: primaryArtist,
          avatarUrl: t.coverUrl,
          albumCount: 0
        })
      }
    }

    return {
      source: this.source,
      keyword: q,
      tracks,
      albums: Array.from(albumMap.values()).slice(0, 12),
      artists: Array.from(artistMap.values()).slice(0, 8)
    }
  }

  private proxyKugouUrl(rawUrl: string, actualQuality: AudioQuality): { url: string; format: string } {
    // Folia parity: `fs.youthandroid2.kugou.com` has a mismatched TLS CN; keep Kugou media CDN on http for desktop proxy
    const cleanUrl = rawUrl
      .trim()
      .replace(/^https:\/\/(fs\.youthandroid2\.kugou\.com\/)/i, 'http://$1')
    const lowerPath = cleanUrl.toLowerCase().split('?')[0]
    const format = lowerPath.endsWith('.flac')
      ? 'flac'
      : lowerPath.endsWith('.m4a') || lowerPath.endsWith('.mp4')
        ? 'm4a'
        : actualQuality === 'lossless' || actualQuality === 'hires'
          ? 'flac'
          : 'mp3'
    const mime = format === 'flac' ? 'audio/flac' : format === 'm4a' ? 'audio/mp4' : 'audio/mpeg'
    const proxyUrl = streamProxy.register(cleanUrl, { 'User-Agent': KUGOU_UA }, mime)
    return { url: proxyUrl, format }
  }

  /**
   * Folia playback resolution chain:
   *  1. `song_url_new` (`/v6/priv_url`) with `vip_token` (obtained via `login_token`)
   *  2. `song_url` quality degradation (`hires -> lossless -> high -> standard`), both metadata + hash-only variants
   *  3. Lite collection context (`song_url` with `ppage_id: '356753938'`)
   *  4. Legacy mobile endpoint (`https://m.kugou.com/app/i/getSongInfo.php?cmd=playInfo&hash=...`)
   *  5. Purchase preview fallback (marked `isPreviewOnly: true`)
   */
  async resolveStreamUrl(track: Track, requestedQuality: AudioQuality): Promise<StreamResolution> {
    const hash = String(track.extra?.hash || track.id || '').toUpperCase()
    const albumId = String(track.extra?.albumId || '')
    const albumAudioId = String(track.extra?.albumAudioId || track.extra?.mixsongid || '')

    if (!hash || !/^[0-9A-F]{16,64}$/i.test(hash)) {
      return {
        url: '',
        actualQuality: requestedQuality,
        requestedQuality,
        notice: '无效的酷狗歌曲标识'
      }
    }

    let bestSource: StreamResolution | undefined
    let previewSource: StreamResolution | undefined

    // 1. Privileged VIP endpoint (`song_url_new` / `/v6/priv_url`)
    if (this.bridge.hasVipSession()) {
      try {
        const res = await this.bridge.request('song_url_new', {
          hash: hash.toLowerCase(),
          album_id: albumId,
          album_audio_id: albumAudioId
        })
        const data = dataOf(res)
        const payload = Array.isArray(data) ? data[0] : data
        const rawUrls = valueOf(payload, 'url', 'play_url')
        const urlList: unknown[] = Array.isArray(rawUrls) ? rawUrls : [rawUrls]
        const indexed = urlList.length > 1

        const playableAt = (idx: number): string | undefined => {
          const candidate = audioUrlOf(urlList[idx])
          return candidate && !isKugouEncryptedAudio(candidate, indexed ? undefined : payload)
            ? candidate
            : undefined
        }

        let idx = indexed ? Math.min(KUGOU_QUALITY_RANK[requestedQuality], urlList.length - 1) : 0
        while (indexed && idx > 0 && !playableAt(idx)) idx -= 1
        const pickedUrl = playableAt(idx)
        const privStatus = Number(valueOf(payload, 'priv_status') ?? 0)

        if (pickedUrl && privStatus > 0 && !isKugouPrivilegedPreview(payload)) {
          const actual = indexed ? KUGOU_INDEXED_QUALITIES[idx] : inferKugouQuality(payload, requestedQuality)
          const proxied = this.proxyKugouUrl(pickedUrl, actual)
          const candidate: StreamResolution = {
            url: proxied.url,
            actualQuality: actual,
            requestedQuality,
            format: proxied.format
          }
          if (KUGOU_QUALITY_RANK[actual] >= KUGOU_QUALITY_RANK[requestedQuality]) {
            return candidate
          }
          bestSource = candidate
        }
      } catch {
        // Fall through to standard /song/url chain
      }
    }

    // 2. Standard `/song/url` quality degradation chain
    for (const candidateQuality of qualityFallbacks(requestedQuality)) {
      if (bestSource && KUGOU_QUALITY_RANK[candidateQuality] <= KUGOU_QUALITY_RANK[bestSource.actualQuality]) {
        break
      }
      const variants = [
        { hash, quality: qualityToKugouParam(candidateQuality), album_id: albumId, album_audio_id: albumAudioId },
        ...(albumId || albumAudioId
          ? [{ hash, quality: qualityToKugouParam(candidateQuality), album_id: '', album_audio_id: '' }]
          : [])
      ]

      for (const params of variants) {
        try {
          const res = await this.bridge.request('song_url', params)
          const data = dataOf(res)
          const payload = Array.isArray(data) ? data[0] : data
          const rawUrl = audioUrlOf(valueOf(payload, 'play_url', 'playUrl', 'url'))
          if (!rawUrl || isKugouEncryptedAudio(rawUrl, payload)) continue

          const isPreview = isKugouPurchasePreview(payload)
          if (isPreview && candidateQuality !== 'standard') {
            // Try lower quality for a full track first
            break
          }

          const actual = inferKugouQuality(payload, candidateQuality)
          const proxied = this.proxyKugouUrl(rawUrl, actual)
          const candidate: StreamResolution = {
            url: proxied.url,
            actualQuality: actual,
            requestedQuality,
            format: proxied.format,
            isPreviewOnly: isPreview,
            notice: isPreview ? `当前${this.brandName}账号仅可试听此歌曲片段` : undefined
          }

          if (isPreview) {
            previewSource ??= candidate
            break
          }

          if (!bestSource || KUGOU_QUALITY_RANK[actual] > KUGOU_QUALITY_RANK[bestSource.actualQuality]) {
            bestSource = candidate
          }
          if (KUGOU_QUALITY_RANK[actual] >= KUGOU_QUALITY_RANK[candidateQuality]) {
            return bestSource
          }
          break
        } catch {
          // try next variant
        }
      }
    }

    if (bestSource) return bestSource

    // 3. Folia Lite collection context (`ppage_id: '356753938'`) unlocks saved songs refused by default context
    try {
      const colRes = await this.bridge.request('song_url', {
        hash,
        quality: '128',
        album_id: albumId,
        album_audio_id: albumAudioId,
        ppage_id: '356753938'
      })
      const data = dataOf(colRes)
      const payload = Array.isArray(data) ? data[0] : data
      const rawUrl = audioUrlOf(valueOf(payload, 'play_url', 'playUrl', 'url'))
      if (rawUrl && !isKugouEncryptedAudio(rawUrl, payload)) {
        const isPreview = isKugouPurchasePreview(payload)
        const proxied = this.proxyKugouUrl(rawUrl, 'standard')
        const candidate: StreamResolution = {
          url: proxied.url,
          actualQuality: 'standard',
          requestedQuality,
          format: proxied.format,
          isPreviewOnly: isPreview,
          notice: isPreview ? `当前${this.brandName}账号仅可试听此歌曲片段` : undefined
        }
        if (!isPreview) return candidate
        previewSource ??= candidate
      }
    } catch {
      // fall through
    }

    // 4. Legacy public mobile playInfo fallback
    try {
      const legacyRes = await fetch(
        `https://m.kugou.com/app/i/getSongInfo.php?cmd=playInfo&hash=${encodeURIComponent(hash)}`,
        {
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/124.0.0.0 Mobile Safari/537.36'
          }
        }
      )
      if (legacyRes.ok) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const legacyJson = (await legacyRes.json()) as any
        const legacyUrl = audioUrlOf(legacyJson?.url ?? legacyJson?.backup_url)
        if (legacyUrl && !isKugouEncryptedAudio(legacyUrl)) {
          const proxied = this.proxyKugouUrl(legacyUrl, 'standard')
          return {
            url: proxied.url,
            actualQuality: 'standard',
            requestedQuality,
            format: proxied.format
          }
        }
      }
    } catch {
      // fall through
    }

    // 5. Purchase preview as last resort
    if (previewSource) return previewSource

    return {
      url: '',
      actualQuality: requestedQuality,
      requestedQuality,
      notice: this.bridge.hasAuthenticatedSession()
        ? `${this.brandName}暂未返回此曲目的可播放地址`
        : `请先扫码登录${this.brandName}以获取完整播放权限`
    }
  }

  async getLyrics(track: Track): Promise<LyricResult> {
    const hash = String(track.extra?.hash || track.id || '').toUpperCase()
    const albumAudioId = String(track.extra?.albumAudioId || track.extra?.mixsongid || '')
    if (hash) {
      try {
        const searchRes = await this.bridge.request('search_lyric', {
          hash,
          duration: Math.round((track.duration || 0) * 1000),
          man: 'no',
          ...(albumAudioId ? { album_audio_id: albumAudioId } : {})
        })
        const candidates = valueOf(searchRes, 'candidates') ?? valueOf(dataOf(searchRes), 'candidates')
        const first = Array.isArray(candidates) ? candidates[0] : null
        if (first?.id && first?.accesskey) {
          const lyricRes = await this.bridge.request('lyric', {
            id: String(first.id),
            accesskey: String(first.accesskey),
            fmt: 'krc',
            decode: true
          })
          const decoded = String(valueOf(lyricRes, 'decodeContent') ?? valueOf(dataOf(lyricRes), 'decodeContent') ?? '').trim()
          if (decoded) {
            const krcLines = parseKugouKrc(decoded)
            if (krcLines.length > 0) {
              return { lines: krcLines, raw: decoded, source: 'online' }
            }
            const lrcLines = parseLrc(decoded)
            if (lrcLines.length > 0) {
              return { lines: lrcLines, raw: decoded, source: 'online' }
            }
          }
        }
      } catch {
        // fallback below
      }
    }
    return fetchLrclibLyrics(track)
  }

  async toggleLikeTrack(track: Track, like: boolean): Promise<LikeSyncResult> {
    if (!this.bridge.hasAuthenticatedSession()) {
      return { ok: false, liked: !like, synced: false, message: `请先扫码登录${this.brandName}` }
    }
    if (!this.likedPlaylistRef) {
      await this.getPlaylists().catch(() => [])
    }
    const likedRef = this.likedPlaylistRef
    const hash = String(track.extra?.hash || track.id || '').toUpperCase()
    if (!likedRef || !hash) {
      return { ok: false, liked: !like, synced: false, message: '未找到我喜欢歌单或曲目 Hash' }
    }

    const numericListId = Number(likedRef.listId) || likedRef.listId
    const numericUserId = Number(this.bridge.getUserId()) || undefined

    const resolveLiveCloudFileId = async (): Promise<string> => {
      const localCounts = this.ctx.db.getPlayCountMap(this.source)
      const cloudTracks = await this.paginatePlaylistEndpoint(
        'playlist_track_all_new',
        (page) => ({ listid: numericListId, page, pagesize: KUGOU_MAX_PAGE_SIZE }),
        true,
        localCounts,
        this.playlistTrackCountMap.get(likedRef.globalCollectionId) ?? 0
      )
      const targetAudioId = String(track.extra?.albumAudioId || track.extra?.mixsongid || '').trim()
      const matched = cloudTracks.find((t) => {
        const th = String(t.extra?.hash || t.id || '').toUpperCase()
        if (th && th === hash) return true
        const ta = String(t.extra?.albumAudioId || t.extra?.mixsongid || '').trim()
        return Boolean(targetAudioId && ta && ta === targetAudioId)
      })
      return matched?.extra?.fileId || ''
    }

    try {
      if (like) {
        const entry = `${track.title.replace(/[|,]/g, ' ')}|${hash}|${track.extra?.albumId || 0}|${track.extra?.albumAudioId || 0}`
        const addRes = await this.bridge.request('playlist_tracks_add', {
          listid: numericListId,
          ...(numericUserId ? { userid: numericUserId } : {}),
          data: entry
        })
        const addedInfo = listOf(addRes)[0] ?? dataOf(addRes)
        const addedFileId = String(
          valueOf(addedInfo, 'fileid', 'FileID', 'fileId', 'file_id') ?? ''
        ).trim()
        if (addedFileId && Number(addedFileId) > 0) {
          this.likedFileIdByHash.set(hash, addedFileId)
        }
        this.likedTrackIds.add(track.id)
        return { ok: true, liked: true, synced: true }
      } else {
        // Always prefer the real private cloudlist fileid from likedFileIdByHash (not track.extra.fileId which may belong to another playlist!)
        let fileId = this.likedFileIdByHash.get(hash) || ''
        if (!fileId || !(Number(fileId) > 0)) {
          fileId = await resolveLiveCloudFileId()
        }
        if (!fileId || !(Number(fileId) > 0)) {
          // Track is already absent from the live liked cloudlist
          this.likedTrackIds.delete(track.id)
          this.likedFileIdByHash.delete(hash)
          return { ok: true, liked: false, synced: true }
        }
        try {
          await this.bridge.request('playlist_tracks_del', {
            listid: numericListId,
            ...(numericUserId ? { userid: numericUserId } : {}),
            fileids: String(fileId)
          })
        } catch (delErr) {
          // Error 30206 (stale/mismatched fileid): force-refresh live cloudlist fileid and retry once
          this.likedFileIdByHash.delete(hash)
          const freshFileId = await resolveLiveCloudFileId()
          if (!freshFileId || !(Number(freshFileId) > 0)) {
            this.likedTrackIds.delete(track.id)
            return { ok: true, liked: false, synced: true }
          }
          if (freshFileId === fileId) {
            throw delErr
          }
          await this.bridge.request('playlist_tracks_del', {
            listid: numericListId,
            ...(numericUserId ? { userid: numericUserId } : {}),
            fileids: String(freshFileId)
          })
        }
        this.likedTrackIds.delete(track.id)
        this.likedFileIdByHash.delete(hash)
        return { ok: true, liked: false, synced: true }
      }
    } catch (err) {
      return {
        ok: false,
        liked: !like,
        synced: false,
        message: err instanceof Error ? err.message : `${this.brandName}喜欢状态同步失败`
      }
    }
  }

  async addTrackToPlaylist(playlist: Playlist, track: Track): Promise<PlaylistMutationResult> {
    if (!this.bridge.hasAuthenticatedSession()) {
      return { ok: false, synced: false, message: `请先扫码登录${this.brandName}` }
    }
    if (!this.playlistListIdMap.has(playlist.id)) {
      await this.getPlaylists().catch(() => [])
    }
    const listId = this.playlistListIdMap.get(playlist.id) || playlist.id
    const hash = String(track.extra?.hash || track.id || '').toUpperCase()
    const entry = `${track.title.replace(/[|,]/g, ' ')}|${hash}|${track.extra?.albumId || 0}|${track.extra?.albumAudioId || 0}`
    try {
      await this.bridge.request('playlist_tracks_add', { listid: listId, data: entry })
      return { ok: true, synced: true, message: `已添加至「${playlist.title}」` }
    } catch (err) {
      return {
        ok: false,
        synced: false,
        message: err instanceof Error ? err.message : '添加歌曲到酷狗歌单失败'
      }
    }
  }

  async createPlaylist(title: string): Promise<CreatePlaylistResult> {
    if (!this.bridge.hasAuthenticatedSession()) {
      return { ok: false, message: `请先扫码登录${this.brandName}` }
    }
    const clean = title.trim()
    if (!clean) return { ok: false, message: '歌单名称不能为空' }
    try {
      const res = await this.bridge.request('playlist_add', {
        name: clean,
        type: 0,
        source: 1,
        list_create_userid: this.bridge.getUserId()
      })
      const data = dataOf(res)
      const gid = String(valueOf(data, 'global_collection_id', 'listid') ?? `kg-pl-${Date.now()}`)
      const listId = String(valueOf(data, 'listid') ?? '')
      if (listId) this.playlistListIdMap.set(gid, listId)
      const playlist: Playlist = {
        id: gid,
        source: this.source,
        title: clean,
        creator: this.ctx.vault.get(this.source)?.profile?.nickname || '我',
        trackCount: 0,
        canEdit: true
      }
      this.ctx.emitLibraryChanged(this.source)
      return { ok: true, playlist }
    } catch (err) {
      return {
        ok: false,
        message: err instanceof Error ? err.message : '创建酷狗歌单失败'
      }
    }
  }

  async getArtistDetail(artistName: string, hintId?: string): Promise<ArtistDetail | null> {
    const cleanName = artistName.trim()
    let artistId = hintId && /^\d+$/.test(hintId) ? hintId : ''
    if (!artistId && cleanName) {
      const searchRes = await this.search(cleanName)
      artistId = searchRes.artists?.find((a) => /^\d+$/.test(a.id))?.id ?? ''
      if (!artistId && searchRes.tracks.length > 0) {
        return {
          id: `kg-ar-${cleanName}`,
          source: this.source,
          name: cleanName,
          avatarUrl: searchRes.tracks[0]?.coverUrl,
          bio: '',
          hotTracks: searchRes.tracks.slice(0, 20),
          albums: searchRes.albums
        }
      }
    }
    if (!artistId) return null

    const [detailRes, songsRes, albumsRes] = await Promise.all([
      this.bridge.request('artist_detail', { id: artistId }).catch(() => null),
      this.bridge.request('artist_audios', { id: artistId, page: 1, pagesize: 30 }).catch(() => null),
      this.bridge.request('artist_albums', { id: artistId, page: 1, pagesize: 30 }).catch(() => null)
    ])

    const info = dataOf(detailRes)
    const rawSongs = listOf(songsRes)
    const rawAlbums = listOf(albumsRes)

    return {
      id: artistId,
      source: this.source,
      name: String(valueOf(info, 'author_name', 'name') ?? cleanName),
      avatarUrl: coverOf(info, 400),
      bio: String(valueOf(info, 'intro', 'long_intro') ?? ''),
      hotTracks: rawSongs.map((raw) => mapKugouTrack(raw, this.source)),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      albums: rawAlbums.map((al: any) => ({
        id: String(valueOf(al, 'album_id', 'albumid', 'AlbumID') ?? ''),
        source: this.source,
        title: String(valueOf(al, 'album_name', 'albumname', 'name') ?? '未知专辑'),
        artist: String(valueOf(info, 'author_name', 'name') ?? cleanName),
        coverUrl: coverOf(al, 400),
        year: valueOf(al, 'publish_date', 'publish_time')
          ? Number.parseInt(String(valueOf(al, 'publish_date', 'publish_time')).slice(0, 4), 10) || undefined
          : undefined,
        trackCount: Number(valueOf(al, 'song_count', 'songcount') ?? 0),
        totalPlayCount: 0,
        collectedTrackCount: 0
      }))
    }
  }

  async getExploreFeed(refreshSeed = 0): Promise<ExploreFeed> {
    const loggedIn = this.bridge.hasAuthenticatedSession()
    const localCounts = this.ctx.db.getPlayCountMap(this.source)

    const [dailyRes, fmRes, card1Res, card2Res, card3Res] = await Promise.all([
      loggedIn ? this.bridge.request('everyday_recommend').catch(() => null) : Promise.resolve(null),
      loggedIn ? this.bridge.request('personal_fm').catch(() => null) : Promise.resolve(null),
      this.bridge.request('top_card_youth', { card_id: 3001, pagesize: 30 }).catch(() => null),
      this.bridge.request('top_card_youth', { card_id: 3004, pagesize: 30 }).catch(() => null),
      this.bridge.request('top_card_youth', { card_id: 3005, pagesize: 30 }).catch(() => null)
    ])

    const dailySongs = listOf(dailyRes).map((r) => mapKugouTrack(r, this.source))
    const fmSongs = listOf(fmRes).map((r) => mapKugouTrack(r, this.source))
    const cardSongs = [
      ...listOf(card1Res),
      ...listOf(card2Res),
      ...listOf(card3Res)
    ].map((r) => mapKugouTrack(r, this.source))

    const pool = dedupeTracks([...dailySongs, ...fmSongs, ...cardSongs])
    const dateLabel = getTodayDateLabel()
    const seed = `${this.source}-${dateLabel}-${refreshSeed}`
    const daily30 = seededShuffle(dailySongs.length >= 10 ? dailySongs : pool, `${seed}-daily`).slice(0, 30)
    const dailyKeys = new Set(daily30.map(trackDedupKey))
    const guessPool = pool.filter((t) => !dailyKeys.has(trackDedupKey(t)))
    const guessYouLike = seededShuffle(guessPool.length >= 10 ? guessPool : pool, `${seed}-guess`).slice(0, 18)

    return {
      source: this.source,
      dateLabel,
      tasteProfile: analyzeTasteProfile(pool, localCounts),
      daily30,
      guessYouLike,
      top30Days: pool.slice(0, 20),
      similarTracks: seededShuffle(guessPool.length >= 8 ? guessPool : pool, `${seed}-sim`).slice(0, 20),
      similarPlaylists: [],
      generatedAt: Date.now()
    }
  }

  async getGuessYouLikeBatch(excludeSongIds: string[] = []): Promise<Track[]> {
    const exclude = new Set(excludeSongIds)
    const youthCardIds = [3006, 3001, 3004, 3014, 3101, 3005]
    const pickedCardId = youthCardIds[Math.floor(Math.random() * youthCardIds.length)]
    const [fmRes, cardRes] = await Promise.all([
      this.bridge.hasAuthenticatedSession()
        ? this.bridge.request('personal_fm').catch(() => null)
        : Promise.resolve(null),
      this.bridge
        .request('top_card_youth', { card_id: pickedCardId, pagesize: 30 })
        .catch(() => null)
    ])
    const fresh = dedupeTracks([
      ...listOf(fmRes).map((r) => mapKugouTrack(r, this.source)),
      ...listOf(cardRes).map((r) => mapKugouTrack(r, this.source))
    ]).filter((t) => !exclude.has(t.id))
    return seededShuffle(fresh, `kg-gyl-${Date.now()}`).slice(0, 15)
  }

  async resolveTracksByIds(trackIds: string[]): Promise<Map<string, Track>> {
    const result = new Map<string, Track>()
    const uniqueIds = Array.from(new Set(trackIds.map((id) => id.trim()).filter(Boolean)))
    if (uniqueIds.length === 0) return result

    const upperToOrig = new Map<string, string>()
    for (const id of uniqueIds) {
      upperToOrig.set(id.toUpperCase(), id)
    }

    const acceptTrack = (t: Track): void => {
      if (!t.id || !t.title || t.title === '未知曲目') return
      const key = t.id.toUpperCase()
      const orig = upperToOrig.get(key)
      if (orig && !result.has(orig)) {
        result.set(orig, { ...t, id: orig })
      }
    }

    // 1. Scan liked / user playlists first (fast and complete for collected tracks)
    if (this.bridge.hasAuthenticatedSession()) {
      try {
        const playlists = await this.getPlaylists()
        const ordered = [
          ...playlists.filter((p) => p.isLikedPlaylist),
          ...playlists.filter((p) => !p.isLikedPlaylist)
        ].slice(0, 4)
        for (const pl of ordered) {
          if (result.size >= uniqueIds.length) break
          const tracks = await this.getPlaylistTracks(pl.id).catch(() => [])
          for (const t of tracks) acceptTrack(t)
        }
      } catch {
        // continue to direct hash lookup
      }
    }

    // 2. Query KuGou audio metadata endpoint for any remaining hashes
    const remaining = uniqueIds.filter((id) => !result.has(id))
    for (let i = 0; i < remaining.length; i += 20) {
      const chunk = remaining.slice(i, i + 20)
      try {
        const res = await this.bridge
          .request('audio', { hash: chunk.join(',') })
          .catch(() => null)
        for (const raw of listOf(res)) {
          acceptTrack(mapKugouTrack(raw, this.source))
        }
      } catch {
        // continue
      }
    }

    return result
  }
}
