import { BrowserWindow, session } from 'electron'
import { LIKED_PLAYLIST_COVER_URL } from '../../shared/likedCover'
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

const SPOTIFY_PARTITION = 'persist:vinyl-login-spotify'
const SPOTIFY_COOKIE_DOMAINS = ['spotify.com', '.spotify.com', 'open.spotify.com']
const SPOTIFY_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36'

interface SpotifyTokenBundle {
  accessToken: string
  clientToken?: string
  expiresAt: number
}

interface DomProfileHint {
  userId?: string
  nickname?: string
  avatarUrl?: string
  accessToken?: string
  expiresAt?: number
}

function parseSpDc(cookieHeader: string): string {
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=')
    if (idx <= 0) continue
    if (part.slice(0, idx).trim() === 'sp_dc') {
      return part.slice(idx + 1).trim()
    }
  }
  return ''
}

function parseTokenBundle(raw?: string): SpotifyTokenBundle | null {
  if (!raw) return null
  const trimmed = raw.trim()
  if (!trimmed) return null
  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as Partial<SpotifyTokenBundle>
      if (parsed.accessToken && typeof parsed.accessToken === 'string') {
        return {
          accessToken: parsed.accessToken,
          clientToken: typeof parsed.clientToken === 'string' ? parsed.clientToken : undefined,
          expiresAt:
            typeof parsed.expiresAt === 'number' && Number.isFinite(parsed.expiresAt)
              ? parsed.expiresAt
              : 0
        }
      }
    } catch {
      return null
    }
  }
  return { accessToken: trimmed, expiresAt: 0 }
}

function serializeTokenBundle(bundle: SpotifyTokenBundle): string {
  return JSON.stringify(bundle)
}

function isPlaceholderProfile(profile?: AuthUserProfile): boolean {
  if (!profile) return true
  const uid = (profile.userId || '').trim()
  const nick = (profile.nickname || '').trim()
  return (
    !uid ||
    uid === 'spotify-user' ||
    !nick ||
    nick === 'Spotify 用户' ||
    nick === 'Spotify'
  )
}

