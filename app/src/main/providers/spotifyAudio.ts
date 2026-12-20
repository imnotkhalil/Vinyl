import { createDecipheriv, randomBytes } from 'crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { createRequire } from 'module'
import { dirname, join } from 'path'
import { app } from 'electron'
import type { AudioQuality } from '../../shared/types'
import { streamProxy } from '../protocol/streamProxy'

export const SPOTIFY_CLIENT_ID = '65b708073fc0480ea92a077233ca87bd'

const TRACK_ID_RE = /^[0-9A-Za-z]{22}$/
const AUDIO_IV = Buffer.from('72e067fbddcbcf77ebe8bc643f630d93', 'hex')
const OGG_LEAD_BYTES = 0xa7
const MAX_FILES = 32
const MAX_TRACK_BYTES = 256 * 1024 * 1024
const FILE_TTL_MS = 10 * 60 * 1000
const QUIET_LIMIT_MS = 30 * 1000
const REFUSED_STATUSES = new Set([401, 403, 404, 410])
const KEY_REFUSED_RE = /audio key unavailable.*AesKey/i

const BITRATES: Record<AudioQuality, number> = {
  standard: 160,
  high: 320,
  lossless: 320,
  hires: 320
}

interface LibrespotLocatedFile {
  cdnUrl?: string
  keyHex?: string
  format?: string
}

interface LibrespotSession {
  resolveAudioFileAsync(opts: { uri: string; bitrate: number }): Promise<LibrespotLocatedFile>
  close(): Promise<void> | void
}

interface LibrespotModule {
  createSession(opts: {
    accessToken: string
    clientId: string
    deviceName: string
  }): Promise<LibrespotSession>
}

interface PreparedFile {
  cdnUrl: string
  key: Buffer
  format: string
  mimeType: string
  skip: number
  total: number
  length: number
  locatedAt: number
}

function counterAt(offset: number): Buffer {
  const counter = Buffer.from(AUDIO_IV)
  let carry = Math.floor(offset / 16)
  for (let i = 15; i >= 0 && carry > 0; i -= 1) {
    const sum = counter[i] + (carry % 256)
    counter[i] = sum % 256
    carry = Math.floor(carry / 256) + Math.floor(sum / 256)
  }
  return counter
}

function decipherAt(key: Buffer, offset: number) {
  const decipher = createDecipheriv('aes-128-ctr', key, counterAt(offset))
  decipher.update(Buffer.alloc(offset % 16))
  return decipher
}

function shapeOf(format: string): { mimeType: string; skip: number; ext: string } | null {
  if (/^OGG_VORBIS/i.test(format)) return { mimeType: 'audio/ogg', skip: OGG_LEAD_BYTES, ext: 'ogg' }
  if (/^MP3/i.test(format)) return { mimeType: 'audio/mpeg', skip: 0, ext: 'mp3' }
  return null
}

function parseRangeHeader(
  value: string | null,
  size: number
): { start: number; end: number } | { invalid: true } | null {
  if (!value) return null
  const match = /^bytes=(\d*)-(\d*)$/.exec(value.trim())
  if (!match) return { invalid: true }
  let start: number | null = match[1] ? Number(match[1]) : null
  let end: number | null = match[2] ? Number(match[2]) : null
  if (start === null) {
    if (end === null || end <= 0) return { invalid: true }
    start = Math.max(size - end, 0)
    end = size - 1
  } else {
    end = end === null ? size - 1 : Math.min(end, size - 1)
  }
  if (
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    start < 0 ||
    start > end ||
    start >= size
  ) {
    return { invalid: true }
  }
  return { start, end }
}

function closeQuietly(session: LibrespotSession): void {
  try {
    void Promise.resolve(session.close()).catch(() => undefined)
  } catch {
    // already closed
  }
}

function resolveUnpackedLibrespotAddon(): void {
  if (process.env.LOX_LIBRESPOT_ADDON_PATH && existsSync(process.env.LOX_LIBRESPOT_ADDON_PATH)) {
    return
  }
  try {
    const abi =
      process.platform === 'win32'
        ? `win32-${process.arch}-msvc`
        : process.platform === 'darwin'
          ? `darwin-${process.arch}`
          : `linux-${process.arch}-gnu`
    const unpacked = join(
      process.resourcesPath || '',
      'app.asar.unpacked',
      'node_modules',
      '@lox-audioserver',
      'node-librespot',
      'prebuilds',
      abi,
      'librespot_addon.node'
    )
    if (existsSync(unpacked)) {
      process.env.LOX_LIBRESPOT_ADDON_PATH = unpacked
    }
  } catch {
    // fall back to default module resolution
  }
}

