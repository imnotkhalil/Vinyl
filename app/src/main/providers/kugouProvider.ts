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
const KUGOU_ANDROID_UA = 'Android15-1070-11083-46-0-DiscoveryDRADProtocol-wifi'

const KUGOU_LITE_SIGN_SECRET = 'LnT6xpN3khm36zse0QzvmgTZ3waWdRSA'
const KUGOU_LITE_APPID = '3116'
const KUGOU_LITE_CLIENTVER = '11440'
const KUGOU_LITE_UA = 'Android15-1070-11083-46-0-DiscoveryDRADProtocol-wifi'
const KUGOU_TRACKER_KEY_SALT = '57ae12eb6890223e355ccfcb74edf70d'
const KUGOU_LITE_TRACKER_KEY_SALT = '185672dd44712f60bb1736df5a377e82'

function md5Hex(input: string): string {
  return createHash('md5').update(input).digest('hex')
}

function calculateKugouMid(seed: string): string {
  return BigInt(`0x${md5Hex(seed)}`).toString(10)
}

function signKugouParams(secret: string, params: Record<string, string>, bodyStr = ''): string {
  const sorted = Object.keys(params)
    .sort()
    .map((k) => `${k}=${params[k]}`)
    .join('')
  const signature = md5Hex(`${secret}${sorted}${bodyStr}${secret}`)
  return new URLSearchParams({ ...params, signature }).toString()
}

