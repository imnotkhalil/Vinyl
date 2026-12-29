import { createWriteStream, existsSync, renameSync, statSync, unlinkSync } from 'fs'
import { join } from 'path'
import { Readable } from 'stream'
import type { ReadableStream as NodeWebReadableStream } from 'stream/web'
import { app, shell } from 'electron'
import type {
  UpdateAssetInfo,
  UpdateCheckResult,
  UpdateDownloadProgress,
  UpdateRoutePreference
} from '../../shared/types'

export const UPDATE_GITHUB_OWNER = 'imnotkhalil'
export const UPDATE_GITHUB_REPO = 'Vinyl'
export const UPDATE_WORKER_BASE_URL = 'https://update.vinylplayer.top'
export const UPDATE_GITHUB_API_LATEST = `https://api.github.com/repos/${UPDATE_GITHUB_OWNER}/${UPDATE_GITHUB_REPO}/releases/latest`
export const UPDATE_GITHUB_RELEASES_PAGE = `https://github.com/${UPDATE_GITHUB_OWNER}/${UPDATE_GITHUB_REPO}/releases/latest`
export const UPDATE_WORKER_LATEST = `${UPDATE_WORKER_BASE_URL}/latest`

const CHECK_CACHE_TTL_MS = 2 * 60 * 1000
const DIRECT_API_TIMEOUT_MS = 4500
const PROXY_API_TIMEOUT_MS = 8500
const DIRECT_HEADER_TIMEOUT_MS = 5000
const PROXY_HEADER_TIMEOUT_MS = 12000
// If direct GitHub download crawls below 120 KB/s after 4.5s (typical mainland China throttling),
// seamlessly fail over to the no-cache Cloudflare Worker passthrough (still increments GitHub count).
const DIRECT_SLOW_CHECK_MS = 4500
const DIRECT_MIN_BYTES_PER_SEC = 120 * 1024

interface RawGithubAsset {
  name?: string
  size?: number
  browser_download_url?: string
}

interface RawGithubRelease {
  tag_name?: string
  name?: string
  body?: string
  html_url?: string
  published_at?: string
  draft?: boolean
  prerelease?: boolean
  assets?: RawGithubAsset[]
}

export function normalizeVersion(raw: string): string {
  return raw.trim().replace(/^v/i, '')
}

/**
 * Compares two semantic version strings (e.g. "v1.4.7" vs "1.4.6", "1.5.0" vs "1.5.0-beta.1").
 * Returns 1 if a > b, -1 if a < b, 0 if equal.
 */
export function compareSemver(a: string, b: string): number {
  const cleanA = normalizeVersion(a)
  const cleanB = normalizeVersion(b)
  const [coreA, preA = ''] = cleanA.split('-', 2)
  const [coreB, preB = ''] = cleanB.split('-', 2)
  const partsA = coreA.split('.').map((n) => Number.parseInt(n, 10) || 0)
  const partsB = coreB.split('.').map((n) => Number.parseInt(n, 10) || 0)
  const len = Math.max(partsA.length, partsB.length, 3)

  for (let i = 0; i < len; i += 1) {
    const va = partsA[i] ?? 0
    const vb = partsB[i] ?? 0
    if (va !== vb) return va > vb ? 1 : -1
  }

  if (!preA && preB) return 1
  if (preA && !preB) return -1
  if (preA !== preB) return preA > preB ? 1 : -1
  return 0
}

export function detectRuntimeKind(
  env: NodeJS.ProcessEnv = process.env
): 'portable' | 'installer' {
  return env.PORTABLE_EXECUTABLE_FILE || env.PORTABLE_EXECUTABLE_DIR ? 'portable' : 'installer'
}

export function buildWorkerDownloadUrl(tagName: string, assetName: string): string {
  return `${UPDATE_WORKER_BASE_URL}/download/${encodeURIComponent(tagName)}/${encodeURIComponent(assetName)}`
}

