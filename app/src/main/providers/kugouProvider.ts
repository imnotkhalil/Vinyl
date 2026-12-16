import { createHash } from 'crypto'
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
import type { OnlineMusicProvider, ProviderContext } from './types'
import { openWebLoginWindow } from './webLoginFallback'

const KUGOU_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36'

function parseCookieHeader(cookieHeader: string): Map<string, string> {
  const map = new Map<string, string>()
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=')
    if (idx <= 0) continue
    const k = part.slice(0, idx).trim()
    const v = part.slice(idx + 1).trim()
    map.set(k, v)
    // Unpack Kugou's compound `KuGoo=KugooID=...&NickName=...&Pic=...&t=...` web cookie automatically
    if (k === 'KuGoo' && v.includes('=')) {
      const decoded = (() => {
        try {
          return decodeURIComponent(v)
        } catch {
          return v
        }
      })()
      for (const pair of decoded.split('&')) {
        const eq = pair.indexOf('=')
        if (eq <= 0) continue
        const subKey = pair.slice(0, eq).trim()
        const subVal = pair.slice(eq + 1).trim()
        if (subKey && subVal && !map.has(subKey)) {
          map.set(subKey, subVal)
        }
      }
    }
  }
  return map
}

function normalizeKugouCover(url?: string): string | undefined {
  if (!url) return undefined
  return url.replace('{size}', '800').replace(/^http:/, 'https:')
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function mapKugouTrack(raw: any, source: 'kugou' | 'kugou_lite' = 'kugou'): Track {
  const hash = String(
    raw.hash ??
      raw.FileHash ??
      raw.sqhash ??
      raw.hash_320 ??
      raw.audio_info?.hash ??
      raw.relate_goods?.[0]?.hash ??
      ''
  )
  const filename = String(raw.filename ?? raw.FileName ?? raw.name ?? '')
  const parts = filename.includes(' - ') ? filename.split(' - ') : []
  const singerListName = Array.isArray(raw.singerinfo)
    ? raw.singerinfo
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        .map((s: any) => String(s?.name ?? ''))
        .filter(Boolean)
        .join(' / ')
    : ''
  const artist = String(
    raw.singername ?? raw.SingerName ?? (singerListName || parts[0]) ?? '未知艺术家'
  )
  const title = String(
    raw.songname ??
      raw.SongName ??
      (parts.length > 1 ? parts.slice(1).join(' - ') : filename) ??
      '未知曲目'
  )
  const albumId = String(raw.album_id ?? raw.AlbumID ?? raw.albuminfo?.id ?? `kg-al-${hash}`)
  const albumTitle = String(raw.album_name ?? raw.AlbumName ?? raw.albuminfo?.name ?? '未知专辑')
  const rawCover =
    raw.img ??
    raw.Image ??
    raw.cover ??
    raw.album_sizable_cover ??
    raw.trans_param?.union_cover ??
    raw.albuminfo?.cover
  const rawDuration = Number(raw.duration ?? raw.Duration ?? 0)
  const timeLenMs = Number(raw.timelen ?? raw.audio_info?.timelength ?? 0)
  return {
    id: hash || String(raw.audio_id ?? raw.mixsongid ?? title),
    source,
    title,
    artist,
    albumId,
    albumTitle,
    duration: rawDuration > 0 ? rawDuration : timeLenMs > 0 ? timeLenMs / 1000 : 0,
    coverUrl: normalizeKugouCover(typeof rawCover === 'string' ? rawCover : undefined),
    liked: false,
    extra: {
      hash,
      hash320: String(raw['320hash'] ?? raw.HQFileHash ?? raw.audio_info?.hash_320 ?? ''),
      sqhash: String(raw.sqhash ?? raw.SQFileHash ?? raw.audio_info?.hash_flac ?? ''),
      highHash: String(raw.res_hash ?? raw.audio_info?.hash_high ?? ''),
      albumAudioId: String(raw.album_audio_id ?? raw.mixsongid ?? '')
    }
  }
}

const KUGOU_WEB_SIGN_SECRET = 'NVPh5oo715z5DIWAeQlhMDsWXXQV4hwt'
const KUGOU_ANDROID_SIGN_SECRET = 'OIlwieks28dk2k092lksi2UIkp'
const KUGOU_ANDROID_UA = 'Android12-AndroidPhone-12029-201-0-Playlist-wifi'

const KUGOU_LITE_SIGN_SECRET = 'LnT6xpN3khm36zse0QzvmgTZ3waWdRSA'
const KUGOU_LITE_APPID = '3116'
const KUGOU_LITE_CLIENTVER = '11440'
const KUGOU_LITE_UA = 'Android12-AndroidPhone-11440-201-0-Playlist-wifi'
const KUGOU_TRACKER_KEY_SALT = '57ae12eb6890223e355ccfcb74edf70d'

function md5Hex(input: string): string {
  return createHash('md5').update(input).digest('hex')
}

function signKugouParams(secret: string, params: Record<string, string>, bodyStr = ''): string {
  const sorted = Object.keys(params)
    .sort()
    .map((k) => `${k}=${params[k]}`)
    .join('')
  const signature = md5Hex(`${secret}${sorted}${bodyStr}${secret}`)
  return new URLSearchParams({ ...params, signature }).toString()
}

function signKugouWebParams(params: Record<string, string>, bodyStr = ''): string {
  return signKugouParams(KUGOU_WEB_SIGN_SECRET, params, bodyStr)
}

function signKugouAndroidParams(params: Record<string, string>, bodyStr = ''): string {
  return signKugouParams(KUGOU_ANDROID_SIGN_SECRET, params, bodyStr)
}

function signKugouLiteParams(params: Record<string, string>, bodyStr = ''): string {
  return signKugouParams(KUGOU_LITE_SIGN_SECRET, params, bodyStr)
}

export class KugouProvider implements OnlineMusicProvider {
  readonly source: 'kugou' | 'kugou_lite'
  private readonly ctx: ProviderContext
  private activeQrSessions = new Map<
    string,
    { qrcodeKey: string; mid: string; uuid: string; expiresAt: number }
  >()
  private likedTrackIds = new Set<string>()
  private likedPlaylistId: string | null = null
  private playlistMetaMap = new Map<string, { listid: string; globalId?: string }>()
  private cachedDfid = '-'

  constructor(ctx: ProviderContext, source: 'kugou' | 'kugou_lite' = 'kugou') {
    this.ctx = ctx
    this.source = source
  }

  private get isLite(): boolean {
    return this.source === 'kugou_lite'
  }

  private get brandName(): string {
    return this.isLite ? '酷狗概念版' : '酷狗音乐'
  }

  private get shortBrandName(): string {
    return this.isLite ? '酷狗概念版' : '酷狗'
  }

  private getCred() {
    return this.ctx.vault.get(this.source)
  }

  private getAuthTokens(): { userid: string; token: string; cookie: string; dfid: string } {
    const cred = this.getCred()
    const cookie = cred?.cookie ?? ''
    const map = parseCookieHeader(cookie)
    const userid = cred?.profile?.userId || map.get('KugooID') || map.get('userid') || ''
    const token = cred?.token || map.get('t') || map.get('token') || ''
    const dfid = map.get('kg_dfid') || this.cachedDfid || '-'
    return { userid, token, cookie, dfid }
  }

  private async ensureDfid(): Promise<string> {
    if (this.cachedDfid && this.cachedDfid !== '-') return this.cachedDfid
    try {
      const mid = md5Hex(`vinyl-${this.source}-device-mid`)
      const uuid = md5Hex(`vinyl-${this.source}-device-uuid`)
      const qs = this.isLite
        ? signKugouLiteParams({
            appid: KUGOU_LITE_APPID,
            clientver: KUGOU_LITE_CLIENTVER,
            mid,
            platid: '4',
            uuid
          })
        : signKugouWebParams({
            appid: '1014',
            clientver: '8131',
            mid,
            platid: '4',
            srcappid: '2919',
            uuid
          })
      const res = await fetch(`https://userservice.kugou.com/risk/v1/r_register_dev?${qs}`, {
        method: 'POST',
        headers: {
          'User-Agent': this.isLite ? KUGOU_LITE_UA : KUGOU_UA,
          'Content-Type': 'application/json'
        },
        body: Buffer.from(JSON.stringify({ mid, uuid })).toString('base64')
      })
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const json = (await res.json().catch(() => null)) as any
      const dfid = String(json?.data?.dfid ?? '')
      if (dfid && dfid !== '-') {
        this.cachedDfid = dfid
      }
    } catch {
      // keep '-' fallback
    }
    return this.cachedDfid
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private async callCloudlistGateway(
    path: string,
    bodyPayload: Record<string, unknown>,
    extraQuery: Record<string, string> = {},
    router = 'cloudlist.service.kugou.com'
  ): Promise<any> {
    const { userid, token, cookie } = this.getAuthTokens()
    const dfid = await this.ensureDfid()
    const mid = md5Hex(`vinyl-${this.source}-${userid || 'anon'}`)
    const uuid = md5Hex(`vinyl-${this.source}-uuid-${userid || 'anon'}`)
    const bodyStr = JSON.stringify(bodyPayload)

    // Attempt 0 (Concept Edition): appid=3116 native gateway signature
    if (this.isLite) {
      try {
        const qs = signKugouLiteParams(
          {
            appid: KUGOU_LITE_APPID,
            clienttime: String(Math.floor(Date.now() / 1000)),
            clientver: KUGOU_LITE_CLIENTVER,
            dfid,
            mid,
            plat: '0',
            token,
            userid,
            uuid,
            ...extraQuery
          },
          bodyStr
        )
        const res = await fetch(`https://gateway.kugou.com${path}?${qs}`, {
          method: 'POST',
          headers: {
            'User-Agent': KUGOU_LITE_UA,
            'Content-Type': 'application/json',
            'x-router': router,
            Cookie: cookie
          },
          body: bodyStr
        })
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const json = (await res.json().catch(() => null)) as any
        if (json && Number(json.status) === 1 && json.data) {
          return json
        }
      } catch {
        // fall through to standard Android / Web gateway
      }
    }

    // Attempt 1: Android gateway signature (standard KuGou cloudlist v7/v4 protocol)
    try {
      const qs = signKugouAndroidParams(
        {
          appid: '1005',
          clienttime: String(Math.floor(Date.now() / 1000)),
          clientver: '12029',
          dfid,
          mid,
          plat: '0',
          token,
          userid,
          uuid,
          ...extraQuery
        },
        bodyStr
      )
      const res = await fetch(`https://gateway.kugou.com${path}?${qs}`, {
        method: 'POST',
        headers: {
          'User-Agent': KUGOU_ANDROID_UA,
          'Content-Type': 'application/json',
          'x-router': router,
          Cookie: cookie
        },
        body: bodyStr
      })
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const json = (await res.json().catch(() => null)) as any
      if (json && Number(json.status) === 1 && json.data) {
        return json
      }
    } catch {
      // fall through to Web signature
    }

    // Attempt 2: Web gateway signature (appid=1014 matching web QR & cookie sessions)
    try {
      const qs = signKugouWebParams(
        {
          appid: '1014',
          clienttime: String(Date.now()),
          clientver: '8131',
          dfid,
          mid,
          plat: '4',
          srcappid: '2919',
          token,
          userid,
          uuid,
          ...extraQuery
        },
        bodyStr
      )
      const res = await fetch(`https://gateway.kugou.com${path}?${qs}`, {
        method: 'POST',
        headers: {
          'User-Agent': KUGOU_UA,
          'Content-Type': 'application/json',
          'x-router': router,
          Referer: 'https://www.kugou.com/',
          Cookie: cookie
        },
        body: bodyStr
      })
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const json = (await res.json().catch(() => null)) as any
      if (json && Number(json.status) === 1 && json.data) {
        return json
      }
    } catch {
      // ignore
    }
    return null
  }

  async getAuthStatus(): Promise<AuthStatus> {
    const cred = this.getCred()
    if (!cred?.cookie && !cred?.token) {
      return { source: this.source, loggedIn: false }
    }
    return {
      source: this.source,
      loggedIn: true,
      profile: cred.profile,
      loginMethod: cred.loginMethod,
      updatedAt: cred.updatedAt
    }
  }

  async startQrLogin(): Promise<QrLoginSession> {
    const mid = md5Hex(`${Date.now()}-${Math.random()}`)
    const uuid = md5Hex(`${mid}-vinyl-uuid`)
    const qrAppId = this.isLite ? KUGOU_LITE_APPID : '1014'
    const qrTxt = `https://h5.kugou.com/apps/loginQRCode/html/index.html?appid=${qrAppId}&`
    const qs = this.isLite
      ? signKugouLiteParams({
          appid: KUGOU_LITE_APPID,
          clienttime: String(Math.floor(Date.now() / 1000)),
          clientver: KUGOU_LITE_CLIENTVER,
          dfid: '-',
          mid,
          plat: '4',
          qrcode_txt: qrTxt,
          type: '1',
          uuid
        })
      : signKugouWebParams({
          appid: '1014',
          clienttime: String(Date.now()),
          clientver: '8131',
          dfid: '-',
          mid,
          plat: '4',
          qrcode_txt: qrTxt,
          srcappid: '2919',
          type: '1',
          uuid
        })
    const url = `https://login-user.kugou.com/v2/qrcode?${qs}`
    const res = await fetch(url, {
      headers: {
        'User-Agent': this.isLite ? KUGOU_LITE_UA : KUGOU_UA,
        Referer: 'https://www.kugou.com/'
      }
    })
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const json = (await res.json()) as any
    const qrcodeKey = String(json?.data?.qrcode ?? '')
    const qrContent = String(json?.data?.qrcode_img ?? '')
    if (!qrcodeKey) {
      throw new Error(`获取${this.shortBrandName}二维码失败，请点击下方使用官方窗口扫码登录`)
    }
    const qrDataUrl = qrContent.startsWith('data:image')
      ? qrContent
      : await QRCode.toDataURL(`${qrTxt}qrcode=${encodeURIComponent(qrcodeKey)}`, {
          width: 240,
          margin: 2
        })
    const expiresAt = Date.now() + 180_000
    this.activeQrSessions.set(qrcodeKey, { qrcodeKey, mid, uuid, expiresAt })
    return {
      source: this.source,
      sessionId: qrcodeKey,
      qrDataUrl,
      expiresAt,
      message: `请使用${this.brandName} App 扫码登录`
    }
  }

  async pollQrLogin(sessionId: string): Promise<QrPollResult> {
    const session = this.activeQrSessions.get(sessionId)
    if (!session) return { status: 'expired', message: '二维码已失效，请刷新' }

    const qs = this.isLite
      ? signKugouLiteParams({
          appid: KUGOU_LITE_APPID,
          clienttime: String(Math.floor(Date.now() / 1000)),
          clientver: KUGOU_LITE_CLIENTVER,
          dfid: '-',
          mid: session.mid,
          plat: '4',
          qrcode: session.qrcodeKey,
          uuid: session.uuid
        })
      : signKugouWebParams({
          appid: '1014',
          clienttime: String(Date.now()),
          clientver: '8131',
          dfid: '-',
          mid: session.mid,
          plat: '4',
          qrcode: session.qrcodeKey,
          srcappid: '2919',
          uuid: session.uuid
        })
    const res = await fetch(`https://login-user.kugou.com/v2/get_userinfo_qrcode?${qs}`, {
      headers: {
        'User-Agent': this.isLite ? KUGOU_LITE_UA : KUGOU_UA,
        Referer: 'https://www.kugou.com/'
      }
    })
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const json = (await res.json()) as any
    const status = Number(json?.data?.status ?? -1)

    if (status === 0) {
      this.activeQrSessions.delete(sessionId)
      return { status: 'expired', message: '二维码已过期，请重新生成' }
    }
    if (status === 1) return { status: 'waiting', message: `等待${this.brandName} App 扫码...` }
    if (status === 2) return { status: 'scanned', message: '已扫码，请在手机端确认登录' }
    if (status === 4) {
      this.activeQrSessions.delete(sessionId)
      const data = json.data ?? {}
      const userid = String(data.userid ?? '')
      const token = String(data.token ?? '')
      const profile: AuthUserProfile = {
        userId: userid,
        nickname: String(data.nickname ?? `${this.shortBrandName}用户`),
        avatarUrl: data.pic ? String(data.pic).replace(/^http:/, 'https:') : undefined
      }
      const cookie = `KugooID=${userid}; t=${token}`
      this.ctx.vault.set({
        source: this.source,
        cookie,
        token,
        profile,
        loginMethod: 'qr',
        updatedAt: Date.now()
      })
      this.ctx.emitLibraryChanged(this.source)
      return {
        status: 'confirmed',
        message: `${this.brandName}登录成功`,
        profile
      }
    }
    return { status: 'error', message: `${this.shortBrandName}扫码校验异常，建议使用内置官方窗口登录` }
  }

  async openWebLoginFallback(): Promise<AuthStatus> {
    const extractFromCookies = (cookieHeader: string, cookieMap: Map<string, string>) => {
      const parsed = parseCookieHeader(cookieHeader)
      const userid =
        cookieMap.get('KugooID') ||
        cookieMap.get('userid') ||
        parsed.get('KugooID') ||
        parsed.get('userid') ||
        ''
      const token =
        cookieMap.get('t') ||
        cookieMap.get('token') ||
        parsed.get('t') ||
        parsed.get('token') ||
        ''
      const nickname = parsed.get('NickName') || ''
      const pic = parsed.get('Pic') || ''
      return { userid, token, nickname, pic }
    }

    const captured = await openWebLoginWindow({
      source: this.source,
      title: `${this.brandName}登录（官方窗口兜底）`,
      url: 'https://www.kugou.com/',
      cookieDomains: ['kugou.com', '.kugou.com'],
      isAuthenticated: (map) => {
        const header = Array.from(map.entries())
          .map(([k, v]) => `${k}=${v}`)
          .join('; ')
        const { userid, token } = extractFromCookies(header, map)
        return Boolean(userid && token)
      },
      parent: this.ctx.getMainWindow()
    })
    const { userid, token, nickname, pic } = extractFromCookies(
      captured.cookieHeader,
      captured.cookieMap
    )
    const profile: AuthUserProfile = {
      userId: userid,
      nickname: nickname || `${this.shortBrandName}用户 (${userid.slice(-4)})`,
      avatarUrl: pic ? pic.replace(/^http:/, 'https:') : undefined
    }
    const now = Date.now()
    this.ctx.vault.set({
      source: this.source,
      cookie: captured.cookieHeader,
      token,
      profile,
      loginMethod: 'web-fallback',
      updatedAt: now
    })
    this.ctx.emitLibraryChanged(this.source)
    return {
      source: this.source,
      loggedIn: true,
      profile,
      loginMethod: 'web-fallback',
      updatedAt: now
    }
  }

  async logout(): Promise<void> {
    this.ctx.vault.delete(this.source)
    this.playlistMetaMap.clear()
    this.likedTrackIds.clear()
    this.likedPlaylistId = null
    this.ctx.emitLibraryChanged(this.source)
  }

  async getPlaylists(): Promise<Playlist[]> {
    const { userid, token } = this.getAuthTokens()
    if (!userid || !token) return []

    try {
      const json =
        (await this.callCloudlistGateway('/v7/get_all_list', {
          userid: Number(userid) || userid,
          token,
          total_ver: 979,
          type: 2
        })) ??
        (await this.callCloudlistGateway('/v2/get_all_list', {
          userid: Number(userid) || userid,
          token,
          total_ver: 0,
          type: 2
        }))

      const rawList = json?.data?.info ?? json?.data?.list ?? []
      if (!Array.isArray(rawList) || rawList.length === 0) return []

      // Filter out Kugou internal non-playlist buckets (type 0 = default empty bucket when count 0 & unnamed)
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const validList = rawList.filter((p: any) => p && (p.name || p.listid !== undefined))
      return validList.map((p, idx) => {
        const listid = String(p.listid ?? idx)
        const globalId = p.global_collection_id ? String(p.global_collection_id) : undefined
        const id = globalId || listid
        this.playlistMetaMap.set(id, { listid, globalId })
        const name = String(p.name ?? '未命名歌单')
        const isLiked =
          Number(p.listid) === 2 || name.includes('我喜欢') || (idx === 0 && name.includes('默认收藏'))
        if (isLiked) this.likedPlaylistId = id
        const isOwner =
          isLiked ||
          Number(p.type ?? 1) === 1 ||
          String(p.list_create_userid ?? '') === String(userid)
        return {
          id,
          source: this.source,
          title: name,
          creator: String(p.list_create_username ?? ''),
          coverUrl: isLiked ? LIKED_PLAYLIST_COVER_URL : normalizeKugouCover(p.pic),
          trackCount: Number(p.count ?? 0),
          isLikedPlaylist: isLiked,
          canEdit: isOwner
        }
      })
    } catch {
      return []
    }
  }

  async addTrackToPlaylist(playlist: Playlist, track: Track): Promise<PlaylistMutationResult> {
    const { userid, token, cookie } = this.getAuthTokens()
    if (!userid || !token) {
      return { ok: false, synced: false, message: `请先登录${this.brandName}账号` }
    }
    const hash = track.extra?.hash || track.id
    const appid = this.isLite ? KUGOU_LITE_APPID : '1014'
    const clientver = this.isLite ? KUGOU_LITE_CLIENTVER : '11409'
    try {
      const res = await fetch(
        `https://cloudlist.service.kugou.com/v2/list/add_file?userid=${encodeURIComponent(userid)}&token=${encodeURIComponent(token)}&listid=${encodeURIComponent(playlist.id)}&appid=${appid}&clientver=${clientver}`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'User-Agent': this.isLite ? KUGOU_LITE_UA : KUGOU_UA,
            Cookie: cookie
          },
          body: JSON.stringify({
            data: [
              {
                name: `${track.artist} - ${track.title}`,
                hash,
                album_id: Number(track.albumId) || 0,
                mixsongid: Number(track.extra?.albumAudioId || 0)
              }
            ]
          })
        }
      )
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const json = (await res.json()) as any
      if (json?.status === 1 || json?.error_code === 0) {
        return {
          ok: true,
          synced: true,
          message: `已添加到${this.shortBrandName}歌单「${playlist.title}」`
        }
      }
      return {
        ok: false,
        synced: false,
        message: json?.error || json?.msg || `${this.brandName}暂不支持当前会话写入该歌单`
      }
    } catch {
      return { ok: false, synced: false, message: `网络异常，添加到${this.shortBrandName}歌单失败` }
    }
  }

  async createPlaylist(title: string): Promise<CreatePlaylistResult> {
    const cleanTitle = title.trim()
    if (!cleanTitle) return { ok: false, message: '请输入歌单名称' }
    const { userid, token, cookie } = this.getAuthTokens()
    if (!userid || !token) {
      return { ok: false, message: `请先登录${this.brandName}账号` }
    }
    const appid = this.isLite ? KUGOU_LITE_APPID : '1014'
    const clientver = this.isLite ? KUGOU_LITE_CLIENTVER : '11409'
    try {
      const res = await fetch(
        `https://cloudlist.service.kugou.com/v1/list/add_list?userid=${encodeURIComponent(userid)}&token=${encodeURIComponent(token)}&appid=${appid}&clientver=${clientver}`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'User-Agent': this.isLite ? KUGOU_LITE_UA : KUGOU_UA,
            Cookie: cookie
          },
          body: JSON.stringify({ name: cleanTitle, type: 1 })
        }
      )
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const json = (await res.json()) as any
      const listId = json?.data?.listid ?? json?.data?.id
      if ((json?.status === 1 || json?.error_code === 0) && listId) {
        return {
          ok: true,
          playlist: {
            id: String(listId),
            source: this.source,
            title: cleanTitle,
            trackCount: 0,
            canEdit: true
          },
          message: `已创建${this.shortBrandName}歌单「${cleanTitle}」`
        }
      }
      return {
        ok: false,
        message: json?.error || json?.msg || `创建${this.shortBrandName}歌单失败，请检查登录状态`
      }
    } catch {
      return { ok: false, message: `网络异常，创建${this.shortBrandName}歌单失败` }
    }
  }

  async getPlaylistTracks(playlistId: string): Promise<Track[]> {
    const { userid, token } = this.getAuthTokens()
    if (!userid || !token) return []

    try {
      const meta = this.playlistMetaMap.get(playlistId)
      const globalId =
        meta?.globalId || (playlistId.startsWith('collection_') ? playlistId : undefined)
      const listid = meta?.listid || playlistId

      let json = globalId
        ? await this.callCloudlistGateway(
            '/v2/get_other_list_file',
            {
              global_collection_id: globalId,
              pagesize: 300,
              page: 1,
              area_code: 1,
              begin_idx: 0
            },
            {
              global_collection_id: globalId,
              pagesize: '300',
              page: '1'
            },
            'pubsongs.kugou.com'
          )
        : null

      if (!json?.data?.songs?.length && !json?.data?.info?.length) {
        json = await this.callCloudlistGateway(
          '/v4/get_list_all_file',
          {
            userid: Number(userid) || userid,
            token,
            listid: Number(listid) || listid,
            global_collection_id: globalId || '',
            page: 1,
            pagesize: 300,
            area_code: 1
          },
          {
            listid: String(listid),
            page: '1',
            pagesize: '300'
          }
        )
      }

      const songs = json?.data?.songs ?? json?.data?.info ?? []
      if (!Array.isArray(songs)) return []
      const localCounts = this.ctx.db.getPlayCountMap(this.source)
      const isLikedList = Boolean(this.likedPlaylistId && playlistId === this.likedPlaylistId)
      return songs.map((s) => {
        const t = mapKugouTrack(s, this.source)
        t.playCount = localCounts.get(t.id) ?? 0
        t.liked = isLikedList ? true : this.likedTrackIds.has(t.id)
        if (isLikedList) this.likedTrackIds.add(t.id)
        return t
      })
    } catch {
      return []
    }
  }

  async getAlbumShelf(): Promise<AlbumShelfResult> {
    const { userid, token } = this.getAuthTokens()
    if (!userid || !token) {
      return {
        source: this.source,
        visibleAlbums: [],
        hiddenAlbums: [],
        totalCount: 0,
        maxDefaultCount: 30
      }
    }

    const playCountMap = this.ctx.db.getPlayCountMap(this.source)
    const collectedTracks: Track[] = []
    try {
      const playlists = await this.getPlaylists()
      const liked = playlists.find((p) => p.isLikedPlaylist)
      const candidates = [
        ...(liked ? [liked] : []),
        ...playlists.filter((p) => p !== liked && p.trackCount > 0)
      ].slice(0, 4)

      const seen = new Set<string>()
      for (const pl of candidates) {
        const listTracks = await this.getPlaylistTracks(pl.id)
        for (const t of listTracks) {
          if (seen.has(t.id)) continue
          seen.add(t.id)
          collectedTracks.push(t)
        }
        if (collectedTracks.length >= 240) break
      }
    } catch {
      // ignore
    }

    return buildRankedAlbumShelf({
      source: this.source,
      collectedAlbums: [],
      likedTracks: collectedTracks,
      playCountMap
    })
  }

  async getAlbumDetail(albumId: string, hintAlbum?: Album): Promise<Album | null> {
    try {
      const [infoRes, songsRes] = await Promise.all([
        fetch(`https://mobilecdn.kugou.com/api/v3/album/info?albumid=${encodeURIComponent(albumId)}`, {
          headers: { 'User-Agent': KUGOU_UA }
        }),
        fetch(
          `https://mobilecdn.kugou.com/api/v3/album/song?albumid=${encodeURIComponent(albumId)}&page=1&pagesize=100`,
          { headers: { 'User-Agent': KUGOU_UA } }
        )
      ])
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const infoJson = (await infoRes.json()) as any
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const songsJson = (await songsRes.json()) as any
      const info = infoJson?.data
      const rawSongs = songsJson?.data?.info ?? []
      const localCounts = this.ctx.db.getPlayCountMap(this.source)
      const tracks: Track[] = Array.isArray(rawSongs)
        ? rawSongs.map((s) => {
            const t = mapKugouTrack(
              {
                ...s,
                album_id: albumId,
                album_name: info?.albumname ?? hintAlbum?.title,
                img: info?.imgurl ?? hintAlbum?.coverUrl
              },
              this.source
            )
            t.playCount = localCounts.get(t.id) ?? 0
            t.liked = this.likedTrackIds.has(t.id)
            return t
          })
        : []

      return {
        id: albumId,
        source: this.source,
        title: String(info?.albumname ?? hintAlbum?.title ?? '未知专辑'),
        artist: String(info?.singername ?? hintAlbum?.artist ?? '未知艺术家'),
        coverUrl: normalizeKugouCover(info?.imgurl) ?? hintAlbum?.coverUrl,
        year: info?.publishtime ? Number(String(info.publishtime).slice(0, 4)) || undefined : hintAlbum?.year,
        trackCount: tracks.length || Number(info?.songcount ?? hintAlbum?.trackCount ?? 0),
        totalPlayCount: hintAlbum?.totalPlayCount ?? tracks.reduce((s, t) => s + (t.playCount ?? 0), 0),
        collectedTrackCount: hintAlbum?.collectedTrackCount ?? tracks.length,
        tracks
      }
    } catch {
      return hintAlbum ?? null
    }
  }

  async search(keyword: string): Promise<SearchResult> {
    const q = keyword.trim()
    if (!q) return { source: this.source, keyword, albums: [], tracks: [], playlists: [] }

    const [songRes, albumRes, playlistRes] = await Promise.allSettled([
      fetch(
        `https://mobilecdn.kugou.com/api/v3/search/song?format=json&keyword=${encodeURIComponent(q)}&page=1&pagesize=25`,
        { headers: { 'User-Agent': KUGOU_UA } }
      ).then((r) => r.json()),
      fetch(
        `https://mobilecdn.kugou.com/api/v3/search/album?format=json&keyword=${encodeURIComponent(q)}&page=1&pagesize=20`,
        { headers: { 'User-Agent': KUGOU_UA } }
      ).then((r) => r.json()),
      fetch(
        `https://mobilecdn.kugou.com/api/v3/search/special?format=json&keyword=${encodeURIComponent(q)}&page=1&pagesize=20`,
        { headers: { 'User-Agent': KUGOU_UA } }
      ).then((r) => r.json())
    ])

    const tracks: Track[] = []
    if (songRes.status === 'fulfilled') {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const list = (songRes.value as any)?.data?.info ?? []
      if (Array.isArray(list)) {
        tracks.push(
          ...list.map((raw) => {
            const t = mapKugouTrack(raw, this.source)
            t.liked = this.likedTrackIds.has(t.id)
            return t
          })
        )
      }
    }

    const albums: Album[] = []
    if (albumRes.status === 'fulfilled') {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const list = (albumRes.value as any)?.data?.info ?? []
      if (Array.isArray(list)) {
        for (const a of list) {
          albums.push({
            id: String(a.albumid),
            source: this.source,
            title: String(a.albumname ?? '未知专辑'),
            artist: String(a.singername ?? '未知艺术家'),
            coverUrl: normalizeKugouCover(a.imgurl),
            year: a.publishtime ? Number(String(a.publishtime).slice(0, 4)) || undefined : undefined,
            trackCount: Number(a.songcount ?? 0),
            totalPlayCount: 0,
            collectedTrackCount: 0
          })
        }
      }
    }

    const playlists: Playlist[] = []
    if (playlistRes.status === 'fulfilled') {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const list = (playlistRes.value as any)?.data?.info ?? []
      if (Array.isArray(list)) {
        for (const p of list) {
          playlists.push({
            id: String(p.specialid ?? ''),
            source: this.source,
            title: String(p.specialname ?? '未知歌单'),
            creator: String(p.nickname ?? ''),
            coverUrl: normalizeKugouCover(p.imgurl),
            trackCount: Number(p.songcount ?? 0)
          })
        }
      }
    }

    const artistMap = new Map<string, ArtistSummary>()
    const addArtist = (rawName: string, cover?: string, isAlbum = false) => {
      for (const part of rawName.split(/\s*(?:\/|&|,|、)\s*/)) {
        const name = part.trim()
        if (!name || name === '未知艺术家') continue
        const key = name.toLowerCase()
        const existing = artistMap.get(key)
        if (existing) {
          if (isAlbum) existing.albumCount = (existing.albumCount ?? 0) + 1
          else existing.trackCount = (existing.trackCount ?? 0) + 1
          if (!existing.avatarUrl && cover) existing.avatarUrl = cover
        } else {
          artistMap.set(key, {
            id: `${this.source}-artist-${name}`,
            source: this.source,
            name,
            avatarUrl: cover,
            albumCount: isAlbum ? 1 : 0,
            trackCount: isAlbum ? 0 : 1
          })
        }
      }
    }
    for (const a of albums) addArtist(a.artist, a.coverUrl, true)
    for (const t of tracks) addArtist(t.artist, t.coverUrl, false)
    const qLower = q.toLowerCase()
    const artists = Array.from(artistMap.values())
      .sort((a, b) => {
        const ma = a.name.toLowerCase().includes(qLower) ? 1 : 0
        const mb = b.name.toLowerCase().includes(qLower) ? 1 : 0
        if (ma !== mb) return mb - ma
        return (b.trackCount ?? 0) + (b.albumCount ?? 0) * 2 - ((a.trackCount ?? 0) + (a.albumCount ?? 0) * 2)
      })
      .slice(0, 18)

    return { source: this.source, keyword: q, albums, tracks, artists, playlists }
  }

  private async resolveTrackerV5Url(
    hash: string,
    candidateQuality: AudioQuality,
    track: Track,
    requestedQuality: AudioQuality
  ): Promise<StreamResolution | null> {
    const { userid, token, cookie } = this.getAuthTokens()
    if (!userid || !token) return null
    try {
      const dfid = await this.ensureDfid()
      const appid = this.isLite ? KUGOU_LITE_APPID : '1005'
      const clientver = this.isLite ? KUGOU_LITE_CLIENTVER : '12029'
      const mid = md5Hex(`vinyl-${this.source}-${userid}`)
      const uuid = md5Hex(`vinyl-${this.source}-uuid-${userid}`)
      const lowerHash = hash.toLowerCase()
      const key = md5Hex(`${lowerHash}${KUGOU_TRACKER_KEY_SALT}${appid}${mid}${userid}`)
      const qualityMap: Record<AudioQuality, string> = {
        hires: 'high',
        lossless: 'flac',
        high: '320',
        standard: '128'
      }
      const params: Record<string, string> = {
        album_audio_id: track.extra?.albumAudioId || '0',
        album_id: /^\d+$/.test(track.albumId) ? track.albumId : '0',
        appid,
        area_code: '1',
        behavior: 'play',
        clienttime: String(Math.floor(Date.now() / 1000)),
        clientver,
        cmd: '26',
        dfid,
        hash: lowerHash,
        key,
        mid,
        module: '',
        mtype: '0',
        pid: '2',
        pidversion: '3001',
        quality: qualityMap[candidateQuality],
        token,
        userid,
        uuid,
        version: clientver,
        vipType: '6'
      }
      const qs = this.isLite ? signKugouLiteParams(params) : signKugouAndroidParams(params)
      const ua = this.isLite ? KUGOU_LITE_UA : KUGOU_ANDROID_UA
      const res = await fetch(`https://gateway.kugou.com/v5/url?${qs}`, {
        headers: {
          'User-Agent': ua,
          'x-router': 'tracker.kugou.com',
          ...(cookie ? { Cookie: cookie } : {})
        }
      })
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const json = (await res.json().catch(() => null)) as any
      const rawUrls: string[] = [
        ...(Array.isArray(json?.url) ? json.url : []),
        ...(Array.isArray(json?.backupUrl) ? json.backupUrl : [])
      ].filter((u): u is string => typeof u === 'string' && u.startsWith('http'))
      if (rawUrls.length === 0) return null

      const extMatch = /\.([a-z0-9]+)(?:\?|$)/i.exec(rawUrls[0])
      const probed = await streamProxy.probeAndRegister(rawUrls, {
        headers: {
          'User-Agent': ua,
          ...(cookie ? { Cookie: cookie } : {})
        },
        fallbackMime: extToAudioMime(extMatch?.[1] ?? json?.extName)
      })
      if (!probed) return null

      const isPreview =
        Number(json?.free_part ?? 0) === 1 ||
        (Number(json?.timeLength ?? 0) > 0 &&
          Number(json.timeLength) <= 65_000 &&
          track.duration > 90)
      return {
        url: probed.proxyUrl,
        actualQuality: candidateQuality,
        requestedQuality,
        bitrate: json?.bitRate ? Number(json.bitRate) : undefined,
        isPreviewOnly: isPreview,
        notice: isPreview ? `当前${this.shortBrandName}账号权限下该曲目仅支持试听片段` : undefined
      }
    } catch {
      return null
    }
  }

  async resolveStreamUrl(track: Track, requestedQuality: AudioQuality): Promise<StreamResolution> {
    const { cookie } = this.getAuthTokens()
    const hashCandidates: Array<{ quality: AudioQuality; hash: string }> = []
    if (requestedQuality === 'hires' && track.extra?.highHash) {
      hashCandidates.push({ quality: 'hires', hash: track.extra.highHash })
    }
    if ((requestedQuality === 'hires' || requestedQuality === 'lossless') && track.extra?.sqhash) {
      hashCandidates.push({ quality: 'lossless', hash: track.extra.sqhash })
    }
    if (requestedQuality !== 'standard' && track.extra?.hash320) {
      hashCandidates.push({ quality: 'high', hash: track.extra.hash320 })
    }
    hashCandidates.push({ quality: 'standard', hash: track.extra?.hash || track.id })

    // Primary for Concept Edition (and logged-in Android sessions): tracker v5/url unlocks Concept Edition VIP / 每日领VIP
    let v5PreviewFallback: StreamResolution | null = null
    for (const candidate of hashCandidates) {
      if (!candidate.hash) continue
      const v5Resolved = await this.resolveTrackerV5Url(
        candidate.hash,
        candidate.quality,
        track,
        requestedQuality
      )
      if (v5Resolved && !v5Resolved.isPreviewOnly) {
        return v5Resolved
      }
      if (v5Resolved && !v5PreviewFallback) {
        v5PreviewFallback = v5Resolved
      }
    }

    for (const candidate of hashCandidates) {
      if (!candidate.hash) continue
      try {
        const res = await fetch(
          `https://wwwapi.kugou.com/yy/index.php?r=play/getdata&hash=${encodeURIComponent(candidate.hash)}&album_id=${encodeURIComponent(track.albumId)}`,
          {
            headers: {
              'User-Agent': KUGOU_UA,
              Referer: 'https://www.kugou.com/',
              Cookie: cookie || 'kg_mid=vinylplayerkugoumid'
            }
          }
        )
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const json = (await res.json()) as any
        const playUrl = json?.data?.play_url || json?.data?.play_backup_url
        if (playUrl) {
          const rawUrl = String(playUrl)
          const extMatch = /\.([a-z0-9]+)(?:\?|$)/i.exec(rawUrl)
          const probed = await streamProxy.probeAndRegister(
            [rawUrl, rawUrl.replace(/^http:/, 'https:')],
            {
              headers: {
                'User-Agent': KUGOU_UA,
                Referer: 'https://www.kugou.com/',
                ...(cookie ? { Cookie: cookie } : {})
              },
              fallbackMime: extToAudioMime(extMatch?.[1])
            }
          )
          if (probed) {
            const isPreview = Number(json?.data?.is_free_part ?? 0) === 1
            return {
              url: probed.proxyUrl,
              actualQuality: candidate.quality,
              requestedQuality,
              bitrate: json?.data?.bitrate ? Number(json.data.bitrate) * 1000 : undefined,
              isPreviewOnly: isPreview,
              notice: isPreview ? `当前${this.shortBrandName}账号权限下该曲目仅支持试听片段` : undefined
            }
          }
        }
      } catch {
        // try next hash
      }
    }

    if (v5PreviewFallback) {
      return v5PreviewFallback
    }

    throw new Error(`无法获取该${this.shortBrandName}曲目的可播放音频流（请确认账号已登录且具备对应权限）`)
  }

  async getLyrics(track: Track): Promise<LyricResult> {
    const hash = track.extra?.hash || track.id
    const cacheKey = `kugou::${hash}`
    const cached = this.ctx.cache.getLyric(cacheKey)
    if (cached) {
      return { lines: parseLrc(cached), raw: cached, source: 'cache' }
    }

    try {
      const searchRes = await fetch(
        `https://krcs.kugou.com/search?ver=1&man=yes&client=mobi&keyword=${encodeURIComponent(`${track.artist} - ${track.title}`)}&hash=${encodeURIComponent(hash)}`,
        { headers: { 'User-Agent': KUGOU_UA } }
      )
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const searchJson = (await searchRes.json()) as any
      const first = searchJson?.candidates?.[0]
      if (!first?.id || !first?.accesskey) return { lines: [], source: 'none' }

      const dlRes = await fetch(
        `https://krcs.kugou.com/download?ver=1&client=pc&id=${encodeURIComponent(first.id)}&accesskey=${encodeURIComponent(first.accesskey)}&fmt=lrc&charset=utf8`,
        { headers: { 'User-Agent': KUGOU_UA } }
      )
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const dlJson = (await dlRes.json()) as any
      if (dlJson?.content) {
        const lrc = Buffer.from(String(dlJson.content), 'base64').toString('utf-8')
        this.ctx.cache.putLyric(cacheKey, lrc)
        return { lines: parseLrc(lrc), raw: lrc, source: 'online' }
      }
    } catch {
      // ignore
    }
    return { lines: [], source: 'none' }
  }

  async getArtistDetail(artistName: string): Promise<ArtistDetail | null> {
    const cleanName = artistName.trim()
    if (!cleanName) return null
    try {
      const res = await this.search(cleanName)
      const norm = cleanName.toLowerCase()
      const matchedTracks = res.tracks.filter((t) => t.artist.toLowerCase().includes(norm))
      const matchedAlbums = res.albums
        .filter((a) => a.artist.toLowerCase().includes(norm))
        .sort((a, b) => (b.year ?? 0) - (a.year ?? 0))
      const tracks = matchedTracks.length > 0 ? matchedTracks : res.tracks
      const albums = matchedAlbums.length > 0 ? matchedAlbums : res.albums
      return {
        id: `${this.source}-artist-${cleanName}`,
        source: this.source,
        name: cleanName,
        avatarUrl: albums[0]?.coverUrl ?? tracks[0]?.coverUrl,
        bio: `${cleanName} · ${this.brandName}曲库精选热门单曲与发行专辑。`,
        hotTracks: tracks.slice(0, 30),
        albums
      }
    } catch {
      return null
    }
  }

  async getExploreFeed(refreshSeed = 0): Promise<ExploreFeed> {
    const dateLabel = getTodayDateLabel()
    const auth = await this.getAuthStatus()
    if (!auth.loggedIn) {
      return {
        source: this.source,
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

    const playlists = await this.getPlaylists().catch(() => [] as Playlist[])
    const liked = playlists.find((p) => p.isLikedPlaylist) ?? playlists[0]
    const likedTracks = liked ? await this.getPlaylistTracks(liked.id).catch(() => [] as Track[]) : []
    const recentRows = this.ctx.db.getRecentPlayCounts(this.source, 30)
    const allCounts = this.ctx.db.getPlayCountMap(this.source)

    const likedById = new Map(likedTracks.map((t) => [t.id, t]))
    let top30Days: Track[] = []
    for (const row of recentRows) {
      const found = likedById.get(row.trackId)
      if (found) top30Days.push({ ...found, playCount: row.count })
    }
    if (top30Days.length < 10) {
      top30Days = dedupeTracks([...top30Days, ...likedTracks.slice(0, 20)]).slice(0, 20)
    }

    const tasteProfile = analyzeTasteProfile(likedTracks, allCounts)
    const queries = seededShuffle(
      [...tasteProfile.similarArtists.slice(0, 3), ...tasteProfile.topArtists.slice(0, 2)],
      `${dateLabel}::kg::${refreshSeed}`
    ).slice(0, 3)

    const results = await Promise.all(queries.map((q) => this.search(q).catch(() => null)))
    const discoveredTracks: Track[] = []
    for (const r of results) {
      if (r?.tracks) discoveredTracks.push(...r.tracks.slice(0, 12))
    }

    const likedKeys = new Set(likedTracks.map(trackDedupKey))
    const freshDiscovered = discoveredTracks.filter((t) => !likedKeys.has(trackDedupKey(t)))

    const guessYouLike = dedupeTracks([
      ...seededShuffle(freshDiscovered, `${dateLabel}::kg-g::${refreshSeed}`),
      ...seededShuffle(likedTracks, `${dateLabel}::kg-gl::${refreshSeed}`)
    ]).slice(0, 18)

    const daily30 = dedupeTracks([
      ...seededShuffle(freshDiscovered, `${dateLabel}::kg-d::${refreshSeed}`).slice(0, 18),
      ...seededShuffle(likedTracks, `${dateLabel}::kg-dl::${refreshSeed}`)
    ]).slice(0, 30)

    const similarTracks = dedupeTracks(
      seededShuffle(freshDiscovered, `${dateLabel}::kg-s::${refreshSeed}`)
    ).slice(0, 20)

    return {
      source: this.source,
      generatedAt: Date.now(),
      dateLabel,
      guessYouLike,
      daily30,
      top30Days,
      similarTracks,
      similarPlaylists: playlists.filter((p) => !p.isLikedPlaylist).slice(0, 8),
      tasteProfile
    }
  }

  async getGuessYouLikeBatch(excludeSongIds: string[] = []): Promise<Track[]> {
    const feed = await this.getExploreFeed(Math.floor(Math.random() * 1000))
    const excludeSet = new Set(excludeSongIds)
    return dedupeTracks([...feed.guessYouLike, ...feed.similarTracks])
      .filter((t) => !excludeSet.has(t.id))
      .slice(0, 12)
  }
}