let cachedLibrespot: LibrespotModule | null = null

function loadLibrespot(): LibrespotModule {
  if (cachedLibrespot) return cachedLibrespot
  if (process.report) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ;(process.report as any).excludeNetwork = true
  }
  resolveUnpackedLibrespotAddon()
  const req = createRequire(import.meta.url)
  const mod = req('@lox-audioserver/node-librespot') as LibrespotModule
  if (typeof mod?.createSession !== 'function') {
    throw new Error('Spotify 原生音频组件未就绪（缺少 createSession）')
  }
  cachedLibrespot = mod
  return mod
}

function readOrCreateDeviceId(): string {
  try {
    const filePath = join(app.getPath('userData'), 'spotify-device-id.txt')
    if (existsSync(filePath)) {
      const existing = readFileSync(filePath, 'utf8').trim()
      if (/^[0-9a-f]{40}$/i.test(existing)) return existing
    }
    const created = randomBytes(20).toString('hex')
    mkdirSync(dirname(filePath), { recursive: true })
    writeFileSync(filePath, created, 'utf8')
    return created
  } catch {
    return randomBytes(20).toString('hex')
  }
}

/**
 * Folia-parity Spotify AES-128-CTR streaming audio resolver over `@lox-audioserver/node-librespot`.
 * Fetches CDN bytes strictly by HTTP Range and decrypts on the fly through `vinyl-local://stream/<token>`
 * without ever writing decrypted audio to disk or buffering whole tracks in memory.
 */
export class SpotifyAudioManager {
  private readonly getAccessToken: () => Promise<string>
  private readonly deviceId: string
  private readonly files = new Map<string, PreparedFile>()
  private readonly pending = new Map<string, Promise<PreparedFile>>()
  private held: { session: LibrespotSession; closed: boolean } | null = null
  private opening: Promise<{ session: LibrespotSession; closed: boolean }> | null = null
  private generation = 0
  private keyGiven = false

  constructor(getAccessToken: () => Promise<string>) {
    this.getAccessToken = getAccessToken
    this.deviceId = readOrCreateDeviceId()
  }

