import { createHash, randomBytes } from 'crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'http'
import { shell } from 'electron'
import { LIKED_PLAYLIST_COVER_URL } from '../../shared/likedCover'
import type {
  Album,
  AlbumShelfResult,
  ArtistDetail,
  AudioQuality,
  AuthStatus,
  AuthUserProfile,
  CreatePlaylistResult,
  ExploreFeed,
  LyricLine,
  LyricResult,
  Playlist,
  PlaylistMutationResult,
  QrLoginSession,
  QrPollResult,
  SearchResult,
  StreamResolution,
  Track
} from '../../shared/types'
import { buildRankedAlbumShelf } from '../domain/albumAggregator'
import { dedupeTracks, getTodayDateLabel, seededShuffle } from '../domain/exploreTaste'
import { fetchLrclibLyrics } from './sharedLyrics'
import { SPOTIFY_CLIENT_ID, SpotifyAudioManager } from './spotifyAudio'
import type { LikeSyncResult, OnlineMusicProvider, ProviderContext } from './types'

const SPOTIFY_OAUTH_PORT = 5588
const SPOTIFY_REDIRECT_URI = `http://127.0.0.1:${SPOTIFY_OAUTH_PORT}/login`
const SPOTIFY_AUTHORIZE_URL = 'https://accounts.spotify.com/authorize'
const SPOTIFY_TOKEN_URL = 'https://accounts.spotify.com/api/token'
const SPOTIFY_QUERY_URL = 'https://api-partner.spotify.com/pathfinder/v2/query'
const SPOTIFY_SPCLIENT_URL = 'https://spclient.wg.spotify.com'

const OAUTH_ATTEMPT_MS = 10 * 60 * 1000
const REQUEST_TIMEOUT_MS = 30 * 1000
const RENEW_AHEAD_MS = 60 * 1000
const ACCOUNT_MAX_AGE_MS = 10 * 60 * 1000
const PLAN_RECHECK_MS = 30 * 1000

const SPOTIFY_LIKED_ID = 'liked'
const TRACK_ID_RE = /^[0-9A-Za-z]{22}$/
const MADE_FOR_YOU_URI = 'spotify:page:0JQ5DAt0tbjZptfcdMSKl3'

const SPOTIFY_SCOPES = [
  'app-remote-control',
  'playlist-modify',
  'playlist-modify-private',
  'playlist-modify-public',
  'playlist-read',
  'playlist-read-collaborative',
  'playlist-read-private',
  'streaming',
  'ugc-image-upload',
  'user-follow-modify',
  'user-follow-read',
  'user-library-modify',
  'user-library-read',
  'user-modify',
  'user-modify-playback-state',
  'user-modify-private',
  'user-personalized',
  'user-read-birthdate',
  'user-read-currently-playing',
  'user-read-email',
  'user-read-play-history',
  'user-read-playback-position',
  'user-read-playback-state',
  'user-read-private',
  'user-read-recently-played',
  'user-top-read'
].join(' ')

// Folia-verified Pathfinder persisted query hashes
const QUERIES = {
  home: '3357ffed7961629ba92b4e0a41514e4d5004a14355c964c23ce442205c9e44a1',
  homeSection: 'd62af2714f2623c923cc9eeca4b9545b4363abaa9188a9e94e2b63b823419a2c',
  browsePage: 'f5c4e6d668f5716464a231c1cc8b22c1cbf6ad68b09929fd7de813a30581298b',
  queryWhatsNewFeed: '3b53dede3c6054e8b7c962dd280eb6761c5d1c82b06b039f4110d76a62b4966b',
  profileAttributes: '53bcb064f6cd18c23f752bc324a791194d20df612d8e1239c735144ab0399ced',
  libraryV3: '390c78e5b951029bad359785e69b07b536a509c581cbcd0aded5e5067f187455',
  fetchLibraryTracks: '087278b20b743578a6262c2b0b4bcd20d879c503cc359a2285baf083ef944240',
  fetchPlaylist: 'cd2275433b29f7316176e7b5b5e098ae7744724e1a52d63549c76636b3257749',
  getAlbum: 'b9bfabef66ed756e5e13f68a942deb60bd4125ec1f1be8cc42769dc0259b4b10',
  queryArtistOverview: '7f86ff63e38c24973a2842b672abe44c910c1973978dc8a4a0cb648edef34527',
  queryArtistDiscographyAll: '5e07d323febb57b4a56a42abbf781490e58764aa45feb6e3dc0591564fc56599',
  searchTracks: 'bc1ca2fcd0ba1013a0fc88e6cc4f190af501851e3dafd3e1ef85840297694428',
  getTrack: '612585ae06ba435ad26369870deaae23b5c8800a256cd8a57e08eddc25a37294',
  areEntitiesInLibrary: '134337999233cc6fdd6b1e6dbf94841409f04a946c5c7b744b09ba0dfe5a85ed'
} as const

const MUTATIONS = {
  addToLibrary: '896ebcb47815681340860d121cb5d494e157e2a78d3950385cd54e0393c67148',
  removeFromLibrary: '896ebcb47815681340860d121cb5d494e157e2a78d3950385cd54e0393c67148',
  addItemsToRootlist: 'bd9c5cae1ee80ebca05d7ed12fd394216f49a20ce72d9dc762868df0f14522ea',
  removeItemsFromRootlist: '3422f1866532820a1d8d0560f88542dbdbd35d0377ee5ecd49593590f5f1e86b',
  addToPlaylist: '47b2a1234b17748d332dd0431534f22450e9ecbb3d5ddcdacbd83368636a0990',
  removeFromPlaylist: '47b2a1234b17748d332dd0431534f22450e9ecbb3d5ddcdacbd83368636a0990'
} as const

type QueryName = keyof typeof QUERIES
type MutationName = keyof typeof MUTATIONS

interface SpotifyPkceSession {
  version: 2
  access_token: string
  refresh_token: string
  expires_at: number
  premium?: boolean
  planLabel?: string
}

interface SpotifyPicture {
  url?: string
  width?: number | null
}

interface SpotifyArtistRow {
  uri?: string
  profile?: { name?: string }
  visuals?: { avatarImage?: { sources?: SpotifyPicture[] } | null }
}

interface SpotifyTrackRaw {
  __typename?: string
  uri?: string
  name?: string
  artists?: { items?: SpotifyArtistRow[] }
  albumOfTrack?: {
    uri?: string
    name?: string
    coverArt?: { sources?: SpotifyPicture[] }
    date?: { isoString?: string; year?: number }
  }
  duration?: { totalMilliseconds?: number }
  trackDuration?: { totalMilliseconds?: number }
  trackNumber?: number
}

