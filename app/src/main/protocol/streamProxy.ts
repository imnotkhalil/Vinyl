import { randomBytes } from 'crypto'

export interface ProxiedStreamEntry {
  url: string
  headers: Record<string, string>
  mimeType: string
  buffer?: Buffer
  customHandler?: (request: Request) => Promise<Response>
  createdAt: number
}

const MAX_ENTRIES = 120
const MAX_BUFFER_ENTRIES = 3

export function sniffAudioMime(bytes: Uint8Array, fallbackMime = 'audio/mpeg'): string {
  if (bytes.length >= 4) {
    // fLaC
    if (bytes[0] === 0x66 && bytes[1] === 0x4c && bytes[2] === 0x61 && bytes[3] === 0x43) {
      return 'audio/flac'
    }
    // ID3 or MP3 frame sync (0xFF 0xFB / 0xF3 / 0xF2 / 0xE0+)
    if (
      (bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) ||
      (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0)
    ) {
      return 'audio/mpeg'
    }
    // OggS
    if (bytes[0] === 0x4f && bytes[1] === 0x67 && bytes[2] === 0x67 && bytes[3] === 0x53) {
      return 'audio/ogg'
    }
    // RIFF....WAVE
    if (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46) {
      return 'audio/wav'
    }
  }
  // ISO BMFF / MP4 / M4A: ....ftyp
  if (
    bytes.length >= 8 &&
    bytes[4] === 0x66 &&
    bytes[5] === 0x74 &&
    bytes[6] === 0x79 &&
    bytes[7] === 0x70
  ) {
    return 'audio/mp4'
  }
  return fallbackMime
}

export function looksLikeTextOrHtml(bytes: Uint8Array, contentType: string): boolean {
  const ct = contentType.toLowerCase()
  if (
    ct.includes('text/html') ||
    ct.includes('application/json') ||
    ct.includes('application/xml') ||
    ct.includes('text/plain')
  ) {
    return true
  }
  if (bytes.length >= 5) {
    const head = Buffer.from(bytes.slice(0, 16)).toString('utf-8').trimStart().toLowerCase()
    if (head.startsWith('<!doctype') || head.startsWith('<html') || head.startsWith('{"')) {
      return true
    }
  }
  return false
}

export function extToAudioMime(ext?: string): string {
  switch ((ext ?? '').replace(/^\./, '').toLowerCase()) {
    case 'flac':
      return 'audio/flac'
    case 'm4a':
    case 'mp4':
      return 'audio/mp4'
    case 'aac':
      return 'audio/aac'
    case 'ogg':
    case 'opus':
      return 'audio/ogg'
    case 'wav':
      return 'audio/wav'
    default:
      return 'audio/mpeg'
  }
}

class StreamProxyRegistry {
  private entries = new Map<string, ProxiedStreamEntry>()

  register(url: string, headers: Record<string, string>, mimeType: string): string {
    const token = randomBytes(12).toString('hex')
    this.entries.set(token, {
      url,
      headers,
      mimeType,
      createdAt: Date.now()
    })
    if (this.entries.size > MAX_ENTRIES) {
      const oldestKey = this.entries.keys().next().value
      if (oldestKey) this.entries.delete(oldestKey)
    }
    return `vinyl-local://stream/${token}`
  }

  registerBuffer(buffer: Buffer, mimeType: string): string {
    // Keep at most MAX_BUFFER_ENTRIES decrypted buffers in RAM to keep memory footprint low
    const bufferKeys: string[] = []
    for (const [k, v] of this.entries.entries()) {
      if (v.buffer) bufferKeys.push(k)
    }
    while (bufferKeys.length >= MAX_BUFFER_ENTRIES) {
      const oldest = bufferKeys.shift()
      if (oldest) this.entries.delete(oldest)
    }

    const token = randomBytes(12).toString('hex')
    this.entries.set(token, {
      url: '',
      headers: {},
      mimeType,
      buffer,
      createdAt: Date.now()
    })
    return `vinyl-local://stream/${token}`
  }

  registerHandler(
    customHandler: (request: Request) => Promise<Response>,
    mimeType: string
  ): string {
    const token = randomBytes(12).toString('hex')
    this.entries.set(token, {
      url: '',
      headers: {},
      mimeType,
      customHandler,
      createdAt: Date.now()
    })
    if (this.entries.size > MAX_ENTRIES) {
      const oldestKey = this.entries.keys().next().value
      if (oldestKey) this.entries.delete(oldestKey)
    }
    return `vinyl-local://stream/${token}`
  }

  get(token: string): ProxiedStreamEntry | undefined {
    return this.entries.get(token)
  }

  async probeAndRegister(
    candidateUrls: string[],
    options: {
      headers?: Record<string, string>
      fallbackMime?: string
      timeoutMs?: number
    } = {}
  ): Promise<{ proxyUrl: string; mimeType: string; matchedUrl: string } | null> {
    const baseHeaders = options.headers ?? {}
    const fallbackMime = options.fallbackMime ?? 'audio/mpeg'
    const timeoutMs = options.timeoutMs ?? 6000

    for (const rawUrl of candidateUrls) {
      if (!rawUrl) continue
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), timeoutMs)
      try {
        const res = await fetch(rawUrl, {
          method: 'GET',
          headers: {
            ...baseHeaders,
            Range: 'bytes=0-63'
          },
          signal: controller.signal
        })
        clearTimeout(timer)

        if (res.status !== 200 && res.status !== 206) {
          continue
        }
        const contentType = res.headers.get('content-type') ?? ''
        const buf = new Uint8Array(await res.arrayBuffer())
        if (buf.length < 16) continue
        if (looksLikeTextOrHtml(buf, contentType)) continue

        const mimeType = contentType.startsWith('audio/')
          ? contentType.split(';')[0].trim()
          : sniffAudioMime(buf, fallbackMime)

        const proxyUrl = this.register(rawUrl, baseHeaders, mimeType)
        return { proxyUrl, mimeType, matchedUrl: rawUrl }
      } catch {
        clearTimeout(timer)
      }
    }
    return null
  }
}

export const streamProxy = new StreamProxyRegistry()
