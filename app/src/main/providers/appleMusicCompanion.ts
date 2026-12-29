import { ChildProcess, spawn } from 'child_process'
import { existsSync } from 'fs'
import { join } from 'path'
import { app } from 'electron'
import type { AuthUserProfile } from '../../shared/types'
import type { AppleBridgeStateEvent, AppleMusicKitPlayResult } from './appleMusicKitBridge'

interface PendingRpc {
  resolve: (value: { ok: boolean; data?: unknown; error?: string }) => void
  timer: NodeJS.Timeout
}

export interface CompanionAccountInfo {
  authorized: boolean
  storefront: string
  storefrontName?: string
  profile: AuthUserProfile
  musicUserToken?: string
}

export interface CompanionPlayStatus {
  isPlaying: boolean
  currentTime: number
  duration: number
  state: number
  previewOnly: boolean
  itemId: string
  errorCode?: string
}

const HELPER_SCRIPT_HEADER = `
const mk = window.MusicKit && typeof window.MusicKit.getInstance === 'function'
  ? window.MusicKit.getInstance()
  : null;
const modernApi = mk && mk.api && mk.api.v3;
const legacyApi = mk && mk.api;
const callApi = modernApi && typeof modernApi.music === 'function'
  ? modernApi.music.bind(modernApi)
  : (legacyApi && typeof legacyApi.music === 'function'
      ? (p, q, opts) => (opts && opts.fetchOptions ? legacyApi.music(p, q, opts.fetchOptions) : legacyApi.music(p, q))
      : null);

async function alignStorefrontInPage() {
  if (!mk || !callApi) return { storefront: '', previewOnly: false, subscribed: null };
  let sf = window.__vinylStorefront || '';
  if (!sf) {
    try {
      const r = await callApi('v1/me/storefront');
      const id = r && r.data && r.data.data && r.data.data[0] && r.data.data[0].id;
      if (typeof id === 'string' && /^[a-z]{2}$/i.test(id)) {
        sf = id.toLowerCase();
        window.__vinylStorefront = sf;
      }
    } catch (_) {}
  }
  const account = sf || (typeof mk.storefrontCountryCode === 'string' ? mk.storefrontCountryCode.toLowerCase() : '');
  if (mk.isAuthorized === true && /^[a-z]{2}$/.test(account)) {
    if (mk.storefrontId !== account) {
      try { mk.storefrontId = account; } catch (_) {}
      window.__vinylStorefrontAligned = true;
    }
    const modes = window.MusicKit && window.MusicKit.PlaybackMode;
    if (modes && mk.playbackMode === modes.PREVIEW_ONLY && typeof mk.hasMusicSubscription === 'function') {
      if (typeof window.__vinylSubscribed !== 'boolean') {
        try {
          const ans = await Promise.race([
            Promise.resolve(mk.hasMusicSubscription()),
            new Promise((r) => setTimeout(() => r(null), 3500))
          ]);
          if (typeof ans === 'boolean') window.__vinylSubscribed = ans;
        } catch (_) {}
      }
      if (window.__vinylSubscribed === true) {
        try { mk.playbackMode = modes.MIXED_CONTENT; } catch (_) {}
      }
    }
  }
  return {
    storefront: String(mk.storefrontId || account || ''),
    previewOnly: mk.previewOnly === true,
    subscribed: typeof window.__vinylSubscribed === 'boolean' ? window.__vinylSubscribed : null
  };
}
`

export function resolveAppleCompanionExe(): string | null {
  if (process.platform !== 'win32') return null
  const candidates = [
    join(process.resourcesPath, 'apple-music-companion', 'VinylAppleMusicCompanion.exe'),
    join(app.getAppPath(), 'build', 'apple-music-companion', 'VinylAppleMusicCompanion.exe'),
    join(process.cwd(), 'build', 'apple-music-companion', 'VinylAppleMusicCompanion.exe')
  ]
  for (const c of candidates) {
    if (existsSync(c)) return c
  }
  return null
}

/**
 * Native Windows Edge WebView2 Companion host for Apple Music:
 * - Drives the authentic `https://music.apple.com/` page with Microsoft Edge WebView2 Evergreen
 *   (Microsoft-signed production Widevine/PlayReady DRM — zero CastLabs/EVS dependency!).
 * - Implements Folia's proven breakthroughs:
 *   1. Authentic `music.apple.com` page + `window.MusicKit.getInstance()` (no synthetic HTML bridge)
 *   2. Mainland China `/cn` redirect storefront alignment (`mk.storefrontId` + `PREVIEW_ONLY -> MIXED_CONTENT`)
 *   3. `keepVisible` controller pinning during initial start to prevent Chromium `prerender::DeferMediaLoad`
 *   4. Authenticated in-page `mk.api.v3.music` calls for real profile/avatar, full library & TTML lyrics
 */
export class AppleMusicCompanion {
  private proc: ChildProcess | null = null
  private startPromise: Promise<void> | null = null
  private seq = 0
  private pending = new Map<string, PendingRpc>()
  private stdoutBuf = ''

  private docReady = false
  private docUrl = ''
  private docWaiters: Array<() => void> = []
  private loginClosedListeners = new Set<() => void>()

  private stateSink: ((ev: AppleBridgeStateEvent) => void) | null = null
  private pollTimer: NodeJS.Timeout | null = null
  private pollBusy = false
  private visibilityPinned = false
  private pinFailsafeTimer: NodeJS.Timeout | null = null
  private lastSoundingPos: number | null = null
  private activePlayToken = 0
  private seekSeq = 0
  private endedEmittedForToken = -1
  private trackedDurationSec = 0
  private activeLoginPromise: Promise<CompanionAccountInfo> | null = null