interface SpotifyAlbumRaw {
  __typename?: string
  uri?: string
  name?: string
  coverArt?: { sources?: SpotifyPicture[] }
  artists?: { items?: SpotifyArtistRow[] }
  date?: { isoString?: string; year?: number }
  albumType?: string
  tracks?: { totalCount?: number }
  tracksV2?: { totalCount?: number; items?: Array<{ track?: SpotifyTrackRaw }> }
}

interface SpotifyPlaylistRaw {
  __typename?: string
  uri?: string
  name?: string
  description?: string
  images?: { items?: Array<{ sources?: SpotifyPicture[] }> }
  ownerV2?: { data?: { name?: string; username?: string } }
  currentUserCapabilities?: { canEditItems?: boolean }
  content?: {
    totalCount?: number
    items?: Array<{ uid?: string; itemV2?: { data?: SpotifyTrackRaw } }>
  }
}

function base64url(buf: Buffer): string {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function spotifyId(uri: unknown, kind: 'track' | 'album' | 'artist' | 'playlist'): string {
  if (typeof uri !== 'string') return ''
  const match = new RegExp(`^spotify:(?:user:[^:]+:)?${kind}:([0-9A-Za-z]{22})$`).exec(uri)
  return match?.[1] ?? ''
}

function bestPictureUrl(sources?: SpotifyPicture[]): string | undefined {
  if (!Array.isArray(sources) || sources.length === 0) return undefined
  let best: SpotifyPicture | null = null
  for (const s of sources) {
    if (s?.url && (!best || (s.width ?? 0) > (best.width ?? 0))) {
      best = s
    }
  }
  return best?.url || undefined
}

function plainText(html?: string): string {
  return (html ?? '')
    .replace(/<[^>]+>/g, '')
    .replace(
      /&(amp|lt|gt|quot|#x27|#39);/g,
      (_all, name: string) =>
        ({ amp: '&', lt: '<', gt: '>', quot: '"', '#x27': "'", '#39': "'" })[name] ?? ''
    )
}

function parseSession(raw?: string): SpotifyPkceSession | null {
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as Partial<SpotifyPkceSession>
    if (
      parsed &&
      parsed.version === 2 &&
      typeof parsed.access_token === 'string' &&
      parsed.access_token &&
      typeof parsed.refresh_token === 'string' &&
      parsed.refresh_token &&
      typeof parsed.expires_at === 'number'
    ) {
      return parsed as SpotifyPkceSession
    }
  } catch {
    // older cookie-only session format -> requires clean PKCE login
  }
  return null
}

function mapPathfinderTrack(
  raw: SpotifyTrackRaw | null | undefined,
  beside: { uri?: string; fallbackAlbum?: Partial<Album>; trackNo?: number } = {}
): Track | null {
  const id = spotifyId(raw?.uri ?? beside.uri, 'track')
  if (!raw || !id || !raw.name || (raw.__typename && raw.__typename !== 'Track')) return null

  const artistItems = (raw.artists?.items ?? []).filter((a) => a?.profile?.name)
  const artistNames = artistItems.map((a) => a.profile!.name!.trim()).filter(Boolean)
  const artistIds = artistItems.map((a) => spotifyId(a.uri, 'artist')).filter(Boolean)
  const albumId =
    spotifyId(raw.albumOfTrack?.uri, 'album') || beside.fallbackAlbum?.id || `single:${id}`
  const albumTitle = raw.albumOfTrack?.name || beside.fallbackAlbum?.title || 'Single'
  const coverUrl =
    bestPictureUrl(raw.albumOfTrack?.coverArt?.sources) ?? beside.fallbackAlbum?.coverUrl
  const durationMs = Math.max(
    0,
    Number(raw.duration?.totalMilliseconds ?? raw.trackDuration?.totalMilliseconds) || 0
  )

  return {
    id,
    source: 'spotify',
    title: raw.name,
    artist: artistNames.join(' / ') || '未知歌手',
    albumId,
    albumTitle,
    duration: Math.round(durationMs / 1000),
    trackNo: raw.trackNumber ?? beside.trackNo,
    coverUrl,
    extra: {
      spotifyUri: `spotify:track:${id}`,
      ...(artistIds[0] ? { artistId: artistIds[0] } : {}),
      ...(artistIds.length > 0 ? { artistIds: artistIds.join(',') } : {})
    }
  }
}

function mapPathfinderAlbum(raw: SpotifyAlbumRaw | null | undefined): Album | null {
  const id = spotifyId(raw?.uri, 'album')
  if (!raw || !id || (raw.__typename && raw.__typename !== 'Album')) return null
  const artistNames = (raw.artists?.items ?? [])
    .map((a) => a?.profile?.name?.trim())
    .filter((n): n is string => Boolean(n))
  const year =
    raw.date?.year ??
    (raw.date?.isoString ? Number(String(raw.date.isoString).slice(0, 4)) || undefined : undefined)

  return {
    id,
    source: 'spotify',
    title: raw.name || '未命名专辑',
    artist: artistNames.join(' / ') || '未知歌手',
    coverUrl: bestPictureUrl(raw.coverArt?.sources),
    year,
    trackCount: raw.tracksV2?.totalCount ?? raw.tracks?.totalCount ?? 0,
    totalPlayCount: 0,
    collectedTrackCount: 0,
    tracks: []
  }
}

function mapPathfinderPlaylist(raw: SpotifyPlaylistRaw | null | undefined): Playlist | null {
  const id = spotifyId(raw?.uri, 'playlist')
  if (!raw || !id || (raw.__typename && raw.__typename !== 'Playlist')) return null
  const firstImage = raw.images?.items?.[0]?.sources
  return {
    id,
    source: 'spotify',
    title: raw.name || '未命名歌单',
    creator: raw.ownerV2?.data?.name || 'Spotify',
    coverUrl: bestPictureUrl(firstImage),
    trackCount: raw.content?.totalCount ?? 0,
    canEdit: raw.currentUserCapabilities?.canEditItems === true
  }
}

function callbackHtml(title: string, subtitle: string, ok: boolean): string {
  const accent = ok ? '#1db954' : '#f87171'
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>Vinyl · Spotify</title></head>
<body style="margin:0;min-height:100vh;display:grid;place-items:center;background:radial-gradient(circle at 50% 35%,#14291d 0%,#0b0d10 70%);color:#f4f7f5;font:15px/1.6 system-ui,-apple-system,sans-serif">
<div style="text-align:center;padding:32px 38px;border-radius:20px;background:rgba(255,255,255,0.06);border:1px solid rgba(255,255,255,0.12);backdrop-filter:blur(20px);max-width:420px">
<div style="width:44px;height:44px;margin:0 auto 14px;border-radius:999px;background:${accent};color:#06120a;display:grid;place-items:center;font-weight:800;font-size:20px">${ok ? '✓' : '!'}</div>
<div style="font-size:18px;font-weight:600;margin-bottom:6px">${title}</div>
<div style="font-size:13px;color:rgba(255,255,255,0.68)">${subtitle}</div>
</div></body></html>`
}

interface PendingAuthAttempt {
  server: Server
  timer: ReturnType<typeof setTimeout>
  cancel: (reason: Error) => void
}

/**
 * Folia-architecture Spotify provider:
 * - Sign-in via official Desktop OAuth 2.0 + PKCE in the user's real browser (`127.0.0.1:5588/login`).
 * - Library, playlists, albums, artists, search & explore via Pathfinder GraphQL (`api-partner.spotify.com`)
 *   and `spclient.wg.spotify.com` (bypassing public Web API 429 limits cleanly).
 * - Full Premium/Family streaming playback via `@lox-audioserver/node-librespot` AES-128-CTR Range decryption.
 */
export class SpotifyProvider implements OnlineMusicProvider {
  readonly source = 'spotify' as const
  private readonly ctx: ProviderContext
  private readonly audio: SpotifyAudioManager

  private renewing: { refreshToken: string; promise: Promise<string> } | null = null
  private pendingAuth: PendingAuthAttempt | null = null
  private accountCheckedAt = 0
  private accountCheckPromise: Promise<void> | null = null
  private planKnown = false
  private lastPlanWords = ''

  constructor(ctx: ProviderContext) {
    this.ctx = ctx
    this.audio = new SpotifyAudioManager(() => this.getAccessToken())
  }

  private getSession(): SpotifyPkceSession | null {
    const cred = this.ctx.vault.get('spotify')
    if (!cred) return null
    return parseSession(cred.token) ?? parseSession(cred.cookie)
  }

  private saveSession(session: SpotifyPkceSession, profileOverride?: AuthUserProfile): void {
    const existing = this.ctx.vault.get('spotify')
    const serialized = JSON.stringify(session)
    this.ctx.vault.set({
      source: 'spotify',
      cookie: serialized,
      token: serialized,
      profile: profileOverride ?? existing?.profile ?? { userId: 'spotify', nickname: 'Spotify 用户' },
      loginMethod: 'web-fallback',
      updatedAt: Date.now()
    })
  }

  private clearSession(): void {
    this.ctx.vault.delete('spotify')
    this.audio.clear()
    this.accountCheckedAt = 0
    this.planKnown = false
  }

  private async exchangeTokens(
    fields: Record<string, string>,
    keptRefreshToken?: string
  ): Promise<SpotifyPkceSession> {
    const res = await fetch(SPOTIFY_TOKEN_URL, {
      method: 'POST',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: SPOTIFY_CLIENT_ID, ...fields }).toString()
    })
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const body = (await res.json().catch(() => null)) as any
    if (body?.error === 'invalid_grant') {
      const err = new Error('Spotify 登录已失效，请重新授权登录') as Error & { authExpired?: boolean }
      err.authExpired = true
      throw err
    }
    const refreshToken = body?.refresh_token ?? keptRefreshToken
    if (!res.ok || typeof body?.access_token !== 'string' || typeof refreshToken !== 'string') {
      throw new Error(`Spotify 令牌交换失败（HTTP ${res.status}${body?.error ? ` · ${body.error}` : ''}）`)
    }
    return {
      version: 2,
      access_token: body.access_token,
      refresh_token: refreshToken,
      expires_at: Date.now() + Math.max(60, Number(body.expires_in) || 3600) * 1000
    }
  }

  private async renewAccessToken(session: SpotifyPkceSession): Promise<string> {
    const rt = session.refresh_token
    if (this.renewing?.refreshToken === rt) return this.renewing.promise

    const promise = this.exchangeTokens(
      { grant_type: 'refresh_token', refresh_token: rt },
      rt
    )
      .then((fresh) => {
        const current = this.getSession()
        if (current?.refresh_token === rt) {
          this.saveSession({
            ...fresh,
            premium: current.premium,
            planLabel: current.planLabel
          })
        }
        return fresh.access_token
      })
      .catch((err) => {
        if ((err as { authExpired?: boolean })?.authExpired && this.getSession()?.refresh_token === rt) {
          this.clearSession()
          this.ctx.emitLibraryChanged('spotify')
        }
        throw err
      })
      .finally(() => {
        if (this.renewing?.promise === promise) this.renewing = null
      })

    this.renewing = { refreshToken: rt, promise }
    return promise
  }

  private async getAccessToken(forceRefresh = false): Promise<string> {
    const session = this.getSession()
    if (!session) {
      throw new Error('请先授权登录 Spotify')
    }
    if (!forceRefresh && session.expires_at - Date.now() > RENEW_AHEAD_MS) {
      return session.access_token
    }
    return this.renewAccessToken(session)
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private async callAuthed(
    url: string,
    opts: {
      method?: string
      headers?: Record<string, string>
      body?: string
      tokenOverride?: string
      absent?: unknown
    } = {}
  ): Promise<any> {
    const send = async (bearer: string) =>
      fetch(url, {
        method: opts.method ?? 'GET',
        body: opts.body,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        headers: {
          Accept: 'application/json',
          'Accept-Language': 'zh-CN',
          ...(opts.headers ?? {}),
          Authorization: `Bearer ${bearer}`
        }
      })

    let res = await send(opts.tokenOverride ?? (await this.getAccessToken()))
    if (res.status === 401 && !opts.tokenOverride) {
      res = await send(await this.getAccessToken(true))
    }
    if (res.status === 404 && opts.absent !== undefined) {
      return opts.absent
    }
    if (!res.ok) {
      throw new Error(`Spotify 接口返回 HTTP ${res.status}`)
    }
    return res.json()
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private async queryPathfinder(
    name: QueryName,
    variables: Record<string, unknown> = {},
    tokenOverride?: string
  ): Promise<any> {
    const answer = await this.callAuthed(SPOTIFY_QUERY_URL, {
      method: 'POST',
      tokenOverride,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        variables,
        operationName: name,
        extensions: { persistedQuery: { version: 1, sha256Hash: QUERIES[name] } }
      })
    })
    if (!answer?.data) {
      const msg = Array.isArray(answer?.errors)
        ? answer.errors.map((e: { message?: string }) => e?.message).filter(Boolean).join(' | ')
        : ''
      throw new Error(`Spotify Pathfinder 查询 ${name} 失败${msg ? `：${msg}` : ''}`)
    }
    return answer.data
  }

  private async mutatePathfinder(
    name: MutationName,
    variables: Record<string, unknown>
  ): Promise<void> {
    const answer = await this.callAuthed(SPOTIFY_QUERY_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        variables,
        operationName: name,
        extensions: { persistedQuery: { version: 1, sha256Hash: MUTATIONS[name] } }
      })
    })
    const refused = Array.isArray(answer?.errors) && answer.errors.length > 0
    const results = answer?.data && typeof answer.data === 'object' ? Object.values(answer.data) : []
    if (refused || results.length === 0 || results.some((r) => r === null)) {
      throw new Error(`Spotify 同步操作 ${name} 未成功`)
    }
  }

  private async readAccount(tokenOverride?: string): Promise<{
    profile: AuthUserProfile
    premium?: boolean
    planLabel: string
  }> {
    const [profileData, state] = await Promise.all([
      this.queryPathfinder('profileAttributes', {}, tokenOverride),
      this.callAuthed(`${SPOTIFY_SPCLIENT_URL}/melody/v1/product_state?market=from_token`, {
        tokenOverride
      }).catch(() => null)
    ])

    const me = profileData?.me?.profile
    const username = typeof me?.username === 'string' && me.username ? me.username : 'spotify'
    const nickname = String(me?.name || username || 'Spotify 用户').trim()
    const avatarUrl = bestPictureUrl(me?.avatar?.sources)
    const premium = state ? state.catalogue === 'premium' || state.product === 'premium' : undefined
    this.lastPlanWords = state ? `${state.catalogue ?? ''}/${state.product ?? ''}` : ''
    const planLabel = premium === true ? 'Premium' : premium === false ? 'Free' : ''

    const profile: AuthUserProfile = {
      userId: createHash('sha256').update(username).digest('hex').slice(0, 24),
      nickname,
      avatarUrl,
      ...(planLabel ? { vipLabel: planLabel } : {})
    }
    return { profile, premium, planLabel }
  }

  private refreshAccount(maxAgeMs = ACCOUNT_MAX_AGE_MS): Promise<void> {
    const session = this.getSession()
    if (!session) return Promise.resolve()
    if (this.accountCheckPromise) return this.accountCheckPromise
    if (Date.now() - this.accountCheckedAt < maxAgeMs) return Promise.resolve()
    this.accountCheckedAt = Date.now()

    const job = this.readAccount()
      .then(({ profile, premium, planLabel }) => {
        const current = this.getSession()
        if (!current || current.refresh_token !== session.refresh_token) return
        this.planKnown = premium !== undefined
        this.saveSession(
          {
            ...current,
            premium: premium ?? current.premium,
            planLabel: planLabel || current.planLabel
          },
          profile
        )
      })
      .catch(() => {
        this.planKnown = false
      })
      .finally(() => {
        if (this.accountCheckPromise === job) this.accountCheckPromise = null
      })

    this.accountCheckPromise = job
    return job
  }

  private cancelPendingAuth(reason?: Error): void {
    const current = this.pendingAuth
    if (!current) return
    this.pendingAuth = null
    clearTimeout(current.timer)
    try {
      current.server.close()
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ;(current.server as any).closeAllConnections?.()
    } catch {
      // ignore
    }
    if (reason) current.cancel(reason)
  }

  async getAuthStatus(): Promise<AuthStatus> {
    const cred = this.ctx.vault.get('spotify')
    if (!cred) return { source: 'spotify', loggedIn: false }

    const session = this.getSession()
    if (!session) {
      // Legacy web-cookie session cannot call Pathfinder/librespot -> clear cleanly so user signs in via PKCE
      this.clearSession()
      return { source: 'spotify', loggedIn: false }
    }

    // Refresh profile/plan in background at most once every 10 minutes
    void this.refreshAccount()

    return {
      source: 'spotify',
      loggedIn: true,
      profile: cred.profile ?? { userId: 'spotify', nickname: 'Spotify 用户' },
      loginMethod: 'web-fallback',
      updatedAt: cred.updatedAt
    }
  }

  async startQrLogin(): Promise<QrLoginSession> {
    throw new Error('Spotify 采用系统浏览器 OAuth 2.0 授权登录，请点击下方登录按钮')
  }

  async pollQrLogin(): Promise<QrPollResult> {
    return { status: 'error', message: '请使用系统浏览器完成 Spotify 授权登录' }
  }

  async openWebLoginFallback(): Promise<AuthStatus> {
    // Cancel any previous pending attempt listening on 127.0.0.1:5588
    this.cancelPendingAuth(new Error('已重新发起 Spotify 授权登录'))

    const verifier = base64url(randomBytes(64))
    const challenge = base64url(createHash('sha256').update(verifier).digest())
    const state = base64url(randomBytes(16))

    const authUrl = `${SPOTIFY_AUTHORIZE_URL}?${new URLSearchParams({
      response_type: 'code',
      client_id: SPOTIFY_CLIENT_ID,
      redirect_uri: SPOTIFY_REDIRECT_URI,
      scope: SPOTIFY_SCOPES,
      code_challenge_method: 'S256',
      code_challenge: challenge,
      state
    }).toString()}`

    return new Promise<AuthStatus>((resolve, reject) => {
      let settled = false
      let settlingCallback = false

      const finish = (err?: Error, status?: AuthStatus) => {
        if (settled) return
        settled = true
        this.cancelPendingAuth()
        if (err) reject(err)
        else resolve(status!)
      }

      const server = createServer((req: IncomingMessage, res: ServerResponse) => {
        let parsedUrl: URL | null = null
        try {
          parsedUrl = new URL(req.url ?? '/', SPOTIFY_REDIRECT_URI)
        } catch {
          parsedUrl = null
        }
        if (!parsedUrl || req.method !== 'GET' || parsedUrl.pathname !== '/login') {
          res.writeHead(404).end()
          return
        }

        const headers = {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
          Connection: 'close'
        }

        if (parsedUrl.searchParams.get('state') !== state) {
          res
            .writeHead(200, headers)
            .end(callbackHtml('授权状态已过期', '请返回 Vinyl 重新发起 Spotify 登录。', false))
          return
        }
        if (settlingCallback) {
          res.writeHead(404).end()
          return
        }
        settlingCallback = true

        const code = parsedUrl.searchParams.get('code')
        if (!code) {
          const errParam = parsedUrl.searchParams.get('error')
          const msg =
            errParam === 'access_denied'
              ? '你取消了 Spotify 授权登录'
              : `Spotify 授权未完成${errParam ? `（${errParam}）` : ''}`
          res.writeHead(200, headers).end(callbackHtml('授权未完成', '请返回 Vinyl 重试。', false))
          finish(new Error(msg))
          return
        }

        void (async () => {
          try {
            const tokens = await this.exchangeTokens({
              grant_type: 'authorization_code',
              code,
              redirect_uri: SPOTIFY_REDIRECT_URI,
              code_verifier: verifier
            })
            const account = await this.readAccount(tokens.access_token)
            this.planKnown = account.premium !== undefined
            this.accountCheckedAt = account.premium === undefined ? 0 : Date.now()
            this.audio.clear()
            this.saveSession(
              {
                ...tokens,
                premium: account.premium === true,
                planLabel: account.planLabel
              },
              account.profile
            )

            res
              .writeHead(200, headers)
              .end(
                callbackHtml(
                  '已登录 Spotify',
                  `欢迎回来，${account.profile.nickname}！现在可以关闭此标签页并返回 Vinyl。`,
                  true
                )
              )

            const mainWin = this.ctx.getMainWindow()
            if (mainWin && !mainWin.isDestroyed()) {
              if (mainWin.isMinimized()) mainWin.restore()
              mainWin.show()
              mainWin.focus()
            }

            this.ctx.emitLibraryChanged('spotify')
            finish(undefined, {
              source: 'spotify',
              loggedIn: true,
              profile: account.profile,
              loginMethod: 'web-fallback',
              updatedAt: Date.now()
            })
          } catch (err) {
            res
              .writeHead(200, headers)
              .end(callbackHtml('登录交换失败', '请检查网络代理后返回 Vinyl 重试。', false))
            finish(err instanceof Error ? err : new Error('Spotify 授权交换失败'))
          }
        })()
      })

      server.once('error', (err: NodeJS.ErrnoException) => {
        const msg =
          err.code === 'EADDRINUSE'
            ? `本地回调端口 ${SPOTIFY_OAUTH_PORT} 被占用（请关闭其他正在登录 Spotify 的播放器后重试）`
            : `无法启动本地回调服务：${err.message}`
        finish(new Error(msg))
      })

      server.listen(SPOTIFY_OAUTH_PORT, '127.0.0.1', () => {
        const timer = setTimeout(() => {
          finish(new Error('Spotify 授权等待超时，请点击按钮重试'))
        }, OAUTH_ATTEMPT_MS)
        timer.unref?.()

        this.pendingAuth = {
          server,
          timer,
          cancel: (err: Error) => finish(err)
        }

        void shell.openExternal(authUrl).catch((err) => {
          finish(
            new Error(
              `无法打开系统浏览器：${err instanceof Error ? err.message : String(err)}`
            )
          )
        })
      })
    })
  }

  async logout(): Promise<void> {
    this.cancelPendingAuth(new Error('已退出登录'))
    this.clearSession()
    this.ctx.emitLibraryChanged('spotify')
  }

  private async fetchLibraryV3(kind: 'Playlists' | 'Albums', maxItems = 400): Promise<unknown[]> {
    const out: unknown[] = []
    let offset = 0
    const pageSize = 100
    while (offset < maxItems) {
      const data = await this.queryPathfinder('libraryV3', {
        filters: [kind],
        order: null,
        textFilter: '',
        features: [],
        limit: pageSize,
        offset,
        flatten: true,
        expandedFolders: [],
        folderUri: null,
        includeFoldersWhenFlattening: true
      }).catch(() => null)
      const items = Array.isArray(data?.me?.libraryV3?.items) ? data.me.libraryV3.items : []
      const total = Number(data?.me?.libraryV3?.totalCount ?? Number.NaN)
      if (items.length === 0) break
      out.push(...items)
      offset += items.length
      if (items.length < pageSize || (Number.isFinite(total) && offset >= total)) break
    }
    return out
  }

  private async fetchLikedTracks(maxItems = 500): Promise<{ tracks: Track[]; totalCount: number }> {
    const tracks: Track[] = []
    let totalCount = 0
    let offset = 0
    const pageSize = 100

    while (offset < maxItems) {
      const data = await this.queryPathfinder('fetchLibraryTracks', {
        offset,
        limit: Math.min(pageSize, maxItems - offset)
      }).catch(() => null)
      const container = data?.me?.library?.tracks
      const items = Array.isArray(container?.items) ? container.items : []
      if (typeof container?.totalCount === 'number') totalCount = container.totalCount
      if (items.length === 0) break

      for (const row of items) {
        const mapped = mapPathfinderTrack(row?.track?.data, { uri: row?.track?._uri })
        if (mapped) tracks.push(mapped)
      }
      offset += items.length
      if (items.length < pageSize || (totalCount > 0 && offset >= totalCount)) break
    }

    return { tracks, totalCount: totalCount || tracks.length }
  }

  async getPlaylists(): Promise<Playlist[]> {
    if (!this.getSession()) return []

    const [rawItems, likedHead] = await Promise.all([
      this.fetchLibraryV3('Playlists', 300),
      this.queryPathfinder('fetchLibraryTracks', { offset: 0, limit: 1 }).catch(() => null)
    ])

    const playlists: Playlist[] = []
    const likedContainer = likedHead?.me?.library?.tracks
    const likedTotal = Number(likedContainer?.totalCount ?? 0)
    const latestLiked = likedContainer?.items?.[0]?.track
    const latestCover =
      mapPathfinderTrack(latestLiked?.data, { uri: latestLiked?._uri })?.coverUrl ??
      LIKED_PLAYLIST_COVER_URL

    playlists.push({
      id: SPOTIFY_LIKED_ID,
      source: 'spotify',
      title: '我喜欢的音乐',
      creator: this.ctx.vault.get('spotify')?.profile?.nickname || 'Spotify',
      coverUrl: latestCover,
      trackCount: likedTotal,
      isLikedPlaylist: true,
      canEdit: true
    })

    const seen = new Set<string>([SPOTIFY_LIKED_ID])
    for (const row of rawItems) {
      const itemData = (row as { item?: { data?: SpotifyPlaylistRaw } })?.item?.data
      const pl = mapPathfinderPlaylist(itemData)
      if (pl && !seen.has(pl.id)) {
        seen.add(pl.id)
        playlists.push(pl)
      }
    }

    return playlists
  }

  private async fetchPlaylistTracksByUri(uri: string, maxItems = 500): Promise<Track[]> {
    const tracks: Track[] = []
    let offset = 0
    const pageSize = 100

    while (offset < maxItems) {
      const data = await this.queryPathfinder('fetchPlaylist', {
        uri,
        offset,
        limit: Math.min(pageSize, maxItems - offset),
        enableWatchFeedEntrypoint: false
      }).catch(() => null)
      const content = data?.playlistV2?.content
      const items = Array.isArray(content?.items) ? content.items : []
      const total = Number(content?.totalCount ?? Number.NaN)
      if (items.length === 0) break

      for (const row of items) {
        const mapped = mapPathfinderTrack(row?.itemV2?.data)
        if (mapped) tracks.push(mapped)
      }
      offset += items.length
      if (items.length < pageSize || (Number.isFinite(total) && offset >= total)) break
    }

    return tracks
  }

  async getPlaylistTracks(playlistId: string): Promise<Track[]> {
    if (!this.getSession()) return []
    if (playlistId === SPOTIFY_LIKED_ID) {
      const { tracks } = await this.fetchLikedTracks(1000)
      return tracks
    }
    const uri = playlistId.startsWith('spotify:playlist:')
      ? playlistId
      : `spotify:playlist:${playlistId}`
    return this.fetchPlaylistTracksByUri(uri, 1000)
  }

  async getAlbumShelf(): Promise<AlbumShelfResult> {
    const playCountMap = this.ctx.db.getPlayCountMap('spotify')
    if (!this.getSession()) {
      return buildRankedAlbumShelf({
        source: 'spotify',
        collectedAlbums: [],
        likedTracks: [],
        playCountMap
      })
    }

    const [savedAlbumRows, likedRes] = await Promise.all([
      this.fetchLibraryV3('Albums', 200),
      this.fetchLikedTracks(400)
    ])

    const collectedAlbums: Album[] = []
    const seen = new Set<string>()
    for (const row of savedAlbumRows) {
      const raw = (row as { item?: { data?: SpotifyAlbumRaw } })?.item?.data
      const alb = mapPathfinderAlbum(raw)
      if (alb && !seen.has(alb.id)) {
        seen.add(alb.id)
        collectedAlbums.push({ ...alb, isExplicitlyCollected: true })
      }
    }

    return buildRankedAlbumShelf({
      source: 'spotify',
      collectedAlbums,
      likedTracks: likedRes.tracks,
      playCountMap
    })
  }

  async getAlbumDetail(albumId: string, hintAlbum?: Album): Promise<Album | null> {
    if (!this.getSession()) return hintAlbum ?? null
    const cleanId = spotifyId(albumId, 'album') || albumId
    if (!TRACK_ID_RE.test(cleanId)) return hintAlbum ?? null

    const uri = `spotify:album:${cleanId}`
    const first = await this.queryPathfinder('getAlbum', {
      uri,
      locale: '',
      offset: 0,
      limit: 100
    }).catch(() => null)
    const union = first?.albumUnion as SpotifyAlbumRaw | undefined
    const base = mapPathfinderAlbum(union) ?? hintAlbum
    if (!base) return null

    const total = Number(union?.tracksV2?.totalCount ?? 0)
    const rawTracks: SpotifyTrackRaw[] = []
    const firstItems = union?.tracksV2?.items ?? []
    for (const row of firstItems) {
      if (row?.track) rawTracks.push(row.track)
    }

    let offset = firstItems.length
    while (total > offset && offset < 500) {
      const next = await this.queryPathfinder('getAlbum', {
        uri,
        locale: '',
        offset,
        limit: 100
      }).catch(() => null)
      const items = next?.albumUnion?.tracksV2?.items ?? []
      if (items.length === 0) break
      for (const row of items) {
        if (row?.track) rawTracks.push(row.track)
      }
      offset += items.length
    }

    const tracks: Track[] = []
    for (let i = 0; i < rawTracks.length; i += 1) {
      const mapped = mapPathfinderTrack(rawTracks[i], {
        fallbackAlbum: {
          id: base.id,
          title: base.title,
          coverUrl: base.coverUrl,
          artist: base.artist
        },
        trackNo: i + 1
      })
      if (mapped) tracks.push(mapped)
    }

    return {
      ...base,
      trackCount: Math.max(base.trackCount, tracks.length),
      tracks
    }
  }

  async search(keyword: string): Promise<SearchResult> {
    const q = keyword.trim()
    if (!q || !this.getSession()) {
      return { source: 'spotify', keyword: q, tracks: [], albums: [] }
    }

    const data = await this.queryPathfinder('searchTracks', {
      searchTerm: q,
      offset: 0,
      limit: 40,
      includePreReleases: false,
      numberOfTopResults: 20,
      includeAudiobooks: false,
      includeAuthors: false
    }).catch(() => null)

    const items = Array.isArray(data?.searchV2?.tracksV2?.items)
      ? data.searchV2.tracksV2.items
      : []
    const tracks: Track[] = []
    const seenTrack = new Set<string>()
    const albumMap = new Map<string, Album>()

    for (const row of items) {
      const t = mapPathfinderTrack(row?.item?.data)
      if (!t || seenTrack.has(t.id)) continue
      seenTrack.add(t.id)
      tracks.push(t)

      if (TRACK_ID_RE.test(t.albumId) && !albumMap.has(t.albumId)) {
        albumMap.set(t.albumId, {
          id: t.albumId,
          source: 'spotify',
          title: t.albumTitle,
          artist: t.artist,
          coverUrl: t.coverUrl,
          trackCount: 0,
          totalPlayCount: 0,
          collectedTrackCount: 0,
          tracks: [t]
        })
      }
    }

    return {
      source: 'spotify',
      keyword: q,
      tracks,
      albums: Array.from(albumMap.values()).slice(0, 20)
    }
  }

  async resolveStreamUrl(track: Track, requestedQuality: AudioQuality): Promise<StreamResolution> {
    const session = this.getSession()
    if (!session) {
      throw new Error('请先授权登录 Spotify')
    }
    if (!session.premium) {
      await this.refreshAccount(PLAN_RECHECK_MS)
    }
    const refreshed = this.getSession()
    if (!refreshed) {
      throw new Error('Spotify 登录已失效，请重新授权登录')
    }
    if (!refreshed.premium && this.planKnown) {
      throw new Error(
        `Spotify 完整播放仅支持 Premium 订阅账号（当前账号方案：${this.lastPlanWords || 'Free'}）`
      )
    }

    const cleanId = spotifyId(track.id, 'track') || track.id
    const issued = await this.audio.issue(cleanId, requestedQuality)
    return {
      url: issued.proxyUrl,
      actualQuality: issued.actualQuality,
      requestedQuality,
      format: issued.format
    }
  }

  async getLyrics(track: Track): Promise<LyricResult> {
    if (this.getSession()) {
      const cleanId = spotifyId(track.id, 'track') || track.id
      if (TRACK_ID_RE.test(cleanId)) {
        try {
          const answer = await this.callAuthed(
            `${SPOTIFY_SPCLIENT_URL}/color-lyrics/v2/track/${cleanId}?format=json&vocalRemoval=false&market=from_token`,
            {
              absent: null,
              headers: { 'app-platform': 'WebPlayer' }
            }
          )
          const rawLines = Array.isArray(answer?.lyrics?.lines) ? answer.lyrics.lines : []
          if (rawLines.length > 0) {
            const lines: LyricLine[] = rawLines
              .map((line: { startTimeMs?: string | number; words?: string }) => {
                const ms = Number(line?.startTimeMs)
                const text = String(line?.words ?? '').trim()
                if (!text || text === '♪') return null
                return {
                  time: Number.isFinite(ms) ? Math.max(0, ms / 1000) : 0,
                  text
                }
              })
              .filter((x: LyricLine | null): x is LyricLine => Boolean(x))
            if (lines.length > 0) {
              return { lines, raw: lines.map((l) => l.text).join('\n'), source: 'online' }
            }
          }
        } catch {
          // fall through to LRCLIB
        }
      }
    }
    return fetchLrclibLyrics(track)
  }

  async toggleLikeTrack(track: Track, targetLiked: boolean): Promise<LikeSyncResult> {
    if (!this.getSession()) {
      return { ok: false, liked: !targetLiked, synced: false, message: '未登录 Spotify' }
    }
    const cleanId = spotifyId(track.id, 'track') || track.id
    if (!TRACK_ID_RE.test(cleanId)) {
      return { ok: false, liked: !targetLiked, synced: false, message: '无效的 Spotify 曲目 ID' }
    }
    try {
      await this.mutatePathfinder(targetLiked ? 'addToLibrary' : 'removeFromLibrary', {
        libraryItemUris: [`spotify:track:${cleanId}`]
      })
      return { ok: true, liked: targetLiked, synced: true }
    } catch (err) {
      return {
        ok: false,
        liked: !targetLiked,
        synced: false,
        message: err instanceof Error ? err.message : '同步喜欢状态失败'
      }
    }
  }

  async addTrackToPlaylist(playlist: Playlist, track: Track): Promise<PlaylistMutationResult> {
    if (!this.getSession()) {
      return { ok: false, synced: false, message: '请先登录 Spotify' }
    }
    const trackId = spotifyId(track.id, 'track') || track.id
    if (!TRACK_ID_RE.test(trackId)) {
      return { ok: false, synced: false, message: '无效的曲目 ID' }
    }
    if (playlist.id === SPOTIFY_LIKED_ID || playlist.isLikedPlaylist) {
      const res = await this.toggleLikeTrack(track, true)
      return { ok: res.ok, synced: res.synced, message: res.ok ? '已添加到我喜欢的音乐' : res.message }
    }
    const playlistId = spotifyId(playlist.id, 'playlist') || playlist.id
    if (!TRACK_ID_RE.test(playlistId)) {
      return { ok: false, synced: false, message: '无效的歌单 ID' }
    }
    const playlistUri = `spotify:playlist:${playlistId}`
    const trackUri = `spotify:track:${trackId}`

    try {
      const existing = await this.fetchPlaylistTracksByUri(playlistUri, 500)
      if (existing.some((t) => t.id === trackId)) {
        return { ok: true, synced: true, alreadyExists: true, message: '该歌曲已在歌单中' }
      }
      await this.mutatePathfinder('addToPlaylist', {
        playlistItemUris: [trackUri],
        playlistUri,
        newPosition: { moveType: 'BOTTOM_OF_PLAYLIST', fromUid: null }
      })
      return { ok: true, synced: true, message: `已添加到「${playlist.title}」` }
    } catch (err) {
      return {
        ok: false,
        synced: false,
        message: err instanceof Error ? err.message : '添加到歌单失败'
      }
    }
  }

  async createPlaylist(title: string): Promise<CreatePlaylistResult> {
    if (!this.getSession()) {
      return { ok: false, message: '请先登录 Spotify' }
    }
    const name = title.trim()
    if (!name || name.length > 100) {
      return { ok: false, message: '歌单名称无效' }
    }
    try {
      const made = await this.callAuthed(`${SPOTIFY_SPCLIENT_URL}/playlist/v2/playlist?format=json`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ops: [
            {
              kind: 'UPDATE_LIST_ATTRIBUTES',
              updateListAttributes: { newAttributes: { values: { name } } }
            }
          ]
        })
      })
      const uri = typeof made?.uri === 'string' ? made.uri : ''
      const id = spotifyId(uri, 'playlist')
      if (!id) {
        return { ok: false, message: 'Spotify 未返回新歌单 ID' }
      }
      await this.mutatePathfinder('addItemsToRootlist', { uris: [uri] })
      return {
        ok: true,
        playlist: {
          id,
          source: 'spotify',
          title: name,
          creator: this.ctx.vault.get('spotify')?.profile?.nickname || 'Spotify',
          trackCount: 0,
          canEdit: true
        }
      }
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : '创建歌单失败' }
    }
  }

  async getArtistDetail(artistName: string, hintId?: string): Promise<ArtistDetail | null> {
    if (!this.getSession()) return null
    let artistId = spotifyId(hintId, 'artist') || (hintId && TRACK_ID_RE.test(hintId) ? hintId : '')

    if (!artistId && artistName.trim()) {
      const searchRes = await this.search(artistName.trim()).catch(() => ({
        source: 'spotify' as const,
        keyword: artistName.trim(),
        tracks: [],
        albums: []
      }))
      const lower = artistName.trim().toLowerCase()
      const exact = searchRes.tracks.find(
        (t) => t.artist.toLowerCase().includes(lower) && t.extra?.artistId
      )
      artistId =
        exact?.extra?.artistId ??
        searchRes.tracks.find((t) => t.extra?.artistId)?.extra?.artistId ??
        ''
    }
    if (!artistId || !TRACK_ID_RE.test(artistId)) return null

    const uri = `spotify:artist:${artistId}`
    const [overview, discography] = await Promise.all([
      this.queryPathfinder('queryArtistOverview', {
        uri,
        locale: '',
        preReleaseV2: false
      }).catch(() => null),
      this.queryPathfinder('queryArtistDiscographyAll', {
        uri,
        offset: 0,
        limit: 60,
        order: 'DATE_DESC'
      }).catch(() => null)
    ])

    const union = overview?.artistUnion
    if (!union) return null
    const name = String(union.profile?.name || artistName || '未知歌手')
    const avatarUrl = bestPictureUrl(union.visuals?.avatarImage?.sources)

    const topTracks: Track[] = []
    for (const row of union.discography?.topTracks?.items ?? []) {
      const mapped = mapPathfinderTrack(row?.track)
      if (mapped) topTracks.push(mapped)
    }

    const albums: Album[] = []
    const seenAlbum = new Set<string>()
    for (const group of discography?.artistUnion?.discography?.all?.items ?? []) {
      const release = group?.releases?.items?.[0] as SpotifyAlbumRaw | undefined
      const alb = mapPathfinderAlbum(release)
      if (alb && !seenAlbum.has(alb.id)) {
        seenAlbum.add(alb.id)
        albums.push({ ...alb, artist: alb.artist || name })
      }
    }

    return {
      id: artistId,
      source: 'spotify',
      name,
      avatarUrl,
      bio: plainText(union.profile?.biography?.text),
      albums,
      hotTracks: topTracks
    }
  }

  private async fetchRadioTracksForSeed(seedTrackId: string): Promise<Track[]> {
    if (!TRACK_ID_RE.test(seedTrackId)) return []
    const radioRes = await this.callAuthed(
      `${SPOTIFY_SPCLIENT_URL}/inspiredby-mix/v2/seed_to_playlist/spotify:track:${seedTrackId}?response-format=json`,
      { absent: null }
    ).catch(() => null)
    const playlistUri = typeof radioRes?.mediaItems?.[0]?.uri === 'string' ? radioRes.mediaItems[0].uri : ''
    if (!playlistUri.startsWith('spotify:playlist:')) return []
    const tracks = await this.fetchPlaylistTracksByUri(playlistUri, 50)
    return tracks.filter((t) => t.id !== seedTrackId)
  }

  async getExploreFeed(refreshSeed = 0): Promise<ExploreFeed> {
    if (!this.getSession()) {
      return {
        source: 'spotify',
        generatedAt: Date.now(),
        dateLabel: getTodayDateLabel(),
        guessYouLike: [],
        daily30: [],
        top30Days: [],
        similarTracks: [],
        similarPlaylists: [],
        tasteProfile: {
          topArtists: [],
          topGenres: [],
          similarArtists: [],
          summary: '请先授权登录 Spotify 以获取专属推荐'
        }
      }
    }

    const [homeRes, madeRes, likedRes] = await Promise.all([
      this.queryPathfinder('home', {
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        sp_t: '',
        facet: '',
        sectionItemsLimit: 12
      }).catch(() => null),
      this.queryPathfinder('browsePage', {
        uri: MADE_FOR_YOU_URI,
        pagePagination: { offset: 0, limit: 16 },
        sectionPagination: { offset: 0, limit: 16 },
        browseEndUserIntegration: 'INTEGRATION_WEB_PLAYER',
        includeEpisodeContentRatingsV2: true
      }).catch(() => null),
      this.fetchLikedTracks(50).catch(() => ({ tracks: [], totalCount: 0 }))
    ])

    const recommendedPlaylists: Playlist[] = []
    const seenPl = new Set<string>()

    const consumeSections = (sections: unknown[]) => {
      for (const sec of sections) {
        const items = (sec as { sectionItems?: { items?: Array<{ content?: { data?: unknown } }> } })
          ?.sectionItems?.items
        if (!Array.isArray(items)) continue
        for (const card of items) {
          const data = card?.content?.data as SpotifyPlaylistRaw | undefined
          if (data?.__typename === 'Playlist') {
            const pl = mapPathfinderPlaylist(data)
            if (pl && !seenPl.has(pl.id)) {
              seenPl.add(pl.id)
              recommendedPlaylists.push(pl)
            }
          }
        }
      }
    }

    consumeSections(madeRes?.browse?.sections?.items ?? [])
    consumeSections(homeRes?.home?.sectionContainer?.sections?.items ?? [])

    const shuffledLiked = seededShuffle(likedRes.tracks, `sp-seeds-${refreshSeed}`)
    const radioSeeds = shuffledLiked.slice(0, 3)
    const firstMadePlaylist = recommendedPlaylists[0]

    const [dailyFromMade, ...radioBatches] = await Promise.all([
      firstMadePlaylist
        ? this.fetchPlaylistTracksByUri(`spotify:playlist:${firstMadePlaylist.id}`, 30).catch(() => [])
        : Promise.resolve([]),
      ...radioSeeds.map((seed) => this.fetchRadioTracksForSeed(seed.id))
    ])

    const likedSet = new Set(likedRes.tracks.map((t) => t.id))
    const radioPool = dedupeTracks(radioBatches.flat()).filter((t) => !likedSet.has(t.id))
    const daily30 = dedupeTracks(
      dailyFromMade.length > 0 ? dailyFromMade : radioPool.slice(0, 30)
    ).slice(0, 30)
    const guessYouLike = seededShuffle(
      radioPool.length > 0 ? radioPool : daily30,
      `sp-guess-${refreshSeed}`
    ).slice(0, 24)
    const similarTracks = seededShuffle(
      radioPool.slice(12).length > 0 ? radioPool.slice(12) : radioPool,
      `sp-sim-${refreshSeed}`
    ).slice(0, 24)

    const topArtists = Array.from(
      new Set(likedRes.tracks.map((t) => t.artist.split(' / ')[0]).filter(Boolean))
    ).slice(0, 5)
    const similarArtists = Array.from(
      new Set(radioPool.map((t) => t.artist.split(' / ')[0]).filter((a) => a && !topArtists.includes(a)))
    ).slice(0, 6)

    return {
      source: 'spotify',
      generatedAt: Date.now(),
      dateLabel: getTodayDateLabel(),
      guessYouLike,
      daily30,
      top30Days: likedRes.tracks.slice(0, 30),
      similarTracks,
      similarPlaylists: recommendedPlaylists.slice(0, 18),
      tasteProfile: {
        topArtists,
        topGenres: ['Spotify Made For You'],
        similarArtists,
        summary:
          topArtists.length > 0
            ? `基于你常听的 ${topArtists.slice(0, 3).join('、')} · Spotify 为你定制`
            : 'Spotify Made For You 每日精选推荐'
      }
    }
  }

  async getGuessYouLikeBatch(excludeSongIds: string[] = []): Promise<Track[]> {
    if (!this.getSession()) return []
    const exclude = new Set(excludeSongIds)
    const { tracks: liked } = await this.fetchLikedTracks(60).catch(() => ({
      tracks: [],
      totalCount: 0
    }))
    const seeds = seededShuffle(liked, `sp-batch-${Date.now()}`).slice(0, 2)
    if (seeds.length === 0) return []
    const batches = await Promise.all(seeds.map((s) => this.fetchRadioTracksForSeed(s.id)))
    return dedupeTracks(batches.flat())
      .filter((t) => !exclude.has(t.id))
      .slice(0, 20)
  }
}