  private async within<T>(step: Promise<T>, label: string): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      return await Promise.race([
        step,
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(
            () => reject(new Error(`Spotify 音频服务超时（${label}）`)),
            QUIET_LIMIT_MS
          )
        })
      ])
    } finally {
      if (timer) clearTimeout(timer)
    }
  }

  private async connect(): Promise<{ session: LibrespotSession; closed: boolean }> {
    if (this.held) return this.held
    if (!this.opening) {
      const startedIn = this.generation
      const attempt = (async () => {
        const making = this.getAccessToken().then((accessToken) =>
          loadLibrespot().createSession({
            accessToken,
            clientId: SPOTIFY_CLIENT_ID,
            deviceName: this.deviceId
          })
        )
        const session = await this.within(making, '连接 Spotify').catch((err) => {
          void making.then(closeQuietly, () => undefined)
          throw err instanceof Error ? err : new Error(String(err))
        })
        if (startedIn !== this.generation) {
          closeQuietly(session)
          throw new Error('Spotify 会话已切换')
        }
        this.held = { session, closed: false }
        return this.held
      })().finally(() => {
        if (this.opening === attempt) this.opening = null
      })
      this.opening = attempt
    }
    return this.opening
  }

  private disconnect(conn: { session: LibrespotSession; closed: boolean }): void {
    if (this.held === conn) this.held = null
    if (conn.closed) return
    conn.closed = true
    closeQuietly(conn.session)
  }

  private async locate(trackId: string, bitrate: number): Promise<LibrespotLocatedFile> {
    for (;;) {
      const kept = this.held
      const conn = await this.connect()
      try {
        return await this.within(
          conn.session.resolveAudioFileAsync({ uri: `spotify:track:${trackId}`, bitrate }),
          '定位音频流'
        )
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        if (KEY_REFUSED_RE.test(msg)) {
          if (this.keyGiven) {
            throw new Error('Spotify 暂时限制了音频密钥请求，请稍后再试')
          }
          throw new Error('Spotify 暂未向该账号开放音频解密密钥（请确认 Premium 订阅状态或稍后重试）')
        }
        const aboutTrack = /track is unavailable|no audio files available/i.test(msg)
        if (aboutTrack || conn !== kept) {
          if (aboutTrack || /failed to load audio item/i.test(msg)) {
            throw new Error('Spotify 当前地区暂不提供该曲目的可播音频')
          }
          this.disconnect(conn)
          throw new Error(`Spotify 获取音频失败：${msg}`)
        }
        this.disconnect(conn)
      }
    }
  }

  private async fetchCdnRange(
    cdnUrl: string,
    from: number,
    to: number
  ): Promise<{ response: globalThis.Response; stop: () => void; status: number }> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), QUIET_LIMIT_MS)
    try {
      const response = await fetch(cdnUrl, {
        headers: { Range: `bytes=${from}-${to}` },
        signal: controller.signal
      })
      if (response.status !== 206) {
        controller.abort()
        const err = new Error(`Spotify CDN 返回 HTTP ${response.status}`) as Error & {
          cdnRefused?: boolean
        }
        err.cdnRefused = REFUSED_STATUSES.has(response.status)
        throw err
      }
      const begins = /^bytes (\d+)-/.exec(response.headers.get('content-range') ?? '')?.[1]
      if (begins !== String(from)) {
        controller.abort()
        throw new Error(`Spotify CDN Range 偏移不匹配（期望 ${from}，收到 ${begins ?? '空'}）`)
      }
      return { response, stop: () => controller.abort(), status: response.status }
    } finally {
      clearTimeout(timer)
    }
  }

  private prepare(trackId: string, bitrate: number, forceFresh = false): Promise<PreparedFile> {
    const cacheKey = `${trackId}:${bitrate}`
    const cached = this.files.get(cacheKey)
    if (cached && !forceFresh && Date.now() - cached.locatedAt < FILE_TTL_MS) {
      return Promise.resolve(cached)
    }
    let job = this.pending.get(cacheKey)
    if (!job) {
      const startedIn = this.generation
      job = (async () => {
        const located = await this.locate(trackId, bitrate)
        if (startedIn === this.generation) this.keyGiven = true
        const format = String(located?.format ?? '')
        const shape = shapeOf(format)
        if (!shape || !/^[0-9a-f]{32}$/i.test(String(located?.keyHex)) || !located?.cdnUrl) {
          throw new Error(`Spotify 返回了不支持的音频格式（${format || 'unknown'}）`)
        }
        const key = Buffer.from(located.keyHex!, 'hex')
        const { response, stop } = await this.fetchCdnRange(located.cdnUrl, 0, shape.skip + 3)
        const length = Number(/\/(\d+)$/.exec(response.headers.get('content-range') ?? '')?.[1])
        const head = Buffer.from(
          await this.within(response.arrayBuffer(), '验证音频头').finally(stop)
        )
        if (startedIn !== this.generation) {
          throw new Error('Spotify 会话已切换')
        }
        if (!Number.isSafeInteger(length) || length <= shape.skip || length > MAX_TRACK_BYTES) {
          throw new Error('Spotify 音频文件长度异常')
        }
        if (shape.skip > 0) {
          const decryptedHead = decipherAt(key, 0).update(head)
          const magic = decryptedHead.subarray(shape.skip, shape.skip + 4).toString('latin1')
          if (magic !== 'OggS') {
            throw new Error('Spotify 音频解密校验失败（非有效 Ogg 流）')
          }
        }
        const prepared: PreparedFile = {
          cdnUrl: located.cdnUrl,
          key,
          format,
          mimeType: shape.mimeType,
          skip: shape.skip,
          total: length - shape.skip,
          length,
          locatedAt: Date.now()
        }
        this.files.delete(cacheKey)
        this.files.set(cacheKey, prepared)
        while (this.files.size > MAX_FILES) {
          const oldest = this.files.keys().next().value
          if (oldest) this.files.delete(oldest)
        }
        return prepared
      })().finally(() => {
        if (this.pending.get(cacheKey) === job) this.pending.delete(cacheKey)
      })
      this.pending.set(cacheKey, job)
    }
    return job
  }

  private createDecryptedStream(
    body: ReadableStream<Uint8Array>,
    stop: () => void,
    key: Buffer,
    offset: number
  ): ReadableStream<Uint8Array> {
    const decipher = decipherAt(key, offset)
    const reader = body.getReader()
    return new ReadableStream<Uint8Array>({
      async pull(controller) {
        let timer: ReturnType<typeof setTimeout> | undefined
        try {
          const { done, value } = await Promise.race([
            reader.read(),
            new Promise<never>((_resolve, reject) => {
              timer = setTimeout(() => reject(new Error('Spotify 音频流读取超时')), QUIET_LIMIT_MS)
            })
          ])
          if (done) {
            controller.close()
          } else {
            const plain = decipher.update(value)
            controller.enqueue(new Uint8Array(plain.buffer, plain.byteOffset, plain.byteLength))
          }
        } catch (err) {
          stop()
          controller.error(err)
        } finally {
          if (timer) clearTimeout(timer)
        }
      },
      cancel() {
        stop()
      }
    })
  }

  async issue(
    trackId: string,
    requestedQuality: AudioQuality
  ): Promise<{ proxyUrl: string; format: string; mimeType: string; actualQuality: AudioQuality }> {
    if (!TRACK_ID_RE.test(trackId)) {
      throw new Error('无效的 Spotify 曲目 ID')
    }
    const bitrate = BITRATES[requestedQuality] ?? 320
    const file = await this.prepare(trackId, bitrate)
    const expectedTotal = file.total
    const expectedMime = file.mimeType
    const linkGeneration = this.generation

    const proxyUrl = streamProxy.registerHandler(async (request: Request): Promise<Response> => {
      if (linkGeneration !== this.generation) {
        return new Response(null, { status: 503, headers: { 'Access-Control-Allow-Origin': '*' } })
      }
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        return new Response(null, { status: 405, headers: { 'Access-Control-Allow-Origin': '*' } })
      }
      try {
        let current = await this.prepare(trackId, bitrate)
        if (current.total !== expectedTotal || current.mimeType !== expectedMime) {
          return new Response(null, { status: 503, headers: { 'Access-Control-Allow-Origin': '*' } })
        }

        const range = parseRangeHeader(request.headers.get('range'), expectedTotal)
        if (range && 'invalid' in range) {
          return new Response(null, {
            status: 416,
            headers: {
              'Content-Range': `bytes */${expectedTotal}`,
              'Access-Control-Allow-Origin': '*'
            }
          })
        }

        const start = range ? range.start : 0
        const end = range ? range.end : expectedTotal - 1
        const headers: Record<string, string> = {
          'Content-Type': expectedMime,
          'Accept-Ranges': 'bytes',
          'Access-Control-Allow-Origin': '*',
          'Content-Length': String(end - start + 1)
        }
        if (range) {
          headers['Content-Range'] = `bytes ${start}-${end}/${expectedTotal}`
        }

        if (request.method === 'HEAD') {
          return new Response(null, { status: range ? 206 : 200, headers })
        }

        let fetched: { response: globalThis.Response; stop: () => void }
        try {
          fetched = await this.fetchCdnRange(
            current.cdnUrl,
            start + current.skip,
            end + current.skip
          )
        } catch (err) {
          if (!(err as { cdnRefused?: boolean })?.cdnRefused) throw err
          // Refresh expired CDN URL once
          current = await this.prepare(trackId, bitrate, true)
          if (current.total !== expectedTotal || current.mimeType !== expectedMime) {
            return new Response(null, {
              status: 503,
              headers: { 'Access-Control-Allow-Origin': '*' }
            })
          }
          fetched = await this.fetchCdnRange(
            current.cdnUrl,
            start + current.skip,
            end + current.skip
          )
        }

        if (!fetched.response.body) {
          fetched.stop()
          return new Response(null, { status: 503, headers: { 'Access-Control-Allow-Origin': '*' } })
        }

        const decryptedStream = this.createDecryptedStream(
          fetched.response.body,
          fetched.stop,
          current.key,
          start + current.skip
        )
        return new Response(decryptedStream, { status: range ? 206 : 200, headers })
      } catch {
        return new Response(null, { status: 503, headers: { 'Access-Control-Allow-Origin': '*' } })
      }
    }, file.mimeType)

    const actualQuality: AudioQuality = bitrate >= 320 ? 'high' : 'standard'
    const ext = /^OGG_VORBIS/i.test(file.format) ? 'ogg' : 'mp3'
    return {
      proxyUrl,
      format: ext,
      mimeType: file.mimeType,
      actualQuality
    }
  }

  clear(): void {
    this.generation += 1
    this.keyGiven = false
    this.files.clear()
    this.pending.clear()
    this.opening = null
    if (this.held) this.disconnect(this.held)
  }
}