function signKugouRegisterParams(params: Record<string, string>): string {
  const sortedVals = Object.keys(params)
    .map((k) => params[k])
    .sort()
    .join('')
  const signature = md5Hex(`1014${sortedVals}1014`)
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

function buildKugouProtocolHeaders(
  dfid: string,
  mid: string,
  clienttime: string,
  router?: string
): Record<string, string> {
  return {
    'User-Agent': KUGOU_ANDROID_UA,
    dfid,
    clienttime,
    mid,
    'kg-rc': '1',
    'kg-thash': '5d816a0',
    'kg-rec': '1',
    'kg-rf': 'B9EDA08A64250DEFFBCADDEE00F8F25F',
    ...(router ? { 'x-router': router } : {})
  }
}

export class KugouProvider implements OnlineMusicProvider {
  readonly source: 'kugou' | 'kugou_lite'
  private readonly ctx: ProviderContext
  private activeQrSessions = new Map<
    string,
    { qrcodeKey: string; mid: string; dfid: string; uuid: string; expiresAt: number }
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

  private getAuthTokens(): {
    userid: string
    token: string
    cookie: string
    dfid: string
    mid: string
  } {
    const cred = this.getCred()
    const cookie = cred?.cookie ?? ''
    const map = parseCookieHeader(cookie)
    const userid = cred?.profile?.userId || map.get('KugooID') || map.get('userid') || ''
    const token = cred?.token || map.get('t') || map.get('token') || ''
    const dfid = map.get('kg_dfid') || this.cachedDfid || '-'
    const mid = map.get('kg_mid') || calculateKugouMid(`vinyl-${this.source}-${userid || 'anon'}`)
    return { userid, token, cookie, dfid, mid }
  }

  private async ensureDfid(midOverride?: string): Promise<string> {
    const { dfid: storedDfid, mid: storedMid } = this.getAuthTokens()
    if (!midOverride && storedDfid && storedDfid !== '-') {
      this.cachedDfid = storedDfid
      return storedDfid
    }
    if (!midOverride && this.cachedDfid && this.cachedDfid !== '-') return this.cachedDfid
    try {
      const mid = midOverride || storedMid || calculateKugouMid(`vinyl-${this.source}-device`)
      const qs = signKugouRegisterParams({
        appid: '1014',
        platid: '4',
        clientver: '0',
        mid,
        uuid: '-',
        userid: '0',
        'p.token': ''
      })
      const res = await fetch(`https://userservice.kugou.com/risk/v1/r_register_dev?${qs}`, {
        method: 'POST',
        headers: {
          'User-Agent': KUGOU_ANDROID_UA
        },
        body: Buffer.from(JSON.stringify({ mid, uuid: '-', appid: '1014', userid: '0' })).toString(
          'base64'
        )
      })
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const json = (await res.json().catch(() => null)) as any
      const dfid = String(json?.data?.dfid ?? '')
      if (dfid && dfid !== '-') {
        this.cachedDfid = dfid
        return dfid
      }
    } catch {
      // keep '-' fallback
    }
    return this.cachedDfid
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private async callCloudlistGateway(
    path: string,
    bodyPayload: Record<string, unknown> | null,
    extraQuery: Record<string, string> = {},
    router?: string,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    acceptJson?: (json: any) => boolean
  ): Promise<any> {
    const { userid, token, mid } = this.getAuthTokens()
    const registeredDfid = await this.ensureDfid()
    const method = bodyPayload === null ? 'GET' : 'POST'
    const bodyStr = bodyPayload === null ? '' : JSON.stringify(bodyPayload)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const isOk = (json: any) =>
      Boolean(json && Number(json.status) === 1 && json.data && (!acceptJson || acceptJson(json)))

    const attempts: Array<{
      mode: 'lite' | 'android' | 'pc' | 'web'
      appid: string
      clientver: string
      plat: string
      dfid: string
    }> = this.isLite
      ? [
          { mode: 'lite', appid: KUGOU_LITE_APPID, clientver: KUGOU_LITE_CLIENTVER, plat: '1', dfid: registeredDfid },
          { mode: 'lite', appid: KUGOU_LITE_APPID, clientver: KUGOU_LITE_CLIENTVER, plat: '1', dfid: '-' },
          { mode: 'android', appid: '1005', clientver: '20489', plat: '1', dfid: registeredDfid },
          { mode: 'pc', appid: '1001', clientver: '11583', plat: '0', dfid: registeredDfid },
          { mode: 'web', appid: '1014', clientver: '8131', plat: '4', dfid: registeredDfid }
        ]
      : [
          { mode: 'android', appid: '1005', clientver: '20489', plat: '1', dfid: registeredDfid },
          { mode: 'android', appid: '1005', clientver: '20489', plat: '1', dfid: '-' },
          { mode: 'pc', appid: '1001', clientver: '11583', plat: '0', dfid: registeredDfid },
          { mode: 'lite', appid: KUGOU_LITE_APPID, clientver: KUGOU_LITE_CLIENTVER, plat: '1', dfid: registeredDfid },
          { mode: 'web', appid: '1014', clientver: '8131', plat: '4', dfid: registeredDfid }
        ]

    for (const att of attempts) {
      try {
        const clienttime = String(Math.floor(Date.now() / 1000))
        const params: Record<string, string> = {
          ...extraQuery,
          appid: att.appid,
          clienttime,
          clientver: att.clientver,
          dfid: att.dfid,
          mid,
          plat: att.plat,
          uuid: '-',
          ...(att.mode === 'web' ? { srcappid: '2919' } : {}),
          ...(token ? { token } : {}),
          ...(userid ? { userid } : {})
        }
        const qs =
          att.mode === 'lite'
            ? signKugouLiteParams(params, bodyStr)
            : att.mode === 'web'
              ? signKugouWebParams(params, bodyStr)
              : signKugouAndroidParams(params, bodyStr)
        const headers = buildKugouProtocolHeaders(att.dfid, mid, clienttime, router)
        if (method === 'POST') {
          headers['Content-Type'] = 'application/json'
        }
        const res = await fetch(`https://gateway.kugou.com${path}?${qs}`, {
          method,
          headers,
          ...(method === 'POST' ? { body: bodyStr } : {})
        })
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const json = (await res.json().catch(() => null)) as any
        if (isOk(json)) {
          return json
        }
      } catch {
        // try next gateway mode
      }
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
    const mid = calculateKugouMid(`${Date.now()}-${Math.random()}`)
    const dfid = await this.ensureDfid(mid)
    const uuid = '-'
    const qrTargetAppId = this.isLite ? KUGOU_LITE_APPID : '1005'
    const qrTxt = `https://h5.kugou.com/apps/loginQRCode/html/index.html?appid=${qrTargetAppId}&`
    const clienttime = String(Math.floor(Date.now() / 1000))
    const qs = signKugouWebParams({
      appid: '1001',
      clienttime,
      clientver: this.isLite ? KUGOU_LITE_CLIENTVER : '20489',
      dfid,
      mid,
      plat: '4',
      qrcode_txt: qrTxt,
      srcappid: '2919',
      type: '1',
      uuid
    })
    const url = `https://login-user.kugou.com/v2/qrcode?${qs}`
    const res = await fetch(url, {
      headers: buildKugouProtocolHeaders(dfid, mid, clienttime)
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
    this.activeQrSessions.set(qrcodeKey, { qrcodeKey, mid, dfid, uuid, expiresAt })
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

    const clienttime = String(Math.floor(Date.now() / 1000))
    const qs = signKugouWebParams({
      appid: this.isLite ? KUGOU_LITE_APPID : '1005',
      clienttime,
      clientver: this.isLite ? KUGOU_LITE_CLIENTVER : '20489',
      dfid: session.dfid,
      mid: session.mid,
      plat: '4',
      qrcode: session.qrcodeKey,
      srcappid: '2919',
      uuid: session.uuid
    })
    const res = await fetch(`https://login-user.kugou.com/v2/get_userinfo_qrcode?${qs}`, {
      headers: buildKugouProtocolHeaders(session.dfid, session.mid, clienttime)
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
      const cookie = `KugooID=${userid}; t=${token}; kg_dfid=${session.dfid}; kg_mid=${session.mid}`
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
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const hasPlaylists = (j: any) => {
        const list = j?.data?.info ?? j?.data?.list ?? j?.data?.lists
        return Array.isArray(list) && list.length > 0
      }

      const json =
        (await this.callCloudlistGateway(
          '/v7/get_all_list',
          {
            userid: Number(userid) || userid,
            token,
            total_ver: 979,
            type: 2,
            page: 1,
            pagesize: 100
          },
          { userid: String(Number(userid) || userid), token },
          'cloudlist.service.kugou.com',
          hasPlaylists
        )) ??
        (await this.callCloudlistGateway(
          '/v7/get_all_list',
          {
            userid: Number(userid) || userid,
            token,
            total_ver: 0,
            type: 2,
            page: 1,
            pagesize: 50
          },
          { userid: String(Number(userid) || userid), token },
          'cloudlist.service.kugou.com',
          hasPlaylists
        )) ??
        (await this.callCloudlistGateway(
          '/v2/get_all_list',
          {
            userid: Number(userid) || userid,
            token,
            total_ver: 0,
            type: 2,
            page: 1,
            pagesize: 50
          },
          { userid: String(Number(userid) || userid), token },
          'cloudlist.service.kugou.com',
          hasPlaylists
        ))

      const rawList = json?.data?.info ?? json?.data?.list ?? json?.data?.lists ?? []
      if (!Array.isArray(rawList) || rawList.length === 0) return []

      // Filter out collected albums (handled in getAlbumShelf) and unnamed empty buckets
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const validList = rawList.filter((p: any) => {
        if (!p || (!p.name && p.listid === undefined)) return false
        const isCollectedAlbum =
          Number(p.source) === 2 &&
          (Number(p.type) === 2 || Boolean(p.musiclib_id) || Boolean(p.album_id)) &&
          !p.global_collection_id
        return !isCollectedAlbum
      })
      return validList.map((p, idx) => {
        const listid = String(p.listid ?? p.list_id ?? idx)
        const globalId = p.global_collection_id ? String(p.global_collection_id) : undefined
        const id = globalId || listid
        this.playlistMetaMap.set(id, { listid, globalId })
        const name = String(p.name ?? p.listname ?? '未命名歌单')
        const isLiked =
          Number(p.listid ?? p.list_id) === 2 ||
          name === '我喜欢' ||
          name.includes('我喜欢') ||
          (idx === 0 && name.includes('默认收藏'))
        if (isLiked) this.likedPlaylistId = id
        const isOwner =
          isLiked ||
          Number(p.type ?? 1) === 1 ||
          String(p.list_create_userid ?? '') === String(userid)
        const trackCount = Number(
          p.count ?? p.song_count ?? p.m_count ?? p.total ?? p.music_num ?? 0
        )
        return {
          id,
          source: this.source,
          title: name,
          creator: String(p.list_create_username ?? ''),
          coverUrl: isLiked ? LIKED_PLAYLIST_COVER_URL : normalizeKugouCover(p.pic),
          trackCount: Number.isFinite(trackCount) ? trackCount : 0,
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

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const hasSongs = (j: any) => {
        const list = j?.data?.songs ?? j?.data?.info
        return Array.isArray(list) && list.length > 0
      }

      // Primary: KuGouMusicApi official GET /pubsongs/v2/get_other_list_file_nofilt (pagesize <= 100!)
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const collectedSongs: any[] = []
      if (globalId) {
        const PAGE_SIZE = 100
        for (let page = 0; page < 3; page++) {
          const pageJson = await this.callCloudlistGateway(
            '/pubsongs/v2/get_other_list_file_nofilt',
            null,
            {
              area_code: '1',
              begin_idx: String(page * PAGE_SIZE),
              type: '1',
              mode: '1',
              personal_switch: '1',
              extend_fields: 'abtags,hot_cmt,popularization',
              pagesize: String(PAGE_SIZE),
              global_collection_id: globalId
            },
            undefined,
            hasSongs
          )
          const pageItems = pageJson?.data?.songs ?? pageJson?.data?.info ?? []
          if (!Array.isArray(pageItems) || pageItems.length === 0) break
          collectedSongs.push(...pageItems)
          if (pageItems.length < PAGE_SIZE) break
        }
      }

      // Fallback 1: KuGouMusicApi official POST /v4/get_list_all_file (matches playlist_track_all_new.js!)
      if (collectedSongs.length === 0) {
        const v4Json = await this.callCloudlistGateway(
          '/v4/get_list_all_file',
          {
            listid: Number(listid) || listid,
            userid: Number(userid) || userid,
            area_code: 1,
            show_relate_goods: 0,
            pagesize: 100,
            allplatform: 1,
            show_cover: 1,
            type: 0,
            token,
            page: 1
          },
          {},
          'cloudlist.service.kugou.com',
          hasSongs
        )
        const v4Items = v4Json?.data?.songs ?? v4Json?.data?.info ?? []
        if (Array.isArray(v4Items) && v4Items.length > 0) {
          collectedSongs.push(...v4Items)
        }
      }

      // Fallback 2: POST /v2/get_other_list_file on pubsongs.kugou.com
      if (collectedSongs.length === 0 && globalId) {
        const v2Json = await this.callCloudlistGateway(
          '/v2/get_other_list_file',
          {
            global_collection_id: globalId,
            pagesize: 100,
            page: 1,
            area_code: 1,
            begin_idx: 0
          },
          {
            global_collection_id: globalId,
            pagesize: '100',
            page: '1'
          },
          'pubsongs.kugou.com',
          hasSongs
        )
        const v2Items = v2Json?.data?.songs ?? v2Json?.data?.info ?? []
        if (Array.isArray(v2Items) && v2Items.length > 0) {
          collectedSongs.push(...v2Items)
        }
      }

      const songs = collectedSongs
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
        ...playlists.filter((p) => p !== liked)
      ].slice(0, 6)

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
    const { userid, token, cookie, mid } = this.getAuthTokens()
    if (!userid || !token) return null
    try {
      const dfid = await this.ensureDfid()
      const appid = this.isLite ? KUGOU_LITE_APPID : '1005'
      const clientver = '11430'
      const clienttime = String(Math.floor(Date.now() / 1000))
      const lowerHash = hash.toLowerCase()
      const keySalt = this.isLite ? KUGOU_LITE_TRACKER_KEY_SALT : KUGOU_TRACKER_KEY_SALT
      const key = md5Hex(`${lowerHash}${keySalt}${appid}${mid}${userid}`)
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
        cdnBackup: '1',
        clienttime,
        clientver,
        cmd: '26',
        dfid,
        hash: lowerHash,
        IsFreePart: '0',
        key,
        mid,
        module: '',
        page_id: this.isLite ? '967177915' : '151369488',
        pid: this.isLite ? '411' : '2',
        pidversion: '3001',
        ppage_id: this.isLite
          ? '356753938,823673182,967485191'
          : '463467626,350369493,788954147',
        quality: qualityMap[candidateQuality],
        ssa_flag: 'is_fromtrack',
        token,
        userid,
        uuid: '-',
        version: clientver
      }
      const qs = this.isLite ? signKugouLiteParams(params) : signKugouAndroidParams(params)
      const ua = this.isLite ? KUGOU_LITE_UA : KUGOU_ANDROID_UA
      const res = await fetch(`https://gateway.kugou.com/v5/url?${qs}`, {
        headers: buildKugouProtocolHeaders(dfid, mid, clienttime, 'trackercdn.kugou.com')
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
