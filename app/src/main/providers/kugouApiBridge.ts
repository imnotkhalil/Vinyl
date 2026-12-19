import { createHash, randomBytes, randomUUID } from 'crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { createRequire } from 'module'
import { dirname, join } from 'path'
import { app } from 'electron'
import type { AuthUserProfile } from '../../shared/types'
import type { CredentialVault } from '../storage/credentialVault'

export type KugouSourceKey = 'kugou' | 'kugou_lite'

export interface KugouSessionCookies {
  KUGOU_API_PLATFORM: string
  KUGOU_API_GUID: string
  KUGOU_API_MID: string
  KUGOU_API_DEV: string
  KUGOU_API_MAC: string
  KUGOU_API_WEBGL: string
  dfid?: string
  token?: string
  userid?: string
  vip_token?: string
  vip_type?: string
  t1?: string
  [key: string]: string | undefined
}

const VIP_CREDENTIAL_MAX_AGE_MS = 6 * 60 * 60 * 1000
const VIP_CREDENTIAL_REFUSED_RETRY_MS = 10 * 60 * 1000
const VIP_CREDENTIAL_UNANSWERED_RETRY_MS = 60 * 1000
const VIP_CREDENTIAL_TIMEOUT_MS = 8 * 1000

const AUTH_COOKIE_KEYS = new Set(['token', 'userid', 'user_id', 'dfid', 'vip_token', 'vip_type', 't1'])
const ACCOUNT_COOKIE_KEYS = new Set(['token', 'userid', 'user_id', 'vip_token', 'vip_type', 't1'])