  isSupported(): boolean {
    return Boolean(resolveAppleCompanionExe())
  }

  setStateSink(sink: (ev: AppleBridgeStateEvent) => void): void {
    this.stateSink = sink
  }

  private getProfileDir(): string {
    return join(app.getPath('userData'), 'apple-music-companion')
  }

  private nextId(): string {
    return `r${++this.seq}_${Date.now().toString(36)}`
  }

  private failAllPending(reason: string): void {
    for (const [, p] of this.pending) {
      clearTimeout(p.timer)
      p.resolve({ ok: false, error: reason })
    }
    this.pending.clear()
  }

  private async ensureStarted(showOnStart = false): Promise<void> {
    if (this.proc && !this.proc.killed && this.proc.exitCode === null) {
      return
    }
    if (this.startPromise) return this.startPromise

    const exe = resolveAppleCompanionExe()
    if (!exe) {
      throw new Error('未找到 Windows WebView2 Apple Music 伴侣组件（VinylAppleMusicCompanion.exe）')
    }

    this.startPromise = new Promise<void>((resolve, reject) => {
      let settled = false
      const startupTimer = setTimeout(() => {
        if (!settled) {
          settled = true
          this.dispose()
          reject(new Error('Apple Music WebView2 伴侣启动超时，请确认已安装 Edge WebView2 运行时'))
        }
      }, 20_000)

      const args = [`--profile=${this.getProfileDir()}`]
      if (showOnStart) args.push('--show-on-start')
      // IMPORTANT: Do NOT pass windowsHide: true for a WinExe GUI app — libuv sets STARTUPINFO.wShowWindow = SW_HIDE,
      // which makes Windows ignore the companion's very first Form.Show() call!
      const child = spawn(exe, args, {
        stdio: ['pipe', 'pipe', 'ignore']
      })
      this.proc = child
      this.stdoutBuf = ''
      this.docReady = false
      this.docUrl = ''

      child.stdout?.setEncoding('utf8')
      child.stdout?.on('data', (chunk: string) => {
        this.stdoutBuf += chunk
        let idx: number
        while ((idx = this.stdoutBuf.indexOf('\n')) >= 0) {
          const rawLine = this.stdoutBuf.slice(0, idx).trim()
          this.stdoutBuf = this.stdoutBuf.slice(idx + 1)
          if (!rawLine) continue
          try {
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const msg = JSON.parse(rawLine) as any
            if (msg.event === 'started') {
              if (!settled) {
                settled = true
                clearTimeout(startupTimer)
                resolve()
              }
            } else if (msg.event === 'runtime-unavailable') {
              if (!settled) {
                settled = true
                clearTimeout(startupTimer)
                reject(new Error('系统缺少 Microsoft Edge WebView2 运行时，无法启动 Apple Music 伴侣'))
              }
            } else if (msg.event === 'document') {
              this.docReady = Boolean(msg.ready)
              this.docUrl = typeof msg.url === 'string' ? msg.url : ''
              if (this.docReady) {
                const waiters = this.docWaiters.splice(0)
                for (const fn of waiters) fn()
              }
            } else if (msg.event === 'login-window-closed') {
              for (const fn of this.loginClosedListeners) fn()
            } else if (typeof msg.id === 'string') {
              const p = this.pending.get(msg.id)
              if (p) {
                this.pending.delete(msg.id)
                clearTimeout(p.timer)
                p.resolve({
                  ok: Boolean(msg.ok),
                  data: msg.data,
                  error: typeof msg.error === 'string' ? msg.error : undefined
                })
              }
            }
          } catch {
            // ignore malformed stdout lines
          }
        }
      })

      child.on('error', (err) => {
        if (!settled) {
          settled = true
          clearTimeout(startupTimer)
          reject(err)
        }
        this.cleanupProcessRef(child)
      })

      child.on('exit', () => {
        if (!settled) {
          settled = true
          clearTimeout(startupTimer)
          reject(new Error('Apple Music 伴侣进程异常退出'))
        }
        this.cleanupProcessRef(child)
      })
    }).finally(() => {
      this.startPromise = null
    })

    return this.startPromise
  }

  private cleanupProcessRef(child: ChildProcess): void {
    if (this.proc === child) {
      this.proc = null
      this.docReady = false
      this.docUrl = ''
      this.visibilityPinned = false
      this.stopPoller()
      this.failAllPending('disconnected')
    }
  }