export function selectReleaseAsset(
  assets: RawGithubAsset[] | undefined,
  tagName: string,
  runtimeKind: 'portable' | 'installer',
  arch: string = process.arch,
  platform: NodeJS.Platform = process.platform
): UpdateAssetInfo | null {
  if (!Array.isArray(assets) || assets.length === 0) return null

  const archToken = arch === 'arm64' ? 'arm64' : 'x64'

  if (platform === 'darwin') {
    const dmgAssets = assets.filter((a) => {
      const name = (a.name ?? '').toLowerCase()
      return (
        name.endsWith('.dmg') &&
        !name.endsWith('.blockmap') &&
        Boolean(a.browser_download_url)
      )
    })
    if (dmgAssets.length === 0) return null

    const scoreMac = (asset: RawGithubAsset): number => {
      const name = (asset.name ?? '').toLowerCase()
      let pts = 0
      if (name.includes('universal')) pts += 100
      else if (name.includes(archToken)) pts += 80
      else pts += 30
      if (name.includes('vinyl')) pts += 10
      return pts
    }

    const bestMac = [...dmgAssets].sort((a, b) => scoreMac(b) - scoreMac(a))[0]
    if (!bestMac?.name || !bestMac.browser_download_url) return null
    return {
      name: bestMac.name,
      size: Number(bestMac.size ?? 0),
      directUrl: bestMac.browser_download_url,
      proxyUrl: buildWorkerDownloadUrl(tagName, bestMac.name),
      runtimeKind
    }
  }

  const exeAssets = assets.filter((a) => {
    const name = (a.name ?? '').toLowerCase()
    return (
      name.endsWith('.exe') &&
      !name.endsWith('.blockmap') &&
      Boolean(a.browser_download_url)
    )
  })
  if (exeAssets.length === 0) return null

  const score = (asset: RawGithubAsset): number => {
    const name = (asset.name ?? '').toLowerCase()
    let pts = 0
    const isPortable = name.includes('portable')
    const isSetup = name.includes('setup') || name.includes('installer')

    if (runtimeKind === 'portable') {
      if (isPortable) pts += 100
      else if (isSetup) pts += 40
    } else {
      if (isSetup && !isPortable) pts += 100
      else if (!isPortable) pts += 70
      else pts += 20
    }

    if (name.includes(archToken)) pts += 25
    if (name.includes('vinyl')) pts += 10
    return pts
  }

  const best = [...exeAssets].sort((a, b) => score(b) - score(a))[0]
  if (!best?.name || !best.browser_download_url) return null

  return {
    name: best.name,
    size: Number(best.size ?? 0),
    directUrl: best.browser_download_url,
    proxyUrl: buildWorkerDownloadUrl(tagName, best.name),
    runtimeKind
  }
}