const OPERATION_MODULES: Record<string, string[]> = {
  register_dev: ['register_dev'],
  login_qr_key: ['login_qr_key'],
  login_qr_create: ['login_qr_create'],
  login_qr_check: ['login_qr_check'],
  login_token: ['login_token'],
  user_detail: ['user_detail'],
  user_vip_detail: ['user_vip_detail'],
  youth_union_vip: ['youth_union_vip'],
  youth_day_vip: ['youth_day_vip'],
  youth_day_vip_upgrade: ['youth_day_vip_upgrade'],
  user_playlist: ['user_playlist'],
  user_cloud: ['user_cloud'],
  user_cloud_url: ['user_cloud_url'],
  user_listen: ['user_listen'],
  search: ['search'],
  audio: ['audio'],
  krm_audio: ['krm_audio'],
  song_url: ['song_url'],
  song_url_new: ['song_url_new'],
  song_climax: ['song_climax'],
  search_lyric: ['search_lyric'],
  lyric: ['lyric'],
  playlist_track_all: ['playlist_track_all', 'playlist_track_all_new'],
  playlist_track_all_new: ['playlist_track_all_new'],
  playlist_detail: ['playlist_detail'],
  album_detail: ['album_detail'],
  album_songs: ['album_songs'],
  artist_detail: ['artist_detail'],
  artist_albums: ['artist_albums'],
  artist_audios: ['artist_audios'],
  everyday_recommend: ['everyday_recommend'],
  everyday_history: ['everyday_history'],
  personal_fm: ['personal_fm'],
  top_card_youth: ['top_card_youth'],
  playlist_add: ['playlist_add'],
  playlist_del: ['playlist_del'],
  playlist_tracks_add: ['playlist_tracks_add'],
  playlist_tracks_del: ['playlist_tracks_del']
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type KugouModuleFn = (params: Record<string, any>) => Promise<any>
type KugouApiModules = Record<string, KugouModuleFn>

let sharedKugouApi: KugouApiModules | null = null

function loadKugouApi(): KugouApiModules {
  if (sharedKugouApi) return sharedKugouApi
  // Folia parity: always configure platform='lite' before requiring KuGouMusicApi so all modules
  // share the lite client signing config, full account library access, and daily VIP endpoints.
  process.env.platform = 'lite'
  const req = createRequire(import.meta.url)
  sharedKugouApi = req('kugoumusicapi') as KugouApiModules
  return sharedKugouApi
}

function randomUpperHex(bytes: number): string {
  return randomBytes(bytes).toString('hex').toUpperCase()
}

function createDeviceCookies(): KugouSessionCookies {
  const guid = randomUUID().replace(/-/g, '').toUpperCase()
  const digest = createHash('md5').update(guid).digest('hex')
  const mac = Array.from(randomBytes(6))
    .map((v) => v.toString(16).padStart(2, '0'))
    .join(':')
    .toUpperCase()
  return {
    KUGOU_API_PLATFORM: 'lite',
    KUGOU_API_GUID: guid,
    KUGOU_API_MID: BigInt(`0x${digest}`).toString(10),
    KUGOU_API_DEV: randomUpperHex(5),
    KUGOU_API_MAC: mac,
    KUGOU_API_WEBGL: BigInt(`0x${randomUpperHex(8)}`).toString(10)
  }
}

function parseCookieEntry(entry: unknown): [string, string] | null {
  const firstPart = String(entry || '').split(';', 1)[0]
  const sep = firstPart.indexOf('=')
  if (sep <= 0) return null
  return [firstPart.slice(0, sep).trim(), firstPart.slice(sep + 1).trim()]
}

function parseLegacyCookieString(cookieStr: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const part of String(cookieStr || '').split(';')) {
    const parsed = parseCookieEntry(part)
    if (parsed && parsed[0] && parsed[1]) {
      out[parsed[0]] = parsed[1]
    }
  }
  return out
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function isDeviceVerificationRequired(body: any): boolean {
  const code = Number(body?.errcode ?? body?.error_code)
  const msg = String(body?.error ?? body?.error_msg ?? body?.msg ?? '')
  return code === 20028 || msg.includes('本次请求需要验证')
}

function presentStr(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined
  const s = String(value).trim()
  if (!s || s === 'undefined' || s === 'null') return undefined
  return s
}

/**
 * In-process Folia-architecture bridge over KuGouMusicApi v1.6.0.
 * Maintains isolated persistent device identity + encrypted account session per Kugou source
 * (`kugou` vs `kugou_lite`), handles `register_dev` + `20028` auto-retry, atomic confirmed sign-in,
 * and `login_token` VIP credential renewal for `song_url_new`.
 */
export class KugouApiBridge {
  private readonly source: KugouSourceKey
  private readonly vault: CredentialVault
  private cookies: KugouSessionCookies | null = null
  private registrationPromise: Promise<void> | null = null
  private vipCredentialPromise: Promise<void> | null = null
  private vipCredentialChecked = { token: '', until: 0 }
  private sessionGeneration = 0

  constructor(source: KugouSourceKey, vault: CredentialVault) {
    this.source = source
    this.vault = vault
  }

  private getDeviceFilePath(): string | null {
    try {
      return join(app.getPath('userData'), `kugou-device-${this.source}.json`)
    } catch {
      return null
    }
  }

  private loadDeviceCookies(): KugouSessionCookies {
    const filePath = this.getDeviceFilePath()
    if (filePath && existsSync(filePath)) {
      try {
        const parsed = JSON.parse(readFileSync(filePath, 'utf8')) as Partial<KugouSessionCookies>
        if (parsed && parsed.KUGOU_API_GUID && parsed.KUGOU_API_MID) {
          return {
            ...createDeviceCookies(),
            ...parsed,
            KUGOU_API_PLATFORM: 'lite'
          }
        }
      } catch {
        // regenerate below
      }
    }
    const created = createDeviceCookies()
    this.saveDeviceCookies(created)
    return created
  }

  private saveDeviceCookies(c: KugouSessionCookies): void {
    const filePath = this.getDeviceFilePath()
    if (!filePath) return
    try {
      mkdirSync(dirname(filePath), { recursive: true })
      const deviceOnly: Partial<KugouSessionCookies> = {
        KUGOU_API_PLATFORM: 'lite',
        KUGOU_API_GUID: c.KUGOU_API_GUID,
        KUGOU_API_MID: c.KUGOU_API_MID,
        KUGOU_API_DEV: c.KUGOU_API_DEV,
        KUGOU_API_MAC: c.KUGOU_API_MAC,
        KUGOU_API_WEBGL: c.KUGOU_API_WEBGL,
        ...(c.dfid ? { dfid: c.dfid } : {})
      }
      writeFileSync(filePath, JSON.stringify(deviceOnly), 'utf8')
    } catch {
      // ignore fs failures in read-only environments
    }
  }

  ensureCookies(): KugouSessionCookies {
    if (this.cookies) return this.cookies
    const base = this.loadDeviceCookies()
    const cred = this.vault.get(this.source)
    if (cred?.cookie) {
      let restored = false
      // New JSON session format
      if (cred.cookie.trim().startsWith('{')) {
        try {
          const parsed = JSON.parse(cred.cookie) as Partial<KugouSessionCookies>
          if (parsed && typeof parsed === 'object') {
            Object.assign(base, parsed, { KUGOU_API_PLATFORM: 'lite' })
            restored = true
          }
        } catch {
          // fall through to legacy parser
        }
      }
      // Seamless migration from older Vinyl cookie format (`t=...; token=...; userid=...; dfid=...`)
      if (!restored) {
        const legacy = parseLegacyCookieString(cred.cookie)
        const token = presentStr(cred.token ?? legacy.token ?? legacy.t)
        const userid = presentStr(legacy.userid ?? legacy.KugooID ?? cred.profile?.userId)
        const dfid = presentStr(legacy.dfid)
        const mid = presentStr(legacy.mid)
        if (token && userid && /^\d+$/.test(userid)) {
          base.token = token
          base.userid = userid
        }
        if (dfid && dfid !== '-') base.dfid = dfid
        if (mid && /^\d+$/.test(mid)) base.KUGOU_API_MID = mid
      }
    }
    this.cookies = base
    return this.cookies
  }

  private persist(profileOverride?: AuthUserProfile, loginMethodOverride?: 'qr' | 'web-fallback'): void {
    if (!this.cookies) return
    this.saveDeviceCookies(this.cookies)
    if (this.cookies.token && this.cookies.userid) {
      const existing = this.vault.get(this.source)
      this.vault.set({
        source: this.source,
        cookie: JSON.stringify(this.cookies),
        token: this.cookies.token,
        profile: profileOverride ?? existing?.profile ?? {
          userId: this.cookies.userid,
          nickname: this.source === 'kugou_lite' ? '酷狗概念版用户' : '酷狗用户'
        },
        loginMethod: loginMethodOverride ?? existing?.loginMethod ?? 'qr',
        updatedAt: Date.now()
      })
    }
  }

  getUserId(): string {
    const c = this.ensureCookies()
    return presentStr(c.userid) ?? ''
  }

  getToken(): string {
    const c = this.ensureCookies()
    return presentStr(c.token) ?? ''
  }

  hasAuthenticatedSession(): boolean {
    const c = this.ensureCookies()
    return Boolean(presentStr(c.token) && presentStr(c.userid))
  }

  hasVipSession(): boolean {
    return this.hasAuthenticatedSession()
  }

  adoptExternalLogin(
    token: string,
    userid: string,
    extra?: { dfid?: string; profile?: AuthUserProfile; loginMethod?: 'qr' | 'web-fallback' }
  ): void {
    const c = this.ensureCookies()
    delete c.vip_token
    delete c.vip_type
    delete c.t1
    c.token = token
    c.userid = userid
    if (extra?.dfid && extra.dfid !== '-') c.dfid = extra.dfid
    this.vipCredentialChecked = { token: '', until: 0 }
    this.persist(extra?.profile, extra?.loginMethod ?? 'web-fallback')
  }

  updateProfile(profile: AuthUserProfile): void {
    this.persist(profile)
  }

  logout(): void {
    this.sessionGeneration += 1
    const c = this.ensureCookies()
    const clean = Object.fromEntries(
      Object.entries(c).filter(([k]) => !AUTH_COOKIE_KEYS.has(k.toLowerCase()))
    ) as KugouSessionCookies
    this.cookies = { ...createDeviceCookies(), ...clean, KUGOU_API_PLATFORM: 'lite' }
    this.vipCredentialChecked = { token: '', until: 0 }
    this.saveDeviceCookies(this.cookies)
    this.vault.delete(this.source)
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private adoptConfirmedSignIn(sessionCookies: KugouSessionCookies, data: any, responseCookies: Record<string, string>): void {
    const token = presentStr(data?.token ?? responseCookies.token)
    const userId = presentStr(data?.userid ?? data?.user_id ?? responseCookies.userid ?? responseCookies.user_id)
    if (token && userId) {
      delete sessionCookies.vip_token
      delete sessionCookies.vip_type
      delete sessionCookies.t1
      sessionCookies.token = token
      sessionCookies.userid = userId
      delete sessionCookies.user_id
      const vipToken = presentStr(data?.vip_token ?? responseCookies.vip_token)
      const vipType = presentStr(data?.vip_type ?? responseCookies.vip_type)
      if (vipToken) sessionCookies.vip_token = vipToken
      if (vipType && vipType !== '0') sessionCookies.vip_type = vipType
      this.vipCredentialChecked = { token: '', until: 0 }
    }
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private mergeResponseSession(operation: string, result: any): any {
    const sessionCookies = this.ensureCookies()
    const body = result?.body ?? result
    const data = body?.data ?? body
    const responseCookies: Record<string, string> = {}
    const nextCookies: unknown[] = Array.isArray(result?.cookie) ? result.cookie : []

    for (const entry of nextCookies) {
      const parsed = parseCookieEntry(entry)
      if (!parsed) continue
      const [name, rawVal] = parsed
      const key = name.toLowerCase()
      const val = presentStr(rawVal)
      if (ACCOUNT_COOKIE_KEYS.has(key)) {
        if (val) responseCookies[key] = val
        continue
      }
      if (!val && AUTH_COOKIE_KEYS.has(key)) continue
      if (val !== undefined) sessionCookies[name] = val
    }

    // Folia D604 invariant: ONLY confirmed QR sign-in (status === 4) updates account token + userid atomically
    if (operation === 'login_qr_check' && Number(data?.status) === 4) {
      this.adoptConfirmedSignIn(sessionCookies, data, responseCookies)
    }
    const respDfid = presentStr(data?.dfid)
    if (respDfid && respDfid !== '-') {
      sessionCookies.dfid = respDfid
    }
    this.persist()
    return body
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private async invokeModule(operation: string, params: Record<string, any> = {}): Promise<any> {
    const loaded = loadKugouApi()
    const candidates = OPERATION_MODULES[operation]
    if (!candidates) throw new Error(`Unsupported KuGou operation: ${operation}`)
    const moduleName = candidates.find((name) => typeof loaded[name] === 'function')
    if (!moduleName) throw new Error(`KuGouMusicApi module unavailable: ${operation}`)

    const sessionCookies = this.ensureCookies()
    const generation = this.sessionGeneration
    const userId = presentStr(sessionCookies.userid)
    const token = presentStr(sessionCookies.token)

    const safeParams = Object.fromEntries(
      Object.entries(params).filter(
        ([k]) => !['token', 'vip_token', 'viptype', 'vip_type', 'cookie', 'dfid'].includes(k.toLowerCase())
      )
    )

    const result = await loaded[moduleName]({
      ...safeParams,
      ...(userId ? { userid: userId, uid: userId } : {}),
      ...(token ? { token } : {}),
      cookie: { ...sessionCookies }
    })

    if (generation !== this.sessionGeneration) {
      throw new Error('KuGou session changed during request')
    }
    return this.mergeResponseSession(operation, result)
  }

  private async ensureRegistered(force = false): Promise<void> {
    const sessionCookies = this.ensureCookies()
    if (this.registrationPromise) return this.registrationPromise
    if (!force && presentStr(sessionCookies.dfid) && sessionCookies.dfid !== '-') return

    if (force) {
      delete sessionCookies.dfid
      this.saveDeviceCookies(sessionCookies)
    }

    this.registrationPromise = (async () => {
      try {
        await this.invokeModule('register_dev')
      } finally {
        this.registrationPromise = null
      }
    })()
    return this.registrationPromise
  }

  /**
   * Folia parity: QR login does not issue `vip_token`. Renew via `login_token` once per run
   * (cached 6h) to unlock full-length playback on `/v6/priv_url` (`song_url_new`).
   */
  private async ensureVipCredential(): Promise<void> {
    const session = this.ensureCookies()
    const token = presentStr(session.token)
    const userid = presentStr(session.userid)
    if (!token || !userid) return
    if (this.vipCredentialChecked.token === token && Date.now() < this.vipCredentialChecked.until) return

    const loaded = loadKugouApi()
    const refresh = loaded.login_token
    if (typeof refresh !== 'function') return

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let result: any
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      result = await Promise.race([
        refresh({ token, userid, cookie: { ...session } }),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(
            () => reject(new Error(`login_token timeout after ${VIP_CREDENTIAL_TIMEOUT_MS}ms`)),
            VIP_CREDENTIAL_TIMEOUT_MS
          )
        })
      ])
    } catch (error) {
      const refused =
        Boolean(error) &&
        typeof error === 'object' &&
        !(error instanceof Error) &&
        !((error as { body?: { msg?: unknown } }).body?.msg instanceof Error)
      this.vipCredentialChecked = {
        token,
        until: Date.now() + (refused ? VIP_CREDENTIAL_REFUSED_RETRY_MS : VIP_CREDENTIAL_UNANSWERED_RETRY_MS)
      }
      return
    } finally {
      if (timer) clearTimeout(timer)
    }

    this.vipCredentialChecked = { token, until: Date.now() + VIP_CREDENTIAL_MAX_AGE_MS }
    const current = this.ensureCookies()
    if (current !== session || current.token !== token || current.userid !== userid) return

    const body = result?.body ?? result
    const data = body?.data
    if (Number(body?.status) !== 1 || !data || typeof data !== 'object') return

    const responseId = presentStr(data.userid ?? data.user_id)
    if (responseId && responseId !== userid) return

    const responseCookies: Record<string, string> = {}
    const nextCookies: unknown[] = Array.isArray(result?.cookie) ? result.cookie : []
    for (const entry of nextCookies) {
      const parsed = parseCookieEntry(entry)
      if (!parsed) continue
      const key = parsed[0].toLowerCase()
      const val = presentStr(parsed[1])
      if (ACCOUNT_COOKIE_KEYS.has(key) && val) responseCookies[key] = val
    }

    const newToken = presentStr(data.token ?? responseCookies.token)
    const t1 = presentStr(data.t1 ?? responseCookies.t1)
    const vipToken = presentStr(data.vip_token ?? responseCookies.vip_token)
    const vipType = presentStr(data.vip_type ?? responseCookies.vip_type)

    if (newToken) current.token = newToken
    if (t1) current.t1 = t1
    if (vipToken) current.vip_token = vipToken
    else delete current.vip_token
    if (vipType && vipType !== '0') current.vip_type = vipType
    else delete current.vip_type

    this.vipCredentialChecked = { token: current.token ?? token, until: this.vipCredentialChecked.until }
    this.persist()
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  async request(operation: string, params: Record<string, any> = {}): Promise<any> {
    if (operation !== 'register_dev') {
      await this.ensureRegistered(false)
    }

    if (operation === 'song_url_new') {
      if (!this.vipCredentialPromise) {
        const pending = this.ensureVipCredential().catch(() => undefined)
        this.vipCredentialPromise = pending
        void pending.then(() => {
          if (this.vipCredentialPromise === pending) this.vipCredentialPromise = null
        })
      }
      if (!this.ensureCookies().vip_token) {
        await this.vipCredentialPromise
      }
      if (!this.ensureCookies().vip_token) {
        return { status: 0, data: null, vip_credential: false }
      }
    }

    let body = await this.invokeModule(operation, params)
    // Folia parity: device verification error 20028 -> force re-register dfid and retry once
    if (operation !== 'register_dev' && isDeviceVerificationRequired(body)) {
      await this.ensureRegistered(true)
      body = await this.invokeModule(operation, params)
    }
    return body
  }
}