  private async sendCommand(
    operation: string,
    payload: Record<string, unknown> = {},
    timeoutMs = 20_000
  ): Promise<{ ok: boolean; data?: unknown; error?: string }> {
    await this.ensureStarted()
    if (!this.proc?.stdin || this.proc.stdin.destroyed) {
      return { ok: false, error: 'disconnected' }
    }
    const id = this.nextId()
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        if (this.pending.delete(id)) {
          resolve({ ok: false, error: 'timeout' })
        }
      }, timeoutMs)
      this.pending.set(id, { resolve, timer })
      try {
        this.proc!.stdin!.write(`${JSON.stringify({ id, operation, ...payload })}\n`)
      } catch {
        this.pending.delete(id)
        clearTimeout(timer)
        resolve({ ok: false, error: 'write-failed' })
      }
    })
  }

  private async waitForMusicPage(timeoutMs = 22_000): Promise<boolean> {
    await this.ensureStarted()
    const deadline = Date.now() + timeoutMs

    while (Date.now() < deadline) {
      if (this.docReady && this.docUrl.startsWith('https://music.apple.com')) {
        const probe = await this.sendCommand(
          'evaluate',
          {
            expression: `(() => {
              const mk = window.MusicKit && typeof window.MusicKit.getInstance === 'function' ? window.MusicKit.getInstance() : null;
              return Boolean(mk && mk.api);
            })()`
          },
          4000
        )
        if (probe.ok && probe.data === true) {
          return true
        }
      } else if (this.docReady && this.docUrl === 'about:blank') {
        await this.sendCommand('navigate', { url: 'https://music.apple.com/' }, 15_000)
      }
      await new Promise<void>((r) => {
        const t = setTimeout(r, 450)
        this.docWaiters.push(() => {
          clearTimeout(t)
          r()
        })
      })
    }
    return false
  }

  private async evaluateInMusicPage<T = unknown>(
    expression: string,
    timeoutMs = 20_000
  ): Promise<{ ok: boolean; data?: T; error?: string }> {
    const ready = await this.waitForMusicPage(16_000)
    if (!ready) return { ok: false, error: 'music-page-not-ready' }
    const res = await this.sendCommand('evaluate', { expression }, timeoutMs)
    if (!res.ok && res.error === 'stale-document') {
      const readyAgain = await this.waitForMusicPage(12_000)
      if (!readyAgain) return { ok: false, error: 'stale-document' }
      return (await this.sendCommand('evaluate', { expression }, timeoutMs)) as {
        ok: boolean
        data?: T
        error?: string
      }
    }
    return res as { ok: boolean; data?: T; error?: string }
  }

  private setVisibilityPin(active: boolean): void {
    if (this.pinFailsafeTimer) {
      clearTimeout(this.pinFailsafeTimer)
      this.pinFailsafeTimer = null
    }
    if (active) {
      this.visibilityPinned = true
      void this.sendCommand('keepVisible', { active: true }, 4000)
      this.pinFailsafeTimer = setTimeout(() => {
        this.setVisibilityPin(false)
      }, 45_000)
    } else if (this.visibilityPinned) {
      this.visibilityPinned = false
      void this.sendCommand('keepVisible', { active: false }, 4000)
    }
  }

  /**
   * Read live authenticated account status (real storefront, real nickname & avatar from social-profile)
   * directly from the WebView2 `music.apple.com` MusicKit session.
   */
  async getAccountStatus(): Promise<CompanionAccountInfo | null> {
    const res = await this.evaluateInMusicPage<{
      authorized: boolean
      storefront: string
      storefrontName?: string
      userId: string
      nickname: string
      avatarUrl?: string
      musicUserToken?: string
    }>(
      `(async () => {
        ${HELPER_SCRIPT_HEADER}
        if (!mk || !callApi) return { authorized: false, storefront: 'cn', userId: '', nickname: '' };
        let sf = '';
        let sfName = '';
        let sfAuthorized = false;
        try {
          const sfRes = await callApi('v1/me/storefront');
          const st = Number(sfRes && sfRes.status || 0);
          const item = sfRes && sfRes.data && sfRes.data.data && sfRes.data.data[0];
          if (item && typeof item.id === 'string' && /^[a-z]{2}$/i.test(item.id) && st < 400) {
            sf = item.id.toLowerCase();
            sfName = String(item.attributes && item.attributes.name || '');
            window.__vinylStorefront = sf;
            sfAuthorized = true;
          }
        } catch (_) {}
        if (!sfAuthorized && !mk.isAuthorized) {
          return { authorized: false, storefront: sf || 'cn', userId: '', nickname: '' };
        }
        let nickname = '';
        let avatarUrl = '';
        let userId = '';
        try {
          const sp = await callApi('v1/me/social-profile');
          const p = sp && sp.data && sp.data.data && sp.data.data[0];
          if (p) {
            userId = String(p.id || '');
            nickname = String(p.attributes && p.attributes.name || '');
            const aw = p.attributes && p.attributes.artwork && p.attributes.artwork.url;
            if (typeof aw === 'string' && aw.startsWith('https://')) {
              avatarUrl = aw.replace('{w}', '240').replace('{h}', '240').replace('{f}', 'jpg');
            }
          }
        } catch (_) {}
        const token = typeof mk.musicUserToken === 'string' ? mk.musicUserToken : '';
        return {
          authorized: Boolean(sfAuthorized || mk.isAuthorized),
          storefront: sf || String(mk.storefrontId || mk.storefrontCountryCode || 'cn').toLowerCase(),
          storefrontName: sfName,
          userId: userId || ('apple-' + (sf || 'cn')),
          nickname: nickname || (sfName ? ('Apple Music (' + sfName + ')') : 'Apple Music 会员'),
          avatarUrl: avatarUrl || undefined,
          musicUserToken: token || undefined
        };
      })()`,
      15_000
    )

    if (!res.ok || !res.data || !res.data.authorized) {
      return null
    }
    return {
      authorized: true,
      storefront: res.data.storefront || 'cn',
      storefrontName: res.data.storefrontName,
      musicUserToken: res.data.musicUserToken,
      profile: {
        userId: res.data.userId || `apple-${res.data.storefront || 'cn'}`,
        nickname: res.data.nickname || 'Apple Music 会员',
        avatarUrl: res.data.avatarUrl
      }
    }
  }

  /**
   * Show the real Edge WebView2 `music.apple.com` window so the user can sign in with their Apple ID
   * (supports 2FA, Passkeys, Family plans, all regions). Automatically hides once authorized.
   */
  async openLoginWindow(): Promise<CompanionAccountInfo> {
    if (this.activeLoginPromise) {
      // Bring already-open login window right back to the foreground
      void this.sendCommand('show', {}, 6000).catch(() => {})
      return this.activeLoginPromise
    }

    const run = (async (): Promise<CompanionAccountInfo> => {
      const wasRunning = Boolean(this.proc && !this.proc.killed && this.proc.exitCode === null)
      await this.ensureStarted(!wasRunning)
      // Always raise & focus the WebView2 login window immediately
      await this.sendCommand('show', {}, 8000)
      if (this.docReady && this.docUrl === 'about:blank') {
        void this.sendCommand('navigate', { url: 'https://music.apple.com/' }, 18_000)
      }

      return new Promise<CompanionAccountInfo>((resolve, reject) => {
        let settled = false
        let polling = false

        const finish = (cb: () => void) => {
          if (settled) return
          settled = true
          clearInterval(timer)
          this.loginClosedListeners.delete(onUserClosed)
          cb()
        }

        const completeLogin = async (acct: CompanionAccountInfo) => {
          // Navigate once to the account's exact storefront if different (matches Folia's storefront rule)
          if (acct.storefront && /^[a-z]{2}$/.test(acct.storefront)) {
            const expectedPrefix = `https://music.apple.com/${acct.storefront}`
            if (!this.docUrl.toLowerCase().startsWith(expectedPrefix)) {
              await this.sendCommand('navigate', { url: `${expectedPrefix}/` }, 14_000).catch(() => {})
            }
          }
          await this.sendCommand('hide', {}, 6000).catch(() => {})
          finish(() => resolve(acct))
        }

        const onUserClosed = async () => {
          if (settled) return
          try {
            const acct = await this.getAccountStatus()
            if (acct?.authorized) {
              await completeLogin(acct)
              return
            }
          } catch {
            // ignore
          }
          finish(() => reject(new Error('登录窗口已关闭，未检测到有效的 Apple Music 登录状态')))
        }
        this.loginClosedListeners.add(onUserClosed)

        const timer = setInterval(async () => {
          if (settled || polling) return
          polling = true
          try {
            if (this.docReady && this.docUrl.startsWith('https://music.apple.com')) {
              const acct = await this.getAccountStatus()
              if (acct?.authorized) {
                await completeLogin(acct)
              }
            }
          } catch {
            // keep polling while user navigates Apple ID / 2FA pages
          } finally {
            polling = false
          }
        }, 1400)
      })
    })()

    this.activeLoginPromise = run
    try {
      return await run
    } finally {
      if (this.activeLoginPromise === run) {
        this.activeLoginPromise = null
      }
    }
  }

  /**
   * Execute an authenticated Apple Music API request directly through `music.apple.com`'s live MusicKit
   * instance (`mk.api.v3.music`) so credentials stay inside WebView2 and never expire or hit CORS.
   */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  async apiCall(path: string, query: Record<string, string | number> = {}): Promise<any> {
    const res = await this.apiRequest(path, query)
    if (!res.ok) return null
    return res.data
  }

  /**
   * Full-featured authenticated MusicKit API request supporting GET / POST / PUT / DELETE + JSON body,
   * returning HTTP status & parsed payload (matching Folia's companionFavorites / companionPlaylist).
   * When `noCache` is true on GET requests, fetches directly from `amp-api.music.apple.com` with
   * `cache: 'no-store'` inside the live `music.apple.com` WebView2 origin so MusicKit's internal
   * cache and WebView2's HTTP cache NEVER return stale library snapshots!
   */
  async apiRequest(
    path: string,
    query: Record<string, string | number> = {},
    fetchOptions?: { method?: string; body?: string },
    extra?: { noCache?: boolean; fallbackDevToken?: string }
  ): Promise<{ ok: boolean; status: number; data: unknown }> {
    const cleanPath = path.replace(/^\/+/, '')
    const useNoCache = Boolean(extra?.noCache) && (!fetchOptions?.method || fetchOptions.method === 'GET')
    const fallbackDev = extra?.fallbackDevToken || ''
    const res = await this.evaluateInMusicPage<{ ok: boolean; status: number; data: unknown }>(
      `(async () => {
        ${HELPER_SCRIPT_HEADER}
        const cleanPath = ${JSON.stringify(cleanPath)};
        const query = ${JSON.stringify(query)};
        const useNoCache = ${useNoCache ? 'true' : 'false'};
        const fallbackDev = ${JSON.stringify(fallbackDev)};

        if (useNoCache && mk) {
          const devToken =
            (typeof mk.developerToken === 'string' && mk.developerToken) ||
            (mk.configuration && typeof mk.configuration.developerToken === 'string' && mk.configuration.developerToken) ||
            (mk._bag && typeof mk._bag.developerToken === 'string' && mk._bag.developerToken) ||
            fallbackDev ||
            '';
          const userToken = typeof mk.musicUserToken === 'string' ? mk.musicUserToken : '';
          if (devToken && userToken) {
            try {
              const qs = Object.entries(query)
                .map(([k, v]) => encodeURIComponent(k).replace(/%5B/gi, '[').replace(/%5D/gi, ']') + '=' + encodeURIComponent(String(v)))
                .join('&');
              const baseUrl = cleanPath.startsWith('http')
                ? cleanPath
                : 'https://amp-api.music.apple.com/' + cleanPath;
              const url = qs ? baseUrl + '?' + qs : baseUrl;
              const resp = await fetch(url, {
                method: 'GET',
                cache: 'no-store',
                headers: {
                  Authorization: 'Bearer ' + devToken,
                  'Music-User-Token': userToken,
                  Accept: 'application/json'
                }
              });
              const st = Number(resp.status || 0);
              const data = st === 204 ? null : await resp.json().catch(() => null);
              const hasErrors = Boolean(data && Array.isArray(data.errors) && data.errors.length > 0);
              return { ok: st >= 200 && st < 300 && !hasErrors, status: st, data };
            } catch (_) {
              // fall through to MusicKit callApi
            }
          }
        }

        if (!callApi) return { ok: false, status: 0, data: null };
        try {
          const opts = ${fetchOptions ? JSON.stringify({ fetchOptions }) : 'undefined'};
          const r = opts
            ? await callApi(cleanPath, query, opts)
            : await callApi(cleanPath, query);
          const st = Number((r && (r.status || (r.response && r.response.status))) || 200);
          const hasErrors = Boolean(
            (r && r.data && Array.isArray(r.data.errors) && r.data.errors.length > 0) ||
            (r && Array.isArray(r.errors) && r.errors.length > 0)
          );
          return { ok: st >= 200 && st < 300 && !hasErrors, status: st, data: r ? r.data : null };
        } catch (e) {
          const st = Number((e && (e.status || (e.response && e.response.status) || (e.data && e.data.status))) || 0);
          return { ok: false, status: Number.isFinite(st) ? st : 0, data: null };
        }
      })()`,
      20_000
    )
    if (!res.ok || !res.data) {
      return { ok: false, status: 0, data: null }
    }
    return res.data
  }

  /**
   * Add a catalog song directly to the user's Apple Music Cloud Library ("资料库") inside the live
   * `music.apple.com` origin using unencoded `ids[songs]=` POST + MusicKit `addToLibrary` fallback.
   */
  async addToLibrary(
    songId: string,
    fallbackDevToken?: string
  ): Promise<{ ok: boolean; status: number; librarySongId?: string }> {
    const cleanId = String(songId || '').trim()
    if (!cleanId) return { ok: false, status: 400 }

    const res = await this.evaluateInMusicPage<{
      ok: boolean
      status: number
      librarySongId?: string
    }>(
      `(async () => {
        ${HELPER_SCRIPT_HEADER}
        if (!mk) return { ok: false, status: 0 };
        const songId = ${JSON.stringify(cleanId)};
        const fallbackDev = ${JSON.stringify(fallbackDevToken || '')};

        const devToken =
          (typeof mk.developerToken === 'string' && mk.developerToken) ||
          (mk.configuration && typeof mk.configuration.developerToken === 'string' && mk.configuration.developerToken) ||
          (mk._bag && typeof mk._bag.developerToken === 'string' && mk._bag.developerToken) ||
          fallbackDev ||
          '';
        const userToken = typeof mk.musicUserToken === 'string' ? mk.musicUserToken : '';

        // 1. Direct authenticated POST from music.apple.com origin with literal ids[songs]= brackets and NO empty JSON body
        if (devToken && userToken) {
          for (const extraQuery of ['&representation=resources', '']) {
            try {
              const url = 'https://amp-api.music.apple.com/v1/me/library?ids[songs]=' + encodeURIComponent(songId) + extraQuery;
              const resp = await fetch(url, {
                method: 'POST',
                headers: {
                  Authorization: 'Bearer ' + devToken,
                  'Music-User-Token': userToken,
                  Accept: 'application/json'
                }
              });
              const st = Number(resp.status || 0);
              let libId = '';
              try {
                const json = st === 204 ? null : await resp.json();
                const first = json && Array.isArray(json.data) ? json.data[0] : null;
                if (first && typeof first.id === 'string' && first.id.startsWith('i.')) {
                  libId = first.id;
                }
              } catch (_) {}
              if (st >= 200 && st < 300) {
                return { ok: true, status: st, librarySongId: libId || undefined };
              }
            } catch (_) {}
          }
        }

        // 2. Native MusicKit v3 addToLibrary method
        if (typeof mk.addToLibrary === 'function') {
          try {
            await mk.addToLibrary(songId, 'songs');
            return { ok: true, status: 202 };
          } catch (_) {
            try {
              await mk.addToLibrary([songId], 'songs');
              return { ok: true, status: 202 };
            } catch (_) {}
          }
        }

        // 3. Fallback via mk.api.v3.music POST (without empty body)
        if (callApi) {
          try {
            const r = await callApi(
              'v1/me/library',
              { 'ids[songs]': songId },
              { fetchOptions: { method: 'POST' } }
            );
            const st = Number((r && (r.status || (r.response && r.response.status))) || 202);
            const first = r && r.data && Array.isArray(r.data.data) ? r.data.data[0] : null;
            const libId = first && typeof first.id === 'string' && first.id.startsWith('i.') ? first.id : '';
            if (st >= 200 && st < 300) {
              return { ok: true, status: st, librarySongId: libId || undefined };
            }
            return { ok: false, status: st };
          } catch (e) {
            const st = Number((e && (e.status || (e.response && e.response.status))) || 0);
            return { ok: false, status: Number.isFinite(st) ? st : 0 };
          }
        }
        return { ok: false, status: 0 };
      })()`,
      18_000
    )

    if (!res.ok || !res.data) {
      return { ok: false, status: 0 }
    }
    return res.data
  }

  private stopPoller(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer)
      this.pollTimer = null
    }
    this.pollBusy = false
  }

  private async queryPlaybackStatus(): Promise<CompanionPlayStatus | null> {
    const res = await this.evaluateInMusicPage<CompanionPlayStatus>(
      `(() => {
        const mk = window.MusicKit && typeof window.MusicKit.getInstance === 'function' ? window.MusicKit.getInstance() : null;
        if (!mk) return null;
        const item = mk.nowPlayingItem;
        const durAttr = Number(item && item.attributes && item.attributes.durationInMillis || 0) / 1000;
        const durLive = Number(mk.currentPlaybackDuration || 0);
        const cur = Number(mk.currentPlaybackTime || 0);
        const rem = Number(mk.currentPlaybackTimeRemaining || 0);
        let mediaDur = 0;
        try {
          const mediaEl = document.querySelector('audio, video');
          if (mediaEl && Number.isFinite(mediaEl.duration) && mediaEl.duration > 0) {
            mediaDur = mediaEl.duration;
          }
        } catch (_) {}
        const bestDur = durLive > 0 ? durLive : (durAttr > 0 ? durAttr : (rem > 0 ? cur + rem : mediaDur));
        const err = window.__vinylLastErr || '';
        return {
          isPlaying: mk.isPlaying === true,
          currentTime: Number.isFinite(cur) && cur >= 0 ? cur : 0,
          duration: Number.isFinite(bestDur) && bestDur > 0 ? bestDur : 0,
          state: Number.isInteger(mk.playbackState) ? mk.playbackState : 0,
          previewOnly: mk.previewOnly === true,
          itemId: typeof (item && item.id) === 'string' ? item.id : '',
          errorCode: err || undefined
        };
      })()`,
      5000
    )
    return res.ok && res.data ? res.data : null
  }

  private startPoller(token: number): void {
    this.stopPoller()
    this.pollTimer = setInterval(async () => {
      if (this.pollBusy || this.activePlayToken !== token) return
      this.pollBusy = true
      try {
        const st = await this.queryPlaybackStatus()
        if (!st || this.activePlayToken !== token) return

        // Release Windows visibility pin once we observe two consecutive advancing playing ticks
        if (this.visibilityPinned) {
          if (st.isPlaying && st.currentTime > 0) {
            if (this.lastSoundingPos !== null && st.currentTime > this.lastSoundingPos) {
              this.setVisibilityPin(false)
            }
            this.lastSoundingPos = st.currentTime
          } else {
            this.lastSoundingPos = null
          }
        }

        const dur = st.duration > 0 ? st.duration : this.trackedDurationSec
        if (dur > 0) this.trackedDurationSec = dur

        // MusicKit v3 states: 5=ended, 10=completed; or stopped near end
        const ended =
          st.state === 5 ||
          st.state === 10 ||
          (!st.isPlaying &&
            st.state === 4 &&
            dur > 5 &&
            st.currentTime >= Math.max(0, dur - 1.5))

        if (ended && this.endedEmittedForToken !== token) {
          this.endedEmittedForToken = token
          this.stopPoller()
          this.setVisibilityPin(false)
          this.stateSink?.({
            currentTime: dur,
            duration: dur,
            isPlaying: false,
            ended: true
          })
          return
        }

        this.stateSink?.({
          currentTime: st.currentTime,
          duration: dur,
          isPlaying: st.isPlaying,
          error: !st.isPlaying && st.errorCode ? st.errorCode : undefined
        })
      } finally {
        this.pollBusy = false
      }
    }, 500)
  }

  /**
   * Play a full-length Apple Music song inside WebView2 `music.apple.com`:
   * Pins visibility -> aligns storefront & unlocks MIXED_CONTENT -> sets queue -> starts DRM audio ->
   * waits for real playback advancement -> releases visibility pin & streams live status to Vinyl UI.
   */
  async playTrack(params: {
    catalogId?: string
    libraryId?: string
    volume: number
  }): Promise<AppleMusicKitPlayResult> {
    const token = ++this.activePlayToken
    this.seekSeq += 1
    this.stopPoller()
    this.lastSoundingPos = null
    this.trackedDurationSec = 0

    try {
      const ready = await this.waitForMusicPage(18_000)
      if (!ready) {
        return { ok: false, error: 'Apple Music 官方页面尚未就绪，请检查网络连接' }
      }

      // Pin WebView2 controller visible so Chromium NEVER defers media buffering on first hidden play
      this.setVisibilityPin(true)

      const startRes = await this.evaluateInMusicPage<{
        ok: boolean
        error?: string
        previewOnly?: boolean
        subscribed?: boolean | null
        storefront?: string
        duration?: number
      }>(
        `(async () => {
          ${HELPER_SCRIPT_HEADER}
          if (!mk || typeof mk.setQueue !== 'function' || typeof mk.play !== 'function') {
            return { ok: false, error: 'Apple Music 网页播放器尚未初始化' };
          }
          if (!mk.isAuthorized) {
            return { ok: false, error: 'Apple Music 登录状态已失效，请重新登录' };
          }
          const aligned = await alignStorefrontInPage();
          window.__vinylLastErr = '';

          if (window.__vinylErrBound !== mk && typeof mk.addEventListener === 'function') {
            window.__vinylErrBound = mk;
            const evName = (window.MusicKit && window.MusicKit.Events && window.MusicKit.Events.mediaPlaybackError) || 'mediaPlaybackError';
            mk.addEventListener(evName, (ev) => {
              const code = (ev && (ev.errorCode || (ev.error && ev.error.errorCode) || ev.name || ev.message)) || 'mediaPlaybackError';
              window.__vinylLastErr = String(code);
            });
          }

          try { if (typeof mk.setShuffleMode === 'function') mk.setShuffleMode(0); } catch (_) {}
          try { if (typeof mk.setRepeatMode === 'function') mk.setRepeatMode(0); } catch (_) {}
          try { mk.volume = Math.max(0, Math.min(1, Number(${Number(params.volume)}))); } catch (_) {}

          const catalogId = ${JSON.stringify(params.catalogId || '')};
          const libraryId = ${JSON.stringify(params.libraryId || '')};
          const candidates = [];
          if (catalogId && !catalogId.startsWith('i.')) candidates.push({ song: catalogId, startPlaying: false });
          if (libraryId && libraryId !== catalogId) {
            candidates.push(libraryId.startsWith('i.') ? { librarySong: libraryId, startPlaying: false } : { song: libraryId, startPlaying: false });
          }
          if (candidates.length === 0) return { ok: false, error: '缺少有效的 Apple Music 曲目 ID' };

          let queued = false;
          let lastErr = '';
          for (const spec of candidates) {
            try {
              await mk.setQueue(spec);
              queued = true;
              break;
            } catch (e) {
              lastErr = e && e.message ? String(e.message) : String(e || '');
            }
          }
          if (!queued) return { ok: false, error: lastErr || 'Apple Music 曲目队列加载失败' };

          // Kick off playback asynchronously so DRM license acquisition doesn't block RPC return
          window.__vinylPlayRejected = '';
          Promise.resolve(mk.play()).catch((e) => {
            window.__vinylPlayRejected = e && e.message ? String(e.message) : String(e || 'play-rejected');
          });

          const item = mk.nowPlayingItem;
          const durAttr = Number(item && item.attributes && item.attributes.durationInMillis || 0) / 1000;
          return {
            ok: true,
            previewOnly: mk.previewOnly === true,
            subscribed: aligned.subscribed,
            storefront: aligned.storefront,
            duration: durAttr > 0 ? durAttr : Number(mk.currentPlaybackDuration || 0)
          };
        })()`,
        18_000
      )

      if (this.activePlayToken !== token) {
        return { ok: false, error: '已切换至其他曲目' }
      }
      if (!startRes.ok || !startRes.data?.ok) {
        this.setVisibilityPin(false)
        return { ok: false, error: startRes.data?.error || startRes.error || 'Apple Music 起播失败' }
      }

      if (startRes.data.duration && startRes.data.duration > 0) {
        this.trackedDurationSec = startRes.data.duration
      }

      // Wait up to 14s for real DRM playback to start advancing audio frames
      const deadline = Date.now() + 14_000
      let prevTime = -1
      let sawError = ''
      let sawPreviewOnly = false

      while (Date.now() < deadline) {
        if (this.activePlayToken !== token) {
          return { ok: false, error: '已切换至其他曲目' }
        }
        const st = await this.queryPlaybackStatus()
        if (st) {
          if (st.errorCode) sawError = st.errorCode
          const liveDur = st.duration > 0 ? st.duration : this.trackedDurationSec
          const isAdvancing = st.isPlaying && st.currentTime > 0 && (prevTime >= 0 ? st.currentTime > prevTime : st.currentTime >= 0.25)

          if (isAdvancing) {
            if (st.previewOnly || (liveDur >= 29 && liveDur <= 31.5 && this.trackedDurationSec > 45)) {
              sawPreviewOnly = true
              break
            }
            this.trackedDurationSec = liveDur
            this.lastSoundingPos = st.currentTime
            this.startPoller(token)
            return { ok: true, duration: liveDur }
          }
          if (st.isPlaying) {
            prevTime = st.currentTime
          }
          if (sawError && Date.now() > deadline - 10_000) {
            break
          }
        }
        await new Promise((r) => setTimeout(r, 320))
      }

      this.setVisibilityPin(false)
      await this.stop()
      if (sawPreviewOnly) {
        return {
          ok: false,
          error: '当前 Apple ID 仅返回 30 秒试听（请确认账号已开通有效 Apple Music 订阅）'
        }
      }
      return {
        ok: false,
        error: sawError
          ? `Apple Music 播放受阻 (${sawError})`
          : 'Apple Music 完整音频流未能起播，请检查网络或重新登录'
      }
    } catch (err) {
      this.setVisibilityPin(false)
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Apple Music WebView2 播放异常'
      }
    }
  }

  async resume(): Promise<void> {
    if (!this.proc) return
    this.setVisibilityPin(true)
    const token = this.activePlayToken
    await this.evaluateInMusicPage(
      `(() => {
        const mk = window.MusicKit && window.MusicKit.getInstance && window.MusicKit.getInstance();
        if (mk && typeof mk.play === 'function') Promise.resolve(mk.play()).catch(() => {});
        return true;
      })()`,
      6000
    ).catch(() => {})
    if (this.activePlayToken === token) {
      this.startPoller(token)
    }
  }

  async pause(): Promise<void> {
    this.stopPoller()
    this.setVisibilityPin(false)
    if (!this.proc) return
    await this.evaluateInMusicPage(
      `(() => {
        const mk = window.MusicKit && window.MusicKit.getInstance && window.MusicKit.getInstance();
        if (mk && typeof mk.pause === 'function') mk.pause();
        return true;
      })()`,
      5000
    ).catch(() => {})
  }

  async seek(timeSec: number): Promise<void> {
    if (!this.proc) return
    const sec = Math.max(0, Number(timeSec) || 0)
    const token = this.activePlayToken
    const mySeek = ++this.seekSeq

    // Pause background poller & re-pin WebView2 visibility during seek so Chromium never throttles
    // DRM HLS segment loading and no stale pre-seek poll tick overwrites the sought timestamp.
    this.stopPoller()
    this.setVisibilityPin(true)
    this.lastSoundingPos = null

    try {
      const res = await this.evaluateInMusicPage<{
        ok: boolean
        currentTime: number
        duration: number
        isPlaying: boolean
      }>(
        `(async () => {
          const mk = window.MusicKit && typeof window.MusicKit.getInstance === 'function'
            ? window.MusicKit.getInstance()
            : null;
          if (!mk) return { ok: false, currentTime: 0, duration: 0, isPlaying: false };
          const item = mk.nowPlayingItem;
          const durAttr = Number(item && item.attributes && item.attributes.durationInMillis || 0) / 1000;
          const durLive = Number(mk.currentPlaybackDuration || 0);
          let mediaDur = 0;
          try {
            const mEl = document.querySelector('audio, video');
            if (mEl && Number.isFinite(mEl.duration) && mEl.duration > 0) mediaDur = mEl.duration;
          } catch (_) {}
          const dur = durLive > 0 ? durLive : (durAttr > 0 ? durAttr : mediaDur);
          const target = dur > 1 ? Math.max(0, Math.min(dur - 0.4, Number(${sec}))) : Math.max(0, Number(${sec}));
          const wasPlaying = mk.isPlaying === true;

          if (typeof mk.seekToTime === 'function') {
            try {
              await Promise.race([
                Promise.resolve(mk.seekToTime(target)),
                new Promise((r) => setTimeout(r, 3200))
              ]);
            } catch (_) {}
          }

          let cur = Number(mk.currentPlaybackTime || 0);
          if (!Number.isFinite(cur) || Math.abs(cur - target) > 2.5) {
            const p = mk.player || mk._player;
            if (p && typeof p.seekToTime === 'function') {
              try {
                await Promise.race([
                  Promise.resolve(p.seekToTime(target)),
                  new Promise((r) => setTimeout(r, 2000))
                ]);
              } catch (_) {}
            }
          }

          cur = Number(mk.currentPlaybackTime || 0);
          if (!Number.isFinite(cur) || Math.abs(cur - target) > 2.5) {
            const els = Array.from(document.querySelectorAll('audio, video'));
            for (const el of els) {
              try {
                if (el && el.readyState >= 1 && Number.isFinite(el.duration) && el.duration > 1) {
                  el.currentTime = Math.min(Math.max(0, target), Math.max(0, el.duration - 0.3));
                }
              } catch (_) {}
            }
          }

          await new Promise((r) => setTimeout(r, 120));

          if (wasPlaying && !mk.isPlaying && typeof mk.play === 'function') {
            try {
              Promise.resolve(mk.play()).catch(() => {});
            } catch (_) {}
          }

          const finalCur = Number(mk.currentPlaybackTime || 0);
          const finalDur = Number(mk.currentPlaybackDuration || 0) || dur;
          return {
            ok: true,
            currentTime: Number.isFinite(finalCur) && finalCur >= 0 ? finalCur : target,
            duration: finalDur > 0 ? finalDur : dur,
            isPlaying: mk.isPlaying === true || wasPlaying
          };
        })()`,
        8000
      )

      if (this.activePlayToken !== token || this.seekSeq !== mySeek) return

      if (res.ok && res.data) {
        const dur = res.data.duration > 0 ? res.data.duration : this.trackedDurationSec
        if (dur > 0) this.trackedDurationSec = dur
        const reportedTime =
          Math.abs(res.data.currentTime - sec) <= 4 ? res.data.currentTime : sec
        this.lastSoundingPos = reportedTime
        this.stateSink?.({
          currentTime: reportedTime,
          duration: dur,
          isPlaying: res.data.isPlaying
        })
      }
    } catch {
      // ignore
    } finally {
      if (this.activePlayToken === token && this.seekSeq === mySeek) {
        this.startPoller(token)
      }
    }
  }

  async setVolume(volume: number): Promise<void> {
    if (!this.proc) return
    const vol = Math.max(0, Math.min(1, Number(volume) || 0))
    await this.evaluateInMusicPage(
      `(() => {
        const mk = window.MusicKit && window.MusicKit.getInstance && window.MusicKit.getInstance();
        if (mk) mk.volume = ${vol};
        return true;
      })()`,
      4000
    ).catch(() => {})
  }

  async stop(): Promise<void> {
    this.activePlayToken += 1
    this.seekSeq += 1
    this.stopPoller()
    this.setVisibilityPin(false)
    if (!this.proc) return
    await this.evaluateInMusicPage(
      `(async () => {
        const mk = window.MusicKit && window.MusicKit.getInstance && window.MusicKit.getInstance();
        if (mk && typeof mk.stop === 'function') await mk.stop();
        return true;
      })()`,
      5000
    ).catch(() => {})
  }

  async logout(): Promise<void> {
    this.activePlayToken += 1
    this.stopPoller()
    this.setVisibilityPin(false)
    if (!this.proc) {
      if (!this.isSupported()) return
      try {
        await this.ensureStarted()
      } catch {
        return
      }
    }
    await this.sendCommand('hide', {}, 4000).catch(() => {})
    await this.sendCommand('navigate', { url: 'about:blank' }, 8000).catch(() => {})
    await this.sendCommand('clear', {}, 10_000).catch(() => {})
    this.dispose()
  }

  dispose(): void {
    this.activePlayToken += 1
    this.stopPoller()
    if (this.pinFailsafeTimer) {
      clearTimeout(this.pinFailsafeTimer)
      this.pinFailsafeTimer = null
    }
    this.visibilityPinned = false
    this.failAllPending('disposed')
    if (this.proc) {
      const target = this.proc
      this.proc = null
      try {
        target.stdin?.write(`${JSON.stringify({ id: this.nextId(), operation: 'quit' })}\n`)
      } catch {
        // ignore
      }
      setTimeout(() => {
        try {
          if (target.exitCode === null) target.kill()
        } catch {
          // ignore
        }
      }, 600)
    }
  }
}