async function fetchJsonWithTimeout<T>(url: string, timeoutMs: number): Promise<{ status: number; data: T | null }> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const resp = await fetch(url, {
      method: 'GET',
      headers: {
        'User-Agent': 'Vinyl-Player-Updater',
        Accept: 'application/vnd.github+json'
      },
      signal: controller.signal
    })
    if (resp.status === 404) {
      return { status: 404, data: null }
    }
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status}`)
    }
    const data = (await resp.json()) as T
    return { status: resp.status, data }
  } finally {
    clearTimeout(timer)
  }
}

export class AppUpdater {
  private lastCheck: UpdateCheckResult | null = null
  private lastDownloadProgress: UpdateDownloadProgress | null = null
  private downloadedFilePath: string | null = null
  private activeAbort: AbortController | null = null
  private downloading = false
  private progressSink: ((ev: UpdateDownloadProgress) => void) | null = null

  setProgressSink(sink: (ev: UpdateDownloadProgress) => void): void {
    this.progressSink = sink
  }

  getCachedState(): {
    check: UpdateCheckResult | null
    progress: UpdateDownloadProgress | null
    downloadedFilePath: string | null
  } {
    const validPath =
      this.downloadedFilePath && existsSync(this.downloadedFilePath)
        ? this.downloadedFilePath
        : null
    return {
      check: this.lastCheck,
      progress: this.lastDownloadProgress,
      downloadedFilePath: validPath
    }
  }

  private emitProgress(ev: UpdateDownloadProgress): void {
    this.lastDownloadProgress = ev
    this.progressSink?.(ev)
  }

  async checkForUpdates(force = false): Promise<UpdateCheckResult> {
    const currentVersion = app.getVersion()
    if (
      !force &&
      this.lastCheck &&
      this.lastCheck.status !== 'error' &&
      Date.now() - this.lastCheck.checkedAt < CHECK_CACHE_TTL_MS
    ) {
      return this.lastCheck
    }

    let raw: RawGithubRelease | null = null
    let checkedVia: 'direct' | 'proxy' = 'direct'
    let notFound = false

    // 1. Direct-first against GitHub Releases API
    try {
      const res = await fetchJsonWithTimeout<RawGithubRelease>(
        UPDATE_GITHUB_API_LATEST,
        DIRECT_API_TIMEOUT_MS
      )
      if (res.status === 404) {
        notFound = true
      } else {
        raw = res.data
      }
      checkedVia = 'direct'
    } catch {
      // 2. Seamless fallback to Cloudflare Worker proxy (works without VPN in China)
      try {
        const res = await fetchJsonWithTimeout<RawGithubRelease>(
          UPDATE_WORKER_LATEST,
          PROXY_API_TIMEOUT_MS
        )
        if (res.status === 404) {
          notFound = true
        } else {
          raw = res.data
        }
        checkedVia = 'proxy'
      } catch (proxyErr) {
        const errResult: UpdateCheckResult = {
          status: 'error',
          currentVersion,
          latestVersion: currentVersion,
          tagName: `v${currentVersion}`,
          releaseUrl: UPDATE_GITHUB_RELEASES_PAGE,
          checkedAt: Date.now(),
          error:
            proxyErr instanceof Error
              ? `检查更新失败：${proxyErr.message}`
              : '检查更新失败，请稍后重试'
        }
        this.lastCheck = errResult
        return errResult
      }
    }

    if (notFound || !raw?.tag_name) {
      const upToDate: UpdateCheckResult = {
        status: 'up-to-date',
        currentVersion,
        latestVersion: currentVersion,
        tagName: `v${currentVersion}`,
        releaseUrl: UPDATE_GITHUB_RELEASES_PAGE,
        asset: null,
        checkedVia,
        checkedAt: Date.now()
      }
      this.lastCheck = upToDate
      return upToDate
    }

    const latestVersion = normalizeVersion(raw.tag_name)
    const runtimeKind = detectRuntimeKind()
    const asset = selectReleaseAsset(raw.assets, raw.tag_name, runtimeKind)
    const hasNewer = compareSemver(latestVersion, currentVersion) > 0

    const result: UpdateCheckResult = {
      status: hasNewer ? 'available' : 'up-to-date',
      currentVersion,
      latestVersion,
      tagName: raw.tag_name,
      releaseName: raw.name || raw.tag_name,
      releaseNotes: (raw.body ?? '').trim(),
      publishedAt: raw.published_at,
      releaseUrl: raw.html_url || UPDATE_GITHUB_RELEASES_PAGE,
      asset,
      checkedVia,
      checkedAt: Date.now()
    }

    this.lastCheck = result
    return result
  }

  async downloadUpdate(routePreference: UpdateRoutePreference = 'auto'): Promise<{
    ok: boolean
    filePath?: string
    route?: 'direct' | 'proxy'
    cancelled?: boolean
    error?: string
  }> {
    if (this.downloading) {
      return { ok: false, error: '当前正在下载更新，请稍候' }
    }

    const check = this.lastCheck ?? (await this.checkForUpdates(true))
    if (check.status !== 'available' || !check.asset) {
      return { ok: false, error: '未检测到可下载的安装包资产' }
    }

    const asset = check.asset
    const targetDir = (() => {
      try {
        return app.getPath('downloads')
      } catch {
        return app.getPath('temp')
      }
    })()
    const finalPath = join(targetDir, asset.name)
    const partPath = `${finalPath}.vinyl-download.part`

    // Clean any stale partial download
    try {
      if (existsSync(partPath)) unlinkSync(partPath)
    } catch {
      // ignore
    }

    this.downloading = true
    this.downloadedFilePath = null

    const routes: Array<'direct' | 'proxy'> =
      routePreference === 'direct'
        ? ['direct']
        : routePreference === 'proxy'
          ? ['proxy']
          : ['direct', 'proxy']

    let lastError = '下载失败'

    try {
      for (let i = 0; i < routes.length; i += 1) {
        const route = routes[i]
        const canFallback = i < routes.length - 1
        const url = route === 'direct' ? asset.directUrl : asset.proxyUrl

        this.emitProgress({
          phase: i === 0 ? 'connecting' : 'fallback',
          route,
          percent: 0,
          transferredBytes: 0,
          totalBytes: asset.size,
          bytesPerSecond: 0,
          message:
            route === 'direct'
              ? '正在连接 GitHub 官方源…'
              : '直连较慢或受限，已自动切换加速通道…'
        })

        const attempt = await this.streamDownloadAttempt({
          url,
          route,
          partPath,
          expectedSize: asset.size,
          headerTimeoutMs: route === 'direct' ? DIRECT_HEADER_TIMEOUT_MS : PROXY_HEADER_TIMEOUT_MS,
          abortOnSlow: route === 'direct' && canFallback
        })

        if (attempt.ok) {
          try {
            if (existsSync(finalPath)) unlinkSync(finalPath)
          } catch {
            // ignore
          }
          renameSync(partPath, finalPath)
          this.downloadedFilePath = finalPath
          const finalSize = (() => {
            try {
              return statSync(finalPath).size
            } catch {
              return asset.size
            }
          })()
          this.emitProgress({
            phase: 'completed',
            route,
            percent: 100,
            transferredBytes: finalSize,
            totalBytes: finalSize || asset.size,
            bytesPerSecond: 0,
            filePath: finalPath,
            message: '下载完成，可以立即安装更新'
          })
          return { ok: true, filePath: finalPath, route }
        }

        // Remove partial file before fallback or exit
        try {
          if (existsSync(partPath)) unlinkSync(partPath)
        } catch {
          // ignore
        }

        if (attempt.cancelled) {
          this.emitProgress({
            phase: 'cancelled',
            route,
            percent: 0,
            transferredBytes: 0,
            totalBytes: asset.size,
            bytesPerSecond: 0,
            message: '已取消下载'
          })
          return { ok: false, cancelled: true }
        }

        lastError = attempt.error || '下载失败'
      }

      this.emitProgress({
        phase: 'error',
        route: routes[routes.length - 1],
        percent: 0,
        transferredBytes: 0,
        totalBytes: asset.size,
        bytesPerSecond: 0,
        error: lastError
      })
      return { ok: false, error: lastError }
    } finally {
      this.downloading = false
      this.activeAbort = null
    }
  }

  private async streamDownloadAttempt(opts: {
    url: string
    route: 'direct' | 'proxy'
    partPath: string
    expectedSize: number
    headerTimeoutMs: number
    abortOnSlow: boolean
  }): Promise<{ ok: boolean; cancelled?: boolean; error?: string }> {
    const controller = new AbortController()
    this.activeAbort = controller

    let userCancelled = false
    let timedOutOrSlow = false
    const onExternalAbort = () => {
      if (!timedOutOrSlow) userCancelled = true
    }
    controller.signal.addEventListener('abort', onExternalAbort, { once: true })

    const headerTimer = setTimeout(() => {
      timedOutOrSlow = true
      controller.abort()
    }, opts.headerTimeoutMs)

    let slowTimer: ReturnType<typeof setTimeout> | null = null

    try {
      const resp = await fetch(opts.url, {
        method: 'GET',
        headers: { 'User-Agent': 'Vinyl-Player-Updater' },
        redirect: 'follow',
        signal: controller.signal
      })
      clearTimeout(headerTimer)

      if (!resp.ok || !resp.body) {
        return { ok: false, error: `下载通道响应异常 (HTTP ${resp.status})` }
      }

      const contentLen = Number.parseInt(resp.headers.get('content-length') ?? '0', 10) || 0
      const totalBytes = contentLen || opts.expectedSize || 0
      let transferred = 0
      const startAt = Date.now()
      let lastEmitAt = 0

      if (opts.abortOnSlow) {
        slowTimer = setTimeout(() => {
          const elapsedSec = Math.max(0.5, (Date.now() - startAt) / 1000)
          const speed = transferred / elapsedSec
          const ratio = totalBytes > 0 ? transferred / totalBytes : 0
          if (speed < DIRECT_MIN_BYTES_PER_SEC && ratio < 0.3) {
            timedOutOrSlow = true
            controller.abort()
          }
        }, DIRECT_SLOW_CHECK_MS)
      }

      const nodeStream = Readable.fromWeb(resp.body as unknown as NodeWebReadableStream)
      const fileStream = createWriteStream(opts.partPath)

      await new Promise<void>((resolve, reject) => {
        const fail = (err: unknown) => {
          nodeStream.destroy()
          fileStream.destroy()
          reject(err)
        }

        const onAbort = () => fail(new Error(timedOutOrSlow ? '直连超时或速度过慢' : '用户已取消'))
        controller.signal.addEventListener('abort', onAbort, { once: true })

        nodeStream.on('data', (chunk: Buffer) => {
          transferred += chunk.length
          const now = Date.now()
          if (now - lastEmitAt >= 120) {
            lastEmitAt = now
            const elapsedSec = Math.max(0.2, (now - startAt) / 1000)
            const speed = Math.round(transferred / elapsedSec)
            const percent =
              totalBytes > 0 ? Math.min(99, Math.round((transferred / totalBytes) * 100)) : 0
            this.emitProgress({
              phase: 'downloading',
              route: opts.route,
              percent,
              transferredBytes: transferred,
              totalBytes,
              bytesPerSecond: speed
            })
          }
        })

        nodeStream.on('error', fail)
        fileStream.on('error', fail)
        fileStream.on('finish', () => {
          controller.signal.removeEventListener('abort', onAbort)
          resolve()
        })

        nodeStream.pipe(fileStream)
      })

      if (totalBytes > 0 && transferred < totalBytes * 0.98) {
        return { ok: false, error: '安装包下载不完整，请重试' }
      }

      return { ok: true }
    } catch (err) {
      clearTimeout(headerTimer)
      if (userCancelled) {
        return { ok: false, cancelled: true }
      }
      const msg =
        timedOutOrSlow
          ? '直连超时或速度过慢'
          : err instanceof Error
            ? err.message
            : '网络异常'
      return { ok: false, error: msg }
    } finally {
      clearTimeout(headerTimer)
      if (slowTimer) clearTimeout(slowTimer)
      controller.signal.removeEventListener('abort', onExternalAbort)
    }
  }

  cancelDownload(): boolean {
    if (!this.downloading || !this.activeAbort) return false
    this.activeAbort.abort()
    return true
  }

  async installDownloadedUpdate(): Promise<{ ok: boolean; error?: string }> {
    const filePath = this.downloadedFilePath
    if (!filePath || !existsSync(filePath)) {
      return { ok: false, error: '未找到已下载的安装包，请重新下载' }
    }
    const errMsg = await shell.openPath(filePath)
    if (errMsg) {
      return { ok: false, error: `启动安装程序失败：${errMsg}` }
    }
    // On Windows, quit after a brief beat so the NSIS installer can overwrite Vinyl.exe cleanly without lock conflicts.
    // On macOS, opening the .dmg mounts it in Finder for drag-to-Applications without force-quitting.
    if (process.platform === 'win32') {
      setTimeout(() => {
        app.quit()
      }, 650)
    }
    return { ok: true }
  }

  revealDownloadedFile(): boolean {
    const filePath = this.downloadedFilePath
    if (!filePath || !existsSync(filePath)) return false
    shell.showItemInFolder(filePath)
    return true
  }

  async openReleasePage(): Promise<void> {
    const url = this.lastCheck?.releaseUrl || UPDATE_GITHUB_RELEASES_PAGE
    await shell.openExternal(url)
  }

  dispose(): void {
    this.cancelDownload()
  }
}