function formatPlanLabel(product?: string): string {
  const p = (product || '').trim().toLowerCase()
  if (!p) return ''
  if (p.includes('family')) return 'Family'
  if (p.includes('duo')) return 'Duo'
  if (p.includes('student')) return 'Student'
  if (p.includes('premium') || p.includes('subscriber')) return 'Premium'
  if (p === 'free' || p === 'open') return 'Free'
  return ''
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function mapSpotifyTrack(raw: any, fallbackAlbum?: Partial<Album>): Track {
  const album = raw?.album ?? {}
  const artistObjs: Array<{ id?: string; name?: string }> = Array.isArray(raw?.artists)
    ? raw.artists
    : []
  const artists = artistObjs.map((a) => String(a?.name ?? '').trim()).filter(Boolean)
  const singerMids = artistObjs
    .filter((a) => a?.name && a?.id)
    .map((a) => `${String(a.name).trim()}:${String(a.id).trim()}`)
    .join('|')
  const coverUrl =
    album?.images?.[0]?.url ??
    album?.images?.[1]?.url ??
    fallbackAlbum?.coverUrl ??
    undefined
  const releaseYear = album?.release_date
    ? Number.parseInt(String(album.release_date).slice(0, 4), 10) || undefined
    : fallbackAlbum?.year
  return {
    id: String(raw?.id ?? raw?.uri ?? Math.random()),
    source: 'spotify',
    title: String(raw?.name ?? 'Unknown Track'),
    artist: artists.join(' / ') || fallbackAlbum?.artist || 'Unknown Artist',
    albumId: String(album?.id ?? fallbackAlbum?.id ?? `sp-al-${raw?.id ?? 'unknown'}`),
    albumTitle: String(album?.name ?? fallbackAlbum?.title ?? '未知专辑'),
    trackNo: raw?.track_number ? Number(raw.track_number) : undefined,
    year: releaseYear,
    duration: Number(raw?.duration_ms ?? 0) / 1000,
    coverUrl,
    liked: false,
    extra: {
      previewUrl: raw?.preview_url ? String(raw.preview_url) : '',
      uri: raw?.uri ? String(raw.uri) : '',
      artistId: artistObjs[0]?.id ? String(artistObjs[0].id) : '',
      singerMids
    }
  }
}

async function collectSpotifyCookies(
  ses: Electron.Session
): Promise<{ cookieHeader: string; cookieMap: Map<string, string> }> {
  const cookieMap = new Map<string, string>()
  for (const domain of SPOTIFY_COOKIE_DOMAINS) {
    try {
      const list = await ses.cookies.get({ domain })
      for (const c of list) {
        cookieMap.set(c.name, c.value)
      }
    } catch {
      // ignore
    }
  }
  const cookieHeader = Array.from(cookieMap.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join('; ')
  return { cookieHeader, cookieMap }
}

async function probeOpenSpotifyPage(win: BrowserWindow): Promise<DomProfileHint> {
  if (win.isDestroyed()) return {}
  try {
    const res = await win.webContents.executeJavaScript(
      `(() => {
        const out = {};
        try {
          const sessionEl = document.getElementById('session');
          if (sessionEl && sessionEl.textContent) {
            const s = JSON.parse(sessionEl.textContent);
            if (s && s.accessToken && !s.isAnonymous) {
              out.accessToken = String(s.accessToken);
              if (s.accessTokenExpirationTimestampMs) {
                out.expiresAt = Number(s.accessTokenExpirationTimestampMs);
              }
            }
          }
        } catch {}
        try {
          const cfgEl = document.getElementById('appServerConfig');
          if (cfgEl && cfgEl.textContent) {
            const raw = atob(cfgEl.textContent.trim());
            const cfg = JSON.parse(raw);
            if (cfg && cfg.username) out.userId = String(cfg.username);
          }
        } catch {}
        try {
          const btn =
            document.querySelector('button[data-testid="user-widget-link"]') ||
            document.querySelector('a[data-testid="user-widget-link"]');
          if (btn) {
            const label =
              btn.getAttribute('aria-label') ||
              btn.getAttribute('title') ||
              btn.textContent ||
              '';
            if (label.trim()) out.nickname = label.trim();
            const img = btn.querySelector('img');
            if (img && img.src) out.avatarUrl = String(img.src);
          }
          if (!out.avatarUrl) {
            const av = document.querySelector('figure[data-testid="user-widget-avatar"] img, img[data-testid="user-widget-avatar"]');
            if (av && av.src) out.avatarUrl = String(av.src);
          }
        } catch {}
        return out;
      })()`,
      true
    )
    return (res && typeof res === 'object' ? res : {}) as DomProfileHint
  } catch {
    return {}
  }
}

export class SpotifyProvider implements OnlineMusicProvider {
  readonly source = 'spotify' as const
  private readonly ctx: ProviderContext
  private cachedBundle: SpotifyTokenBundle | null = null
  private tokenRefreshInFlight: Promise<SpotifyTokenBundle | null> | null = null
  private profileHydrateInFlight: Promise<AuthUserProfile | null> | null = null
  private lastHydrateAttemptAt = 0
  private likedTrackIds = new Set<string>()

  constructor(ctx: ProviderContext) {
    this.ctx = ctx
    const stored = parseTokenBundle(ctx.vault.get('spotify')?.token)
    if (stored && stored.expiresAt > Date.now() + 30_000) {
      this.cachedBundle = stored
    }
  }

  private getCred() {
    return this.ctx.vault.get('spotify')
  }

  private saveBundleToVault(bundle: SpotifyTokenBundle, profileOverride?: AuthUserProfile): void {
    this.cachedBundle = bundle
    const cred = this.getCred()
    if (!cred) return
    this.ctx.vault.set({
      ...cred,
      token: serializeTokenBundle(bundle),
      profile: profileOverride ?? cred.profile,
      updatedAt: Date.now()
    })
  }

  private buildApiHeaders(bundle: SpotifyTokenBundle): Record<string, string> {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${bundle.accessToken}`,
      'User-Agent': SPOTIFY_UA,
      Accept: 'application/json',
      'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
      'app-platform': 'WebPlayer',
      Origin: 'https://open.spotify.com',
      Referer: 'https://open.spotify.com/'
    }
    if (bundle.clientToken) {
      headers['client-token'] = bundle.clientToken
    }
    return headers
  }

  /**
   * Verify whether a Bearer token belongs to an authenticated Spotify account (not anonymous)
   * and fetch its real profile (works for Individual, Duo, Family, Student, and Free plans).
   */
  private async fetchSpotifyProfile(
    bundle: SpotifyTokenBundle,
    domHint?: DomProfileHint
  ): Promise<{ verified: boolean; profile: AuthUserProfile; rawMe?: Record<string, unknown> } | null> {
    const headers = this.buildApiHeaders(bundle)

    // 1. Primary: Official Web API /v1/me (returns id, display_name, images, product e.g. 'premium'/'family')
    try {
      const res = await fetch('https://api.spotify.com/v1/me', { headers })
      if (res.ok) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const me = (await res.json().catch(() => null)) as any
        if (me?.id) {
          const plan = formatPlanLabel(me.product)
          const rawName = String(me.display_name || domHint?.nickname || me.id).trim()
          const avatarUrl =
            me.images?.[0]?.url || me.images?.[1]?.url || domHint?.avatarUrl || undefined
          return {
            verified: true,
            rawMe: me,
            profile: {
              userId: plan ? `${String(me.id)} · ${plan}` : String(me.id),
              nickname: rawName || 'Spotify 用户',
              avatarUrl: avatarUrl ? String(avatarUrl) : undefined
            }
          }
        }
      }
    } catch {
      // fallback below
    }

    // 2. Fallback for Family / managed / restricted WebPlayer scopes: Spotify Pathfinder profileAttributes
    try {
      const pfRes = await fetch('https://api-partner.spotify.com/pathfinder/v1/query', {
        method: 'POST',
        headers: {
          ...headers,
          'Content-Type': 'application/json;charset=UTF-8'
        },
        body: JSON.stringify({
          operationName: 'profileAttributes',
          variables: {},
          extensions: {
            persistedQuery: {
              version: 1,
              sha256Hash: '53bcb064f6cd18c23f752bc324a791194d20df612d8e1239c735144ab0399ced'
            }
          }
        })
      })
      if (pfRes.ok) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const pf = (await pfRes.json().catch(() => null)) as any
        const me = pf?.data?.me?.profile
        if (me?.username || me?.name) {
          const avSources = me?.avatar?.sources
          const avatarUrl =
            (Array.isArray(avSources) && avSources[avSources.length - 1]?.url) ||
            (Array.isArray(avSources) && avSources[0]?.url) ||
            domHint?.avatarUrl
          return {
            verified: true,
            profile: {
              userId: String(me.username || domHint?.userId || 'spotify'),
              nickname: String(me.name || domHint?.nickname || me.username || 'Spotify 用户'),
              avatarUrl: avatarUrl ? String(avatarUrl) : undefined
            }
          }
        }
      }
    } catch {
      // fallback below
    }

    // 3. Fallback: live authenticated DOM profile from open.spotify.com (always present when logged in!)
    if (domHint?.nickname || domHint?.userId) {
      return {
        verified: true,
        profile: {
          userId: String(domHint.userId || domHint.nickname || 'spotify'),
          nickname: String(domHint.nickname || domHint.userId || 'Spotify 用户'),
          avatarUrl: domHint.avatarUrl
        }
      }
    }

    return null
  }

  /**
   * Headless Electron session bridge on `persist:vinyl-login-spotify`:
   * Loads open.spotify.com invisibly so Spotify's own web player executes its current TOTP
   * handshake natively (100% immune to Spotify TOTP version rotations & Family plan redirects),
   * sniffs the authenticated Bearer token + client-token, and destroys the hidden window.
   */
  private async refreshSessionTokenHeadless(cookieOverride?: string): Promise<{
    bundle: SpotifyTokenBundle
    domHint: DomProfileHint
  } | null> {
    if (this.tokenRefreshInFlight) {
      const b = await this.tokenRefreshInFlight
      return b ? { bundle: b, domHint: {} } : null
    }

    let capturedDomHint: DomProfileHint = {}

    const run = (async (): Promise<SpotifyTokenBundle | null> => {
      const cred = this.getCred()
      const cookieStr = cookieOverride ?? cred?.cookie ?? ''
      const spDc = parseSpDc(cookieStr)
      const ses = session.fromPartition(SPOTIFY_PARTITION)

      // Ensure saved sp_dc is present in the persistent partition (covers vault migration / restarts)
      if (spDc) {
        try {
          const existing = await ses.cookies.get({ domain: '.spotify.com', name: 'sp_dc' })
          if (!existing.some((c) => c.value === spDc)) {
            await ses.cookies.set({
              url: 'https://open.spotify.com',
              domain: '.spotify.com',
              name: 'sp_dc',
              value: spDc,
              path: '/',
              secure: true,
              httpOnly: true,
              expirationDate: Math.floor(Date.now() / 1000) + 365 * 24 * 3600
            })
          }
        } catch {
          // continue with existing partition cookies
        }
      }

      const { cookieMap } = await collectSpotifyCookies(ses)
      if (!cookieMap.get('sp_dc') && !spDc) {
        return null
      }

      return await new Promise<SpotifyTokenBundle | null>((resolve) => {
        let settled = false
        let bestToken = ''
        let bestClientToken = ''
        let verifyInFlight = false
        let pollTimer: NodeJS.Timeout | null = null
        let timeoutTimer: NodeJS.Timeout | null = null

        const win = new BrowserWindow({
          width: 1024,
          height: 700,
          show: false,
          webPreferences: {
            partition: SPOTIFY_PARTITION,
            nodeIntegration: false,
            contextIsolation: true
          }
        })
        win.webContents.setAudioMuted(true)

        const cleanup = (result: SpotifyTokenBundle | null) => {
          if (settled) return
          settled = true
          if (pollTimer) clearInterval(pollTimer)
          if (timeoutTimer) clearTimeout(timeoutTimer)
          try {
            ses.webRequest.onBeforeSendHeaders(null)
          } catch {
            // ignore
          }
          if (!win.isDestroyed()) {
            win.destroy()
          }
          resolve(result)
        }

        const tryAcceptToken = async (tok: string, cTok: string, expiresAt?: number) => {
          if (settled || !tok || tok.length < 40 || verifyInFlight) return
          verifyInFlight = true
          try {
            const candidate: SpotifyTokenBundle = {
              accessToken: tok,
              clientToken: cTok || undefined,
              expiresAt: expiresAt && expiresAt > Date.now() + 60_000 ? expiresAt : Date.now() + 50 * 60_000
            }
            const domHint = await probeOpenSpotifyPage(win)
            capturedDomHint = { ...capturedDomHint, ...domHint }
            // Verify token isn't an anonymous guest token
            const prof = await this.fetchSpotifyProfile(candidate, capturedDomHint)
            if (prof?.verified) {
              this.saveBundleToVault(candidate, prof.profile)
              cleanup(candidate)
            }
          } finally {
            verifyInFlight = false
          }
        }

        ses.webRequest.onBeforeSendHeaders(
          { urls: ['https://*.spotify.com/*'] },
          (details, callback) => {
            const reqHeaders = details.requestHeaders || {}
            for (const [k, v] of Object.entries(reqHeaders)) {
              const lk = k.toLowerCase()
              const sv = Array.isArray(v) ? v[0] : v
              if (!sv) continue
              if (lk === 'authorization' && sv.startsWith('Bearer ')) {
                const tok = sv.slice(7).trim()
                if (
                  tok.length > 60 &&
                  (details.url.includes('api.spotify.com') ||
                    details.url.includes('api-partner.spotify.com') ||
                    details.url.includes('spclient.wg.spotify.com'))
                ) {
                  bestToken = tok
                }
              } else if (lk === 'client-token') {
                bestClientToken = sv.trim()
              }
            }
            callback({ requestHeaders: reqHeaders })
            if (bestToken && !settled && !verifyInFlight) {
              void tryAcceptToken(bestToken, bestClientToken)
            }
          }
        )

        pollTimer = setInterval(async () => {
          if (settled || win.isDestroyed()) return
          const domHint = await probeOpenSpotifyPage(win)
          capturedDomHint = { ...capturedDomHint, ...domHint }
          const tok = domHint.accessToken || bestToken
          if (tok) {
            void tryAcceptToken(tok, bestClientToken, domHint.expiresAt)
          }
        }, 900)

        timeoutTimer = setTimeout(() => {
          if (bestToken) {
            const fallbackBundle: SpotifyTokenBundle = {
              accessToken: bestToken,
              clientToken: bestClientToken || undefined,
              expiresAt: Date.now() + 45 * 60_000
            }
            this.saveBundleToVault(fallbackBundle)
            cleanup(fallbackBundle)
          } else {
            cleanup(null)
          }
        }, 16_000)

        win.on('closed', () => cleanup(null))
        win.loadURL('https://open.spotify.com/').catch(() => cleanup(null))
      })
    })()

    this.tokenRefreshInFlight = run
    try {
      const bundle = await run
      return bundle ? { bundle, domHint: capturedDomHint } : null
    } finally {
      this.tokenRefreshInFlight = null
    }
  }

  private async getTokenBundle(forceRefresh = false): Promise<SpotifyTokenBundle | null> {
    const now = Date.now()
    if (!forceRefresh && this.cachedBundle && now < this.cachedBundle.expiresAt - 45_000) {
      return this.cachedBundle
    }

    const cred = this.getCred()
    if (!forceRefresh) {
      const stored = parseTokenBundle(cred?.token)
      if (stored && stored.expiresAt > now + 45_000) {
        this.cachedBundle = stored
        return stored
      }
    }

    // Primary modern method: native Chromium session TOTP token capture via open.spotify.com
    const refreshed = await this.refreshSessionTokenHeadless()
    if (refreshed?.bundle) {
      return refreshed.bundle
    }

    // Legacy fallback in case direct endpoint is reachable in some regions
    const spDc = parseSpDc(cred?.cookie ?? '')
    if (spDc) {
      try {
        const res = await fetch(
          'https://open.spotify.com/get_access_token?reason=transport&productType=web_player',
          {
            headers: {
              'User-Agent': SPOTIFY_UA,
              Cookie: `sp_dc=${spDc}`,
              Accept: 'application/json'
            }
          }
        )
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const json = (await res.json().catch(() => null)) as any
        if (json?.accessToken && !json?.isAnonymous) {
          const bundle: SpotifyTokenBundle = {
            accessToken: String(json.accessToken),
            expiresAt: Number(json.accessTokenExpirationTimestampMs ?? now + 45 * 60_000)
          }
          this.saveBundleToVault(bundle)
          return bundle
        }
      } catch {
        // ignore
      }
    }

    const fallbackStored = parseTokenBundle(cred?.token)
    return fallbackStored?.accessToken ? fallbackStored : null
  }

  private async ensureHydratedProfile(): Promise<AuthUserProfile | null> {
    const cred = this.getCred()
    if (!cred) return null
    if (!isPlaceholderProfile(cred.profile)) {
      return cred.profile!
    }
    const now = Date.now()
    if (now - this.lastHydrateAttemptAt < 45_000) {
      return cred.profile ?? null
    }
    if (this.profileHydrateInFlight) {
      return this.profileHydrateInFlight
    }
    this.lastHydrateAttemptAt = now

    const task = (async (): Promise<AuthUserProfile | null> => {
      try {
        const bundle = await this.getTokenBundle()
        if (!bundle) return this.getCred()?.profile ?? null
        const latestCred = this.getCred()
        if (latestCred && !isPlaceholderProfile(latestCred.profile)) {
          return latestCred.profile!
        }
        const res = await this.fetchSpotifyProfile(bundle)
        if (res?.verified) {
          this.saveBundleToVault(bundle, res.profile)
          return res.profile
        }
      } catch {
        // ignore
      }
      return this.getCred()?.profile ?? null
    })()

    this.profileHydrateInFlight = task
    try {
      return await task
    } finally {
      this.profileHydrateInFlight = null
    }
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private async apiGet(path: string, bundleOverride?: SpotifyTokenBundle, retried = false): Promise<any> {
    const bundle = bundleOverride ?? (await this.getTokenBundle())
    if (!bundle?.accessToken) return null
    const url = path.startsWith('http') ? path : `https://api.spotify.com/v1${path}`
    try {
      const res = await fetch(url, {
        headers: this.buildApiHeaders(bundle)
      })
      if (res.status === 401 && !bundleOverride && !retried) {
        this.cachedBundle = null
        const fresh = await this.getTokenBundle(true)
        if (fresh) {
          return this.apiGet(path, fresh, true)
        }
        return null
      }
      if (!res.ok) return null
      return res.json().catch(() => null)
    } catch {
      return null
    }
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private async apiGetPaginatedItems(initialPath: string, bundle: SpotifyTokenBundle, maxPages = 3): Promise<any[]> {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const all: any[] = []
    let nextUrl: string | null = initialPath
    for (let page = 0; page < maxPages && nextUrl; page++) {
      const json = await this.apiGet(nextUrl, bundle)
      if (!json) break
      if (Array.isArray(json.items)) {
        all.push(...json.items)
      }
      nextUrl = typeof json.next === 'string' && json.next ? json.next : null
    }
    return all
  }

  async getAuthStatus(): Promise<AuthStatus> {
    const cred = this.getCred()
    if (!cred?.cookie && !cred?.token) {
      return { source: 'spotify', loggedIn: false }
    }
    let profile = cred.profile
    if (isPlaceholderProfile(profile)) {
      const hydrated = await this.ensureHydratedProfile()
      if (hydrated) profile = hydrated
    }
    const latest = this.getCred() ?? cred
    return {
      source: 'spotify',
      loggedIn: true,
      profile: profile ?? latest.profile,
      loginMethod: latest.loginMethod,
      updatedAt: latest.updatedAt
    }
  }

  async startQrLogin(): Promise<QrLoginSession> {
    throw new Error('Spotify 不支持原生二维码，请点击下方「全屏官网登录」完成认证')
  }

  async pollQrLogin(): Promise<QrPollResult> {
    return { status: 'error', message: '请使用全屏官网窗口登录 Spotify' }
  }

  async openWebLoginFallback(): Promise<AuthStatus> {
    const ses = session.fromPartition(SPOTIFY_PARTITION)

    const loginResult = await new Promise<{
      cookieHeader: string
      bundle: SpotifyTokenBundle | null
      profile: AuthUserProfile | null
    }>((resolve, reject) => {
      const loginWin = new BrowserWindow({
        width: 1280,
        height: 840,
        show: false,
        resizable: true,
        maximizable: true,
        title: 'Spotify 官方账号登录',
        parent: this.ctx.getMainWindow() ?? undefined,
        modal: false,
        autoHideMenuBar: true,
        backgroundColor: '#12151a',
        webPreferences: {
          partition: SPOTIFY_PARTITION,
          nodeIntegration: false,
          contextIsolation: true
        }
      })

      loginWin.maximize()
      loginWin.show()

      // Keep OAuth / Google / Apple / Facebook / Family verification popups inside the same session
      loginWin.webContents.setWindowOpenHandler(({ url }) => {
        if (url && /^https?:\/\//i.test(url)) {
          void loginWin.loadURL(url)
        }
        return { action: 'deny' }
      })

      let settled = false
      let spDcSeenAt = 0
      let navigatedToOpenPlayer = false
      let sniffedToken = ''
      let sniffedClientToken = ''
      let verifying = false

      const finish = (cb: () => void) => {
        if (settled) return
        settled = true
        clearInterval(pollTimer)
        try {
          ses.webRequest.onBeforeSendHeaders(null)
        } catch {
          // ignore
        }
        cb()
      }

      ses.webRequest.onBeforeSendHeaders(
        { urls: ['https://*.spotify.com/*'] },
        (details, callback) => {
          const reqHeaders = details.requestHeaders || {}
          for (const [k, v] of Object.entries(reqHeaders)) {
            const lk = k.toLowerCase()
            const sv = Array.isArray(v) ? v[0] : v
            if (!sv) continue
            if (lk === 'authorization' && sv.startsWith('Bearer ')) {
              const tok = sv.slice(7).trim()
              if (
                tok.length > 60 &&
                (details.url.includes('api.spotify.com') ||
                  details.url.includes('api-partner.spotify.com') ||
                  details.url.includes('spclient.wg.spotify.com'))
              ) {
                sniffedToken = tok
              }
            } else if (lk === 'client-token') {
              sniffedClientToken = sv.trim()
            }
          }
          callback({ requestHeaders: reqHeaders })
        }
      )

      const pollTimer = setInterval(async () => {
        if (settled || loginWin.isDestroyed() || verifying) return
        try {
          const { cookieHeader, cookieMap } = await collectSpotifyCookies(ses)
          const hasSpDc = Boolean(cookieMap.get('sp_dc'))
          if (!hasSpDc) return

          const now = Date.now()
          if (!spDcSeenAt) spDcSeenAt = now

          const currentUrl = loginWin.webContents.getURL() || ''
          const onOpenPlayer = /^https:\/\/open\.spotify\.com\b/i.test(currentUrl)
          const onAccountsStatus =
            /^https:\/\/accounts\.spotify\.com\/(?:[a-z-]+\/)?status\b/i.test(currentUrl)

          // If Spotify stopped on accounts.spotify.com/status (common on Family/SSO logins), move to open.spotify.com
          if (!onOpenPlayer && !navigatedToOpenPlayer && (onAccountsStatus || now - spDcSeenAt > 4500)) {
            if (!/challenge|verify|mfa|two-factor|otp|consent|family|address/i.test(currentUrl)) {
              navigatedToOpenPlayer = true
              void loginWin.loadURL('https://open.spotify.com/')
              return
            }
          }

          if (!onOpenPlayer) return

          // We are authenticated on open.spotify.com — probe DOM + sniffed Bearer token
          const domHint = await probeOpenSpotifyPage(loginWin)
          const candidateToken = domHint.accessToken || sniffedToken

          if (candidateToken) {
            verifying = true
            try {
              const bundle: SpotifyTokenBundle = {
                accessToken: candidateToken,
                clientToken: sniffedClientToken || undefined,
                expiresAt:
                  domHint.expiresAt && domHint.expiresAt > now + 60_000
                    ? domHint.expiresAt
                    : now + 50 * 60_000
              }
              const profRes = await this.fetchSpotifyProfile(bundle, domHint)
              if (profRes?.verified) {
                const latestCookies = await collectSpotifyCookies(ses)
                finish(() => {
                  if (!loginWin.isDestroyed()) loginWin.close()
                  resolve({
                    cookieHeader: latestCookies.cookieHeader || cookieHeader,
                    bundle,
                    profile: profRes.profile
                  })
                })
                return
              }
            } finally {
              verifying = false
            }
          }

          // Safety net: if sp_dc is valid on open.spotify.com for >14s without sniffed token, resolve with cookies
          if (now - spDcSeenAt > 14_000) {
            const latestCookies = await collectSpotifyCookies(ses)
            finish(() => {
              if (!loginWin.isDestroyed()) loginWin.close()
              resolve({
                cookieHeader: latestCookies.cookieHeader || cookieHeader,
                bundle: candidateToken
                  ? {
                      accessToken: candidateToken,
                      clientToken: sniffedClientToken || undefined,
                      expiresAt: now + 45 * 60_000
                    }
                  : null,
                profile: domHint.nickname
                  ? {
                      userId: domHint.userId || domHint.nickname,
                      nickname: domHint.nickname,
                      avatarUrl: domHint.avatarUrl
                    }
                  : null
              })
            })
          }
        } catch {
          // ignore transient navigation errors
        }
      }, 900)

      loginWin.on('closed', async () => {
        if (settled) return
        try {
          const { cookieHeader, cookieMap } = await collectSpotifyCookies(ses)
          if (cookieMap.get('sp_dc')) {
            finish(() =>
              resolve({
                cookieHeader,
                bundle: sniffedToken
                  ? {
                      accessToken: sniffedToken,
                      clientToken: sniffedClientToken || undefined,
                      expiresAt: Date.now() + 45 * 60_000
                    }
                  : null,
                profile: null
              })
            )
            return
          }
        } catch {
          // ignore
        }
        finish(() => reject(new Error('登录窗口已关闭，未检测到有效 Spotify 登录状态')))
      })

      ses.clearStorageData({ storages: ['cookies'] }).finally(() => {
        if (!loginWin.isDestroyed()) {
          loginWin
            .loadURL('https://accounts.spotify.com/login?continue=https%3A%2F%2Fopen.spotify.com%2F')
            .catch((err) => {
              finish(() => reject(err))
            })
        }
      })
    })

    let bundle = loginResult.bundle
    let profile = loginResult.profile

    if (!bundle) {
      const headless = await this.refreshSessionTokenHeadless(loginResult.cookieHeader)
      if (headless) {
        bundle = headless.bundle
        if (!profile) {
          const profRes = await this.fetchSpotifyProfile(bundle, headless.domHint)
          if (profRes?.verified) profile = profRes.profile
        }
      }
    } else if (!profile) {
      const profRes = await this.fetchSpotifyProfile(bundle)
      if (profRes?.verified) profile = profRes.profile
    }

    const finalProfile: AuthUserProfile = profile ?? {
      userId: 'spotify-user',
      nickname: 'Spotify 用户'
    }

    if (bundle) {
      this.cachedBundle = bundle
    }

    const now = Date.now()
    this.ctx.vault.set({
      source: 'spotify',
      cookie: loginResult.cookieHeader,
      token: bundle ? serializeTokenBundle(bundle) : '',
      profile: finalProfile,
      loginMethod: 'web-fallback',
      updatedAt: now
    })
    this.ctx.emitLibraryChanged('spotify')
    return {
      source: 'spotify',
      loggedIn: true,
      profile: finalProfile,
      loginMethod: 'web-fallback',
      updatedAt: now
    }
  }

  async logout(): Promise<void> {
    this.cachedBundle = null
    this.likedTrackIds.clear()
    this.lastHydrateAttemptAt = 0
    this.ctx.vault.delete('spotify')
    try {
      await session.fromPartition(SPOTIFY_PARTITION).clearStorageData({ storages: ['cookies'] })
    } catch {
      // ignore
    }
    this.ctx.emitLibraryChanged('spotify')
  }

  async getPlaylists(): Promise<Playlist[]> {
    const bundle = await this.getTokenBundle()
    if (!bundle) return []

    // Auto-hydrate placeholder profiles on sync (e.g. accounts migrated from older build)
    if (isPlaceholderProfile(this.getCred()?.profile)) {
      void this.ensureHydratedProfile()
    }

    const [likedJson, listItems] = await Promise.all([
      this.apiGet('/me/tracks?limit=1', bundle),
      this.apiGetPaginatedItems('/me/playlists?limit=50', bundle, 3)
    ])

    let playlistsRaw = listItems
    // Fallback for Family / restricted scopes: fetch by explicit user id if /me/playlists came back empty
    if (playlistsRaw.length === 0) {
      const rawUserId = (this.getCred()?.profile?.userId || '').split('·')[0].trim()
      if (rawUserId && rawUserId !== 'spotify-user') {
        playlistsRaw = await this.apiGetPaginatedItems(
          `/users/${encodeURIComponent(rawUserId)}/playlists?limit=50`,
          bundle,
          2
        )
      }
    }

    const out: Playlist[] = []
    const likedTotal = Number(likedJson?.total ?? 0)
    out.push({
      id: 'sp-liked',
      source: 'spotify',
      title: '我喜欢的歌曲',
      creator: this.getCred()?.profile?.nickname || 'Spotify',
      coverUrl: LIKED_PLAYLIST_COVER_URL,
      trackCount: likedTotal,
      isLikedPlaylist: true,
      canEdit: false
    })
    for (const p of playlistsRaw) {
      if (!p?.id) continue
      out.push({
        id: String(p.id),
        source: 'spotify',
        title: String(p.name ?? '未命名歌单'),
        creator: String(p.owner?.display_name ?? p.owner?.id ?? ''),
        coverUrl: p.images?.[0]?.url ? String(p.images[0].url) : undefined,
        trackCount: Number(p.tracks?.total ?? 0),
        isLikedPlaylist: false,
        canEdit: false
      })
    }
    return out
  }

  async getPlaylistTracks(playlistId: string): Promise<Track[]> {
    const bundle = await this.getTokenBundle()
    if (!bundle) return []
    const localCounts = this.ctx.db.getPlayCountMap('spotify')
    const endpoint =
      playlistId === 'sp-liked'
        ? '/me/tracks?limit=50'
        : `/playlists/${encodeURIComponent(playlistId)}/tracks?limit=100`
    const items = await this.apiGetPaginatedItems(endpoint, bundle, playlistId === 'sp-liked' ? 3 : 2)
    const isLiked = playlistId === 'sp-liked'
    return items
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .map((it: any) => it?.track)
      // Filter out null items, local-only placeholders without id, and podcast episodes
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .filter((t: any) => Boolean(t && t.id && (!t.type || t.type === 'track')))
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .map((raw: any) => {
        const t = mapSpotifyTrack(raw)
        t.playCount = localCounts.get(t.id) ?? 0
        t.liked = isLiked ? true : this.likedTrackIds.has(t.id)
        if (isLiked) this.likedTrackIds.add(t.id)
        return t
      })
  }

  async getAlbumShelf(): Promise<AlbumShelfResult> {
    const bundle = await this.getTokenBundle()
    if (!bundle) {
      return {
        source: 'spotify',
        visibleAlbums: [],
        hiddenAlbums: [],
        totalCount: 0,
        maxDefaultCount: 30
      }
    }

    if (isPlaceholderProfile(this.getCred()?.profile)) {
      void this.ensureHydratedProfile()
    }

    const playCountMap = this.ctx.db.getPlayCountMap('spotify')
    const [savedAlbumItems, likedTracks] = await Promise.all([
      this.apiGetPaginatedItems('/me/albums?limit=50', bundle, 3),
      this.getPlaylistTracks('sp-liked')
    ])

    const collectedAlbums: Album[] = savedAlbumItems
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .map((entry: any) => entry?.album)
      .filter(Boolean)
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .map((al: any) => {
        const artist = Array.isArray(al.artists)
          ? al.artists.map((a: { name?: string }) => String(a?.name ?? '')).filter(Boolean).join(' / ')
          : 'Unknown Artist'
        const year = al.release_date
          ? Number.parseInt(String(al.release_date).slice(0, 4), 10) || undefined
          : undefined
        return {
          id: String(al.id),
          source: 'spotify' as const,
          title: String(al.name ?? '未知专辑'),
          artist,
          coverUrl: al.images?.[0]?.url ? String(al.images[0].url) : undefined,
          year,
          trackCount: Number(al.total_tracks ?? 0),
          totalPlayCount: 0,
          collectedTrackCount: Number(al.total_tracks ?? 0),
          isExplicitlyCollected: true
        }
      })

    return buildRankedAlbumShelf({
      source: 'spotify',
      collectedAlbums,
      likedTracks,
      playCountMap
    })
  }

  async getAlbumDetail(albumId: string, hintAlbum?: Album): Promise<Album | null> {
    const json = await this.apiGet(`/albums/${encodeURIComponent(albumId)}`)
    if (!json?.id) return hintAlbum ?? null
    const localCounts = this.ctx.db.getPlayCountMap('spotify')
    const artist = Array.isArray(json.artists)
      ? json.artists.map((a: { name?: string }) => String(a?.name ?? '')).filter(Boolean).join(' / ')
      : hintAlbum?.artist || 'Unknown Artist'
    const year = json.release_date
      ? Number.parseInt(String(json.release_date).slice(0, 4), 10) || undefined
      : hintAlbum?.year
    const coverUrl = json.images?.[0]?.url ? String(json.images[0].url) : hintAlbum?.coverUrl
    const base: Partial<Album> = {
      id: String(json.id),
      title: String(json.name ?? hintAlbum?.title ?? '未知专辑'),
      artist,
      coverUrl,
      year
    }
    const tracks: Track[] = (Array.isArray(json.tracks?.items) ? json.tracks.items : []).map(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (raw: any) => {
        const t = mapSpotifyTrack(raw, base)
        t.playCount = localCounts.get(t.id) ?? 0
        t.liked = this.likedTrackIds.has(t.id)
        return t
      }
    )
    return {
      id: String(json.id),
      source: 'spotify',
      title: base.title!,
      artist,
      coverUrl,
      year,
      trackCount: tracks.length,
      totalPlayCount: tracks.reduce((s, t) => s + (t.playCount ?? 0), 0),
      collectedTrackCount: tracks.length,
      isExplicitlyCollected: hintAlbum?.isExplicitlyCollected,
      tracks
    }
  }

  async search(keyword: string): Promise<SearchResult> {
    const q = keyword.trim()
    if (!q) return { source: 'spotify', keyword: q, tracks: [], albums: [], artists: [] }
    const json = await this.apiGet(
      `/search?q=${encodeURIComponent(q)}&type=track,album,artist&limit=24`
    )
    const tracks: Track[] = (Array.isArray(json?.tracks?.items) ? json.tracks.items : []).map(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (t: any) => mapSpotifyTrack(t)
    )
    const albums: Album[] = (Array.isArray(json?.albums?.items) ? json.albums.items : []).map(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (al: any) => ({
        id: String(al.id),
        source: 'spotify' as const,
        title: String(al.name ?? '未知专辑'),
        artist: Array.isArray(al.artists)
          ? al.artists.map((a: { name?: string }) => String(a?.name ?? '')).filter(Boolean).join(' / ')
          : '',
        coverUrl: al.images?.[0]?.url ? String(al.images[0].url) : undefined,
        year: al.release_date ? Number.parseInt(String(al.release_date).slice(0, 4), 10) || undefined : undefined,
        trackCount: Number(al.total_tracks ?? 0),
        totalPlayCount: 0,
        collectedTrackCount: 0
      })
    )
    const artists: ArtistSummary[] = (
      Array.isArray(json?.artists?.items) ? json.artists.items : []
    ).map(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (ar: any) => ({
        id: String(ar.id),
        source: 'spotify' as const,
        name: String(ar.name ?? ''),
        avatarUrl: ar.images?.[0]?.url ? String(ar.images[0].url) : undefined,
        albumCount: 0
      })
    )
    return { source: 'spotify', keyword: q, tracks, albums, artists }
  }

  async resolveStreamUrl(track: Track, requestedQuality: AudioQuality): Promise<StreamResolution> {
    let previewUrl = track.extra?.previewUrl || ''
    if (!previewUrl && track.id) {
      const detail = await this.apiGet(`/tracks/${encodeURIComponent(track.id)}`)
      if (detail?.preview_url) previewUrl = String(detail.preview_url)
    }
    if (previewUrl) {
      const proxyUrl = streamProxy.register(previewUrl, { 'User-Agent': SPOTIFY_UA }, 'audio/mpeg')
      return {
        url: proxyUrl,
        actualQuality: 'standard',
        requestedQuality,
        format: 'mp3',
        isPreviewOnly: true,
        notice: 'Spotify Web API 受 DRM 限制，当前播放官方预览流'
      }
    }
    return {
      url: '',
      actualQuality: requestedQuality,
      requestedQuality,
      notice: 'Spotify 完整音频流受 Widevine DRM 保护，该曲目暂未提供公开预览音频'
    }
  }

  async getLyrics(track: Track): Promise<LyricResult> {
    return fetchLrclibLyrics(track)
  }

  async getArtistDetail(artistName: string, hintId?: string): Promise<ArtistDetail | null> {
    let artistId = hintId || ''
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let artistObj: any = null
    if (artistId) {
      artistObj = await this.apiGet(`/artists/${encodeURIComponent(artistId)}`)
    }
    if (!artistObj?.id) {
      const s = await this.apiGet(
        `/search?q=${encodeURIComponent(artistName)}&type=artist&limit=3`
      )
      artistObj = s?.artists?.items?.[0] ?? null
      artistId = artistObj?.id ? String(artistObj.id) : ''
    }
    if (!artistObj?.id) return null

    const [topJson, albJson] = await Promise.all([
      this.apiGet(`/artists/${encodeURIComponent(artistId)}/top-tracks?market=from_token`),
      this.apiGet(`/artists/${encodeURIComponent(artistId)}/albums?include_groups=album,single&limit=40`)
    ])
    const hotTracks: Track[] = (Array.isArray(topJson?.tracks) ? topJson.tracks : []).map(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (t: any) => mapSpotifyTrack(t)
    )
    const albums: Album[] = (Array.isArray(albJson?.items) ? albJson.items : []).map(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (al: any) => ({
        id: String(al.id),
        source: 'spotify' as const,
        title: String(al.name ?? '未知专辑'),
        artist: String(artistObj.name ?? artistName),
        coverUrl: al.images?.[0]?.url ? String(al.images[0].url) : undefined,
        year: al.release_date ? Number.parseInt(String(al.release_date).slice(0, 4), 10) || undefined : undefined,
        trackCount: Number(al.total_tracks ?? 0),
        totalPlayCount: 0,
        collectedTrackCount: 0
      })
    )
    return {
      id: artistId,
      source: 'spotify',
      name: String(artistObj.name ?? artistName),
      avatarUrl: artistObj.images?.[0]?.url ? String(artistObj.images[0].url) : undefined,
      bio: Array.isArray(artistObj.genres) && artistObj.genres.length > 0
        ? `风格标签：${artistObj.genres.slice(0, 5).join(' · ')}`
        : '',
      hotTracks,
      albums
    }
  }

  async getExploreFeed(refreshSeed = 0): Promise<ExploreFeed> {
    const bundle = await this.getTokenBundle()
    const [likedTracks, topJson] = await Promise.all([
      bundle ? this.getPlaylistTracks('sp-liked') : Promise.resolve([]),
      bundle ? this.apiGet('/me/top/tracks?limit=30&time_range=short_term', bundle) : Promise.resolve(null)
    ])
    const topTracks: Track[] = (Array.isArray(topJson?.items) ? topJson.items : []).map(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (t: any) => mapSpotifyTrack(t)
    )
    const pool = dedupeTracks([...topTracks, ...likedTracks])
    const dateLabel = getTodayDateLabel()
    const seed = `spotify-${dateLabel}-${refreshSeed}`
    const daily30 = seededShuffle(pool, `${seed}-daily`).slice(0, 30)
    const guessYouLike = seededShuffle(pool, `${seed}-guess`).slice(0, 12)
    const top30Days = topTracks.slice(0, 30)
    const used = new Set(daily30.map(trackDedupKey))
    const similarTracks = seededShuffle(
      pool.filter((t) => !used.has(trackDedupKey(t))),
      `${seed}-sim`
    ).slice(0, 20)
    return {
      source: 'spotify',
      dateLabel,
      tasteProfile: analyzeTasteProfile(pool, this.ctx.db.getPlayCountMap('spotify')),
      daily30,
      guessYouLike,
      top30Days,
      similarTracks,
      similarPlaylists: [],
      generatedAt: Date.now()
    }
  }
}
