import { createRequire } from 'module'
import type { MusicSource } from '../../shared/types'
import { DiskCache } from '../storage/diskCache'

const require = createRequire(import.meta.url)

const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36'

const HIT_TTL_MS = 14 * 24 * 60 * 60 * 1000 // 14 days for verified Apple Music 1:1 local SSD mp4 / stable URLs
const MISS_TTL_MS = 2 * 60 * 60 * 1000 // 2 hours for confirmed non-animated albums
const TOKEN_TTL_MS = 20 * 60 * 60 * 1000 // 20 hours for Apple Music web player public JWT
const MAX_LOCAL_MP4_BYTES = 20 * 1024 * 1024 // 20 MB cap for crisp 1:1 HD mp4 local SSD caching

export interface MotionCoverAlbumHint {
  source?: MusicSource
  albumId?: string
  trackId?: string
  trackTitle?: string
  coverUrl?: string
}

interface CachedMotionEntry {
  remoteMp4Url: string | null
  localFileName?: string | null
  fetchedAt: number
}

interface AmpAlbumHit {
  id: string
  title: string
  artist: string
  coverUrl?: string
  squareM3u8?: string
  storefront: 'cn' | 'us' | 'tw' | 'hk' | 'jp'
}

interface ScoredAmpHit extends AmpAlbumHit {
  score: number
}

const memCache = new Map<string, CachedMotionEntry>()
const inflight = new Map<string, Promise<string | null>>()
const bgDownloading = new Set<string>()

// Lazily resolve Electron's net.fetch (respects system proxy) with fallback to global fetch
let cachedFetchFn: typeof fetch | null = null
function getHttpFetch(): typeof fetch {
  if (cachedFetchFn) return cachedFetchFn
  try {
    const electron = require('electron') as { net?: { fetch?: typeof fetch } }
    if (electron?.net && typeof electron.net.fetch === 'function') {
      cachedFetchFn = electron.net.fetch.bind(electron.net)
      return cachedFetchFn
    }
  } catch {
    // Outside Electron (e.g. Vitest / Node)
  }
  cachedFetchFn = fetch
  return cachedFetchFn
}

// Lazily resolve Electron's C++ nativeImage for ultra-fast <0.3ms 16x16 visual cover similarity verification
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let cachedNativeImage: any = undefined
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function getNativeImage(): any {
  if (cachedNativeImage !== undefined) return cachedNativeImage
  try {
    const electron = require('electron') as { nativeImage?: unknown }
    cachedNativeImage = electron?.nativeImage ?? null
  } catch {
    cachedNativeImage = null
  }
  return cachedNativeImage
}

/* ============================================================================
   SIMPLIFIED <-> TRADITIONAL CJK NORMALIZATION & STRICT METADATA MATCHING
   ============================================================================ */

// High-frequency Traditional -> Simplified CJK pairs so HK/TW Apple Music albums match CN/QQ titles cleanly
const TRAD_TO_SIMP_PAIRS =
  '來来倫伦葉叶範范愛爱夢梦國国樂乐風风聽听說说見见開开關关時时間间這这個个無无與与會会為为裡里後后發发過过進进還还對对點点頭头體体實实樣样經经總总變变張张陳陈鄧邓謝谢楊杨黃黄劉刘許许孫孙趙赵鄭郑羅罗蘇苏盧卢廣广華华東东當当邊边萬万雲云電电飛飞馬马鳥鸟魚鱼龍龙畫画書书語语話话聲声響响動动靜静紅红藍蓝綠绿歲岁紀纪錄录專专輯辑單单巡巡迴回現现場场選选記记憶忆傷伤淚泪戀恋獨独離离別别親亲擁拥誰谁讓让給给從从遠远長长輕轻熱热溫温陽阳陰阴霧雾問问答答寫写讀读買买賣卖學学習习機机車车門门窗窗橋桥島岛樹树貓猫獅狮鶴鹤鷹鹰鳳凤寶宝貝贝銀银銅铜鐵铁鋼钢鑽钻鏡镜燈灯煙烟塵尘閃闪耀耀燦灿爛烂輝辉麗丽醜丑惡恶錯错壞坏強强舊旧滿满圓圆雙双隻只眾众隊队團团組组結结終终極极盡尽線线環环號号碼码數数詞词節节頁页冊册圖图帶带盤盘膠胶調调韻韵彈弹擊击箏筝簫箫鐘钟鈴铃麥麦'

const TRAD_MAP = new Map<string, string>()
for (let i = 0; i + 1 < TRAD_TO_SIMP_PAIRS.length; i += 2) {
  TRAD_MAP.set(TRAD_TO_SIMP_PAIRS[i], TRAD_TO_SIMP_PAIRS[i + 1])
}

function toSimplifiedCjk(text: string): string {
  let out = ''
  for (const ch of text) {
    out += TRAD_MAP.get(ch) ?? ch
  }
  return out
}

function cleanAlbumTitle(raw: string): string {
  return raw
    .replace(/[《》「」『』]/g, '')
    .replace(
      /\s*[([【（](?:deluxe|explicit|standard|remaster(?:ed)?|special|expanded|bonus|clean|single|ep|version|edition|video version|apple music edition|live|ost|the anthology|slightly deluxe|the til dawn edition|豪华版|珍藏版|精选|重制版|典藏版|数字专辑)[^)\]】）]*[)\]】）]/gi,
      ''
    )
    .replace(/\s*[:：-]\s*(?:single|ep|deluxe(?:\s+edition)?|the anthology|lana)\s*$/i, '')
    .trim()
}

function primaryArtist(raw: string): string {
  return raw.split(/\s*(?:\/|&|,|、|feat\.?|ft\.?|×|x)\s*/i)[0].trim()
}

function normalizeToken(text: string): string {
  return toSimplifiedCjk(text)
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/['’"`.,:;!?()[\]{}【】（）《》\-–—_~·\s]+/g, '')
}

function hasNonLatinScript(text: string): boolean {
  return /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(text)
}

function titleSimilarity(aRaw: string, bRaw: string): number {
  const a = normalizeToken(cleanAlbumTitle(aRaw))
  const b = normalizeToken(cleanAlbumTitle(bRaw))
  if (!a || !b) return 0
  if (a === b) return 1
  if (a.length >= 2 && b.length >= 2 && (a.includes(b) || b.includes(a))) {
    const ratio = Math.min(a.length, b.length) / Math.max(a.length, b.length)
    return 0.66 + 0.32 * ratio
  }
  if (a.length >= 2 && b.length >= 2) {
    const setA = new Set<string>()
    for (let i = 0; i < a.length - 1; i++) setA.add(a.slice(i, i + 2))
    let overlap = 0
    const setB = new Set<string>()
    for (let i = 0; i < b.length - 1; i++) {
      const bg = b.slice(i, i + 2)
      setB.add(bg)
      if (setA.has(bg)) overlap++
    }
    const denom = Math.min(setA.size, setB.size)
    if (denom > 0) return (overlap / denom) * 0.86
  }
  return 0
}

function extractArtistAliases(raw: string): string[] {
  const base = primaryArtist(raw)
  const aliases = new Set<string>()
  const stripped = base.replace(/\s*[([【（][^)\]】）]*[)\]】）]\s*/g, ' ').trim()
  if (stripped) aliases.add(stripped)
  const parenRe = /[([【（]([^)\]】）]+)[)\]】）]/g
  let m: RegExpExecArray | null
  while ((m = parenRe.exec(base)) !== null) {
    const inner = m[1].trim()
    if (inner) aliases.add(inner)
  }
  if (aliases.size === 0 && base) aliases.add(base)
  return Array.from(aliases)
}

function artistSimilarity(aRaw: string, bRaw: string): number {
  const aAliases = extractArtistAliases(aRaw).map(normalizeToken).filter(Boolean)
  const bAliases = extractArtistAliases(bRaw).map(normalizeToken).filter(Boolean)
  if (aAliases.length === 0 || bAliases.length === 0) return 0
  let best = 0
  for (const a of aAliases) {
    for (const b of bAliases) {
      if (a === b) return 1
      if (a.length >= 2 && b.length >= 2 && (a.includes(b) || b.includes(a))) {
        const ratio = Math.min(a.length, b.length) / Math.max(a.length, b.length)
        best = Math.max(best, 0.7 + 0.28 * ratio)
      }
    }
  }
  return best
}

function isPurelyOppositeScript(aRaw: string, bRaw: string): boolean {
  const aAliases = extractArtistAliases(aRaw)
  const bAliases = extractArtistAliases(bRaw)
  if (aAliases.length === 0 || bAliases.length === 0) return false
  const aHasLatin = aAliases.some((s) => /[a-z]/i.test(s) && !hasNonLatinScript(s))
  const aHasNonLatin = aAliases.some((s) => hasNonLatinScript(s))
  const bHasLatin = bAliases.some((s) => /[a-z]/i.test(s) && !hasNonLatinScript(s))
  const bHasNonLatin = bAliases.some((s) => hasNonLatinScript(s))
  // Only true if the two artists share NO common script (e.g. "方大同" vs "Khalil Fong"),
  // NOT when one is "i-dle (아이들)" (which already has Latin "i-dle") vs "Tones And I"!
  return (aHasNonLatin && !aHasLatin && bHasLatin && !bHasNonLatin) ||
    (aHasLatin && !aHasNonLatin && bHasNonLatin && !bHasLatin)
}

/**
 * Strict album+artist matcher (Traditional/Simplified, accent & multi-alias aware):
 * - Rejects karaoke/tribute/cover albums.
 * - Never allows two different artists sharing a script to match (prevents "i-dle (아이들)" -> "Tones And I"!).
 * - Allows cross-script artist localization (e.g., pure CJK "方大同" vs pure Latin "Khalil Fong")
 *   ONLY when cleaned album title matches EXACTLY.
 */
function isStrictMetadataMatch(
  queryTitle: string,
  queryArtist: string,
  candTitle: string,
  candArtist: string
): { ok: boolean; score: number } {
  if (
    /karaoke|tribute|piano instrumentals|lullaby|on sax|翻唱|伴奏/i.test(`${candTitle} ${candArtist}`) &&
    !/karaoke|tribute|piano|lullaby|翻唱|伴奏/i.test(`${queryTitle} ${queryArtist}`)
  ) {
    return { ok: false, score: 0 }
  }

  const tSim = titleSimilarity(queryTitle, candTitle)
  const aSim = artistSimilarity(queryArtist, candArtist)

  const normQ = normalizeToken(cleanAlbumTitle(queryTitle))
  const normC = normalizeToken(cleanAlbumTitle(candTitle))
  if (normQ.length === 1 && normQ === normC && aSim >= 0.85) {
    return { ok: true, score: 0.96 }
  }

  if (tSim >= 0.62 && aSim >= 0.65) {
    return { ok: true, score: tSim * 0.6 + aSim * 0.4 }
  }

  if (isPurelyOppositeScript(queryArtist, candArtist) && normQ.length >= 2 && normQ === normC) {
    return { ok: true, score: 0.8 }
  }

  return { ok: false, score: 0 }
}

async function fetchWithTimeout(
  url: string,
  timeoutMs = 4500,
  init?: RequestInit
): Promise<Response> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const httpFetch = getHttpFetch()
    const baseHeaders: Record<string, string> = { 'User-Agent': BROWSER_UA }
    const mergedHeaders = { ...baseHeaders, ...((init?.headers as Record<string, string>) ?? {}) }
    return await httpFetch(url, {
      ...init,
      headers: mergedHeaders,
      signal: controller.signal
    })
  } finally {
    clearTimeout(timer)
  }
}

/* ============================================================================
   APPLE MUSIC PUBLIC WEB PLAYER JWT TOKEN (Cached 20h on Memory + Disk)
   ============================================================================ */

let memToken: { value: string; fetchedAt: number } | null = null
let tokenInflight: Promise<string | null> | null = null

export async function getAppleMusicToken(cache: DiskCache): Promise<string | null> {
  const now = Date.now()
  if (memToken && now - memToken.fetchedAt < TOKEN_TTL_MS) {
    return memToken.value
  }

  const diskRaw = cache.getLyric('apple-web-jwt-v1')
  if (diskRaw) {
    try {
      const parsed = JSON.parse(diskRaw) as { value?: string; fetchedAt?: number }
      if (parsed?.value && parsed.fetchedAt && now - parsed.fetchedAt < TOKEN_TTL_MS) {
        memToken = { value: parsed.value, fetchedAt: parsed.fetchedAt }
        return parsed.value
      }
    } catch {
      // ignore corrupted token cache
    }
  }

  if (tokenInflight) return tokenInflight
  tokenInflight = (async () => {
    try {
      const pageRes = await fetchWithTimeout('https://music.apple.com/us/browse', 6000)
      if (!pageRes.ok) return null
      const page = await pageRes.text()

      const direct = /eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}/.exec(page)?.[0]
      let tok = direct ?? null

      if (!tok) {
        const jsPaths = Array.from(new Set(page.match(/\/assets\/index[^"'\s]+\.js/g) ?? []))
        for (const p of jsPaths.slice(0, 3)) {
          const jsRes = await fetchWithTimeout(`https://music.apple.com${p}`, 8000)
          if (!jsRes.ok) continue
          const js = await jsRes.text()
          const found = /eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}/.exec(js)?.[0]
          if (found) {
            tok = found
            break
          }
        }
      }

      if (tok) {
        const entry = { value: tok, fetchedAt: Date.now() }
        memToken = entry
        try {
          cache.putLyric('apple-web-jwt-v1', JSON.stringify(entry))
        } catch {
          // ignore
        }
      }
      return tok
    } catch {
      return null
    } finally {
      tokenInflight = null
    }
  })()

  return tokenInflight
}

/** Pre-warms Apple Music web token in background on app startup so the first album plays with 0ms token wait */
export function warmAppleMusicToken(cache: DiskCache): void {
  void getAppleMusicToken(cache).catch(() => {})
}

/* ============================================================================
   VISUAL COVER SIMILARITY VERIFIER & STRICT 1:1 MP4 ASPECT INSPECTOR
   ============================================================================ */

interface BitmapFingerprint {
  rgb: Uint8Array
  hist: Float32Array
}

const fpMemCache = new Map<string, BitmapFingerprint | null>()

function putFpCache(key: string, val: BitmapFingerprint | null): void {
  if (!fpMemCache.has(key) && fpMemCache.size >= 64) {
    const oldest = fpMemCache.keys().next().value
    if (oldest) fpMemCache.delete(oldest)
  }
  fpMemCache.set(key, val)
}

function toSmallThumbnailUrl(url: string): string {
  if (url.includes('y.gtimg.cn/music/photo_new/T002R')) {
    return url.replace(/T002R\d+x\d+M000/, 'T002R300x300M000')
  }
  if (url.includes('music.126.net')) {
    if (url.includes('?param=')) return url.replace(/\?param=\d+y\d+/, '?param=160y160')
    return `${url}?param=160y160`
  }
  return url
}

async function computeCoverFingerprint(
  coverUrl: string,
  cache: DiskCache
): Promise<BitmapFingerprint | null> {
  const ni = getNativeImage()
  if (!ni || !coverUrl) return null

  const thumbUrl = toSmallThumbnailUrl(coverUrl)
  if (fpMemCache.has(thumbUrl)) return fpMemCache.get(thumbUrl) ?? null

  let buf: Buffer | null = null
  try {
    if (thumbUrl.startsWith('vinyl-local://cover/')) {
      const fileName = decodeURIComponent(thumbUrl.slice('vinyl-local://cover/'.length).split('?')[0])
      const fullPath = cache.getCoverPath(fileName)
      if (fullPath) {
        const fs = require('fs') as typeof import('fs')
        buf = fs.readFileSync(fullPath)
      }
    } else if (/^https?:\/\//i.test(thumbUrl)) {
      const res = await fetchWithTimeout(thumbUrl, 2800)
      if (res.ok) {
        buf = Buffer.from(await res.arrayBuffer())
      }
    }
  } catch {
    buf = null
  }

  if (!buf || buf.byteLength < 64) {
    putFpCache(thumbUrl, null)
    return null
  }

  try {
    const img = ni.createFromBuffer(buf)
    if (!img || img.isEmpty()) {
      putFpCache(thumbUrl, null)
      return null
    }
    const resized = img.resize({ width: 16, height: 16, quality: 'good' })
    const bgra: Buffer = resized.toBitmap()
    if (!bgra || bgra.length < 16 * 16 * 4) {
      putFpCache(thumbUrl, null)
      return null
    }

    const rgb = new Uint8Array(16 * 16 * 3)
    const hist = new Float32Array(64)
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const i = y * 16 + x
        const p = i * 4
        const b = bgra[p]
        const g = bgra[p + 1]
        const r = bgra[p + 2]
        rgb[i * 3] = r
        rgb[i * 3 + 1] = g
        rgb[i * 3 + 2] = b
        // Focus color histogram on inner 12x12 (75%) core artwork so black/white outer borders NEVER falsely match!
        if (x >= 2 && x <= 13 && y >= 2 && y <= 13) {
          const bin = ((r >> 6) << 4) | ((g >> 6) << 2) | (b >> 6)
          hist[bin] += 1
        }
      }
    }

    const fp: BitmapFingerprint = { rgb, hist }
    putFpCache(thumbUrl, fp)
    return fp
  } catch {
    putFpCache(thumbUrl, null)
    return null
  }
}

/**
 * Calibrated visual verification:
 * - For EXACT album+artist matches (metaScore >= 0.92), allows slight edition/color-grade/sticker differences
 *   and only rejects blatantly unrelated covers (e.g. totally different single art vs album art).
 * - For fuzzy/cross-script matches (metaScore < 0.92), enforces strict visual alignment so wrong albums never slip through.
 */
async function coversVisuallyMatch(
  refFpPromise: Promise<BitmapFingerprint | null>,
  candCoverUrl: string | undefined,
  metaScore: number,
  cache: DiskCache
): Promise<boolean> {
  if (!candCoverUrl) return metaScore >= 0.94
  const [fpA, fpB] = await Promise.all([refFpPromise, computeCoverFingerprint(candCoverUrl, cache)])
  // If visual decoder/network failed, only allow near-exact artist+title matches
  if (!fpA || !fpB) return metaScore >= 0.94

  // Compare INNER 12x12 (cols 2..13, rows 2..13) artwork pixels so dark/white frames never fool the check!
  let diffSum = 0
  let count = 0
  for (let y = 2; y <= 13; y++) {
    for (let x = 2; x <= 13; x++) {
      const base = (y * 16 + x) * 3
      diffSum +=
        Math.abs(fpA.rgb[base] - fpB.rgb[base]) +
        Math.abs(fpA.rgb[base + 1] - fpB.rgb[base + 1]) +
        Math.abs(fpA.rgb[base + 2] - fpB.rgb[base + 2])
      count += 3
    }
  }
  const spatialSim = 1 - diffSum / (count * 255)

  let dot = 0
  let normA = 0
  let normB = 0
  for (let i = 0; i < 64; i++) {
    dot += fpA.hist[i] * fpB.hist[i]
    normA += fpA.hist[i] * fpA.hist[i]
    normB += fpB.hist[i] * fpB.hist[i]
  }
  const histSim = normA > 0 && normB > 0 ? dot / (Math.sqrt(normA) * Math.sqrt(normB)) : 0

  // Require BOTH spatial AND color-palette agreement on the inner artwork so mismatched covers NEVER play!
  if (metaScore >= 0.92) {
    return (spatialSim >= 0.66 && histSim >= 0.68) || (spatialSim >= 0.76 && histSim >= 0.56)
  }
  return spatialSim >= 0.72 && histSim >= 0.78
}

function readMp4Dimensions(buf: Buffer): { w: number; h: number } | null {
  for (let i = 4; i < buf.length - 92; i++) {
    if (buf[i] === 0x74 && buf[i + 1] === 0x6b && buf[i + 2] === 0x68 && buf[i + 3] === 0x64) {
      const ver = buf[i + 4]
      const off = ver === 1 ? i + 92 : i + 80
      if (off + 8 <= buf.length) {
        const w = buf.readUInt32BE(off) / 65536
        const h = buf.readUInt32BE(off + 4) / 65536
        if (w >= 64 && h >= 64) return { w: Math.round(w), h: Math.round(h) }
      }
    }
  }
  return null
}

/** Strict 1:1 square check (0.97..1.03) so dynamic artwork NEVER crops original album framing */
function isStrictSquareDims(dims: { w: number; h: number } | null): boolean {
  if (!dims) return true
  const ratio = dims.w / Math.max(1, dims.h)
  return ratio >= 0.97 && ratio <= 1.03
}

/* ============================================================================
   APPLE MUSIC DIRECT AMP-API MULTI-STOREFRONT RESOLVER (CN / US / TW / HK / JP)
   ============================================================================ */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function parseAmpAlbumNode(node: any, storefront: 'cn' | 'us' | 'tw' | 'hk' | 'jp'): AmpAlbumHit | null {
  const id = String(node?.id ?? '')
  const attr = node?.attributes
  if (!id || !attr?.name) return null
  const ev = attr.editorialVideo
  const squareM3u8 =
    ev?.motionDetailSquare?.video ||
    ev?.motionSquareVideo1x1?.video ||
    undefined
  const artTpl = attr.artwork?.url
  const coverUrl =
    typeof artTpl === 'string'
      ? artTpl.replace('{w}', '200').replace('{h}', '200').replace('{f}', 'jpg')
      : undefined
  return {
    id,
    title: String(attr.name),
    artist: String(attr.artistName ?? ''),
    coverUrl,
    squareM3u8: typeof squareM3u8 === 'string' ? squareM3u8 : undefined,
    storefront
  }
}

async function searchAmpAlbums(
  query: string,
  storefront: 'cn' | 'us' | 'tw' | 'hk' | 'jp',
  token: string
): Promise<AmpAlbumHit[]> {
  try {
    const url = `https://amp-api.music.apple.com/v1/catalog/${storefront}/search?types=albums&limit=10&term=${encodeURIComponent(query)}&extend=editorialVideo`
    const res = await fetchWithTimeout(url, 3800, {
      headers: {
        Authorization: `Bearer ${token}`,
        Origin: 'https://music.apple.com',
        Referer: 'https://music.apple.com/'
      }
    })
    if (res.status === 401 || res.status === 403) {
      // Token expired -> clear cache so next call refreshes it
      memToken = null
      return []
    }
    if (!res.ok) return []
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const json = (await res.json()) as any
    const data = json?.results?.albums?.data ?? []
    if (!Array.isArray(data)) return []
    return data
      .map((n) => parseAmpAlbumNode(n, storefront))
      .filter((h): h is AmpAlbumHit => Boolean(h))
  } catch {
    return []
  }
}

async function lookupAmpAlbumBySong(
  trackTitle: string,
  artist: string,
  storefront: 'cn' | 'us' | 'tw' | 'hk',
  token: string
): Promise<AmpAlbumHit[]> {
  try {
    const q = `${trackTitle} ${primaryArtist(artist)}`.trim()
    if (!q) return []
    const searchUrl = `https://amp-api.music.apple.com/v1/catalog/${storefront}/search?types=songs&limit=6&term=${encodeURIComponent(q)}`
    const sRes = await fetchWithTimeout(searchUrl, 3400, {
      headers: {
        Authorization: `Bearer ${token}`,
        Origin: 'https://music.apple.com',
        Referer: 'https://music.apple.com/'
      }
    })
    if (!sRes.ok) return []
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const sJson = (await sRes.json()) as any
    const songs = sJson?.results?.songs?.data ?? []
    if (!Array.isArray(songs) || songs.length === 0) return []

    const albumIds = new Set<string>()
    for (const s of songs) {
      const sArtist = String(s?.attributes?.artistName ?? '')
      const sName = String(s?.attributes?.name ?? '')
      const aOk = artistSimilarity(artist, sArtist) >= 0.68 || isPurelyOppositeScript(artist, sArtist)
      if (!aOk) continue
      if (titleSimilarity(trackTitle, sName) < 0.72) continue
      const u = String(s?.attributes?.url ?? '')
      const m = /\/album\/[^/]+\/(\d{6,12})/.exec(u)
      if (m?.[1]) albumIds.add(m[1])
      if (albumIds.size >= 3) break
    }
    if (albumIds.size === 0) return []

    const batchUrl = `https://amp-api.music.apple.com/v1/catalog/${storefront}/albums?ids=${Array.from(albumIds).join(',')}&extend=editorialVideo`
    const aRes = await fetchWithTimeout(batchUrl, 3400, {
      headers: {
        Authorization: `Bearer ${token}`,
        Origin: 'https://music.apple.com',
        Referer: 'https://music.apple.com/'
      }
    })
    if (!aRes.ok) return []
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const aJson = (await aRes.json()) as any
    const albums = aJson?.data ?? []
    if (!Array.isArray(albums)) return []
    return albums
      .map((n) => parseAmpAlbumNode(n, storefront))
      .filter((h): h is AmpAlbumHit => Boolean(h))
  } catch {
    return []
  }
}

/**
 * Extracts strictly 1:1 square SDR H.264 MP4 from Apple Music master M3U8.
 * Optimizes for rapid startup + crisp HD clarity (960x960 / 1080x1080 <= 4.2 Mbps or 768x768).
 */
async function extractFastSquareMp4FromMasterM3u8(masterUrl: string): Promise<string | null> {
  try {
    const masterRes = await fetchWithTimeout(masterUrl, 3600)
    if (!masterRes.ok) return null
    const masterText = await masterRes.text()
    const lines = masterText.split(/\r?\n/)

    interface Variant {
      size: number
      bandwidth: number
      url: string
      isAvc: boolean
    }
    const squareVariants: Variant[] = []

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]
      if (!line.startsWith('#EXT-X-STREAM-INF:')) continue
      const nextUrl = lines[i + 1]?.trim()
      if (!nextUrl || nextUrl.startsWith('#')) continue

      const resMatch = /RESOLUTION=(\d+)x(\d+)/.exec(line)
      if (!resMatch) continue
      const w = Number(resMatch[1])
      const h = Number(resMatch[2])
      if (w < 540 || h < 540 || Math.abs(w - h) > 2) continue

      const isSdr = !/VIDEO-RANGE=PQ|VIDEO-RANGE=HLG/i.test(line)
      if (!isSdr) continue

      const isAvc = /CODECS="[^"]*avc1/i.test(line)
      const bwMatch = /(?:AVERAGE-BANDWIDTH|BANDWIDTH)=(\d+)/.exec(line)
      const bandwidth = bwMatch ? Number(bwMatch[1]) : 3_000_000

      try {
        squareVariants.push({
          size: w,
          bandwidth,
          url: new URL(nextUrl, masterUrl).href,
          isAvc
        })
      } catch {
        // ignore invalid URI
      }
    }

    if (squareVariants.length === 0) return null

    const avcOnly = squareVariants.filter((v) => v.isAvc)
    const pool = avcOnly.length > 0 ? avcOnly : squareVariants

    const rankFastHdVariant = (v: Variant): number => {
      const mbps = v.bandwidth / 1_000_000
      if (v.size >= 900 && v.size <= 1120) {
        if (mbps <= 4.2) return 13000 - Math.abs(mbps - 2.8) * 120 + (v.size >= 1000 ? 180 : 0)
        if (mbps <= 6.2) return 11400 - mbps * 120
        return 9800 - mbps * 100
      }
      if (v.size >= 700 && v.size < 900) {
        return 12200 - Math.abs(mbps - 2.2) * 100
      }
      if (v.size > 1120 && v.size <= 2200) return 9000 - mbps * 120
      return 7000 + v.size - mbps * 80
    }
    pool.sort((a, b) => rankFastHdVariant(b) - rankFastHdVariant(a))

    for (const variant of pool.slice(0, 2)) {
      try {
        const subRes = await fetchWithTimeout(variant.url, 3600)
        if (!subRes.ok) continue
        const subText = await subRes.text()
        const mapMatch = /#EXT-X-MAP:[^\n]*URI="([^"]+\.mp4[^"]*)"/i.exec(subText)
        const segMatch = mapMatch ?? /^([^\s#]+\.mp4[^\s]*)$/im.exec(subText)
        if (!segMatch?.[1]) continue
        return new URL(segMatch[1], variant.url).href
      } catch {
        // try next variant
      }
    }
  } catch {
    // ignore
  }
  return null
}

/** Resilient CN HTML fallback if amp-api JWT is ever temporarily unavailable */
async function fallbackCnHtmlResolve(
  albumTitle: string,
  artist: string,
  refFpPromise: Promise<BitmapFingerprint | null>,
  cache: DiskCache
): Promise<{ mp4Url: string | null; reachable: boolean }> {
  try {
    const query = `${cleanAlbumTitle(albumTitle)} ${primaryArtist(artist)}`.trim()
    interface ItunesFallbackJson {
      results?: Array<{
        collectionId?: number
        collectionName?: string
        artistName?: string
        artworkUrl100?: string
      }>
    }
    const [rCn, rUs] = await Promise.all([
      fetchWithTimeout(
        `https://itunes.apple.com/search?term=${encodeURIComponent(query)}&entity=album&limit=6&country=cn`,
        3200
      )
        .then((r) => (r.ok ? (r.json() as Promise<ItunesFallbackJson>) : null))
        .catch(() => null),
      fetchWithTimeout(
        `https://itunes.apple.com/search?term=${encodeURIComponent(query)}&entity=album&limit=6&country=us`,
        3200
      )
        .then((r) => (r.ok ? (r.json() as Promise<ItunesFallbackJson>) : null))
        .catch(() => null)
    ])

    const raw = [...(rCn?.results ?? []), ...(rUs?.results ?? [])]
    const seen = new Set<number>()
    const scored: Array<{ id: number; score: number; coverUrl?: string }> = []
    for (const h of raw) {
      const id = Number(h?.collectionId)
      if (!id || seen.has(id)) continue
      seen.add(id)
      const m = isStrictMetadataMatch(albumTitle, artist, String(h.collectionName ?? ''), String(h.artistName ?? ''))
      if (!m.ok) continue
      scored.push({ id, score: m.score, coverUrl: h.artworkUrl100 })
    }
    scored.sort((a, b) => b.score - a.score)

    for (const cand of scored.slice(0, 3)) {
      // ALWAYS query /cn/album/{id} for SSR m3u8 (us/tw SSR strips m3u8 on CN IPs!)
      const res = await fetchWithTimeout(`https://music.apple.com/cn/album/${cand.id}`, 4500, {
        headers: { 'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8' }
      })
      if (!res.ok) continue
      const html = await res.text()
      const sqMatch =
        /"motion(?:Detail)?Square[^"]*"\s*:\s*\{[\s\S]{0,2400}?"video"\s*:\s*"(https?:[^"]+\.m3u8[^"]*)"/i.exec(
          html
        )
      const masterUrl = sqMatch?.[1]?.replace(/\\\//g, '/')
      if (!masterUrl) continue
      const [visualOk, mp4Url] = await Promise.all([
        coversVisuallyMatch(refFpPromise, cand.coverUrl, cand.score, cache),
        extractFastSquareMp4FromMasterM3u8(masterUrl)
      ])
      if (visualOk && mp4Url) return { mp4Url, reachable: true }
    }
    return { mp4Url: null, reachable: true }
  } catch {
    return { mp4Url: null, reachable: false }
  }
}

async function resolveFromApple(
  albumTitle: string,
  artist: string,
  albumHint: MotionCoverAlbumHint | undefined,
  cache: DiskCache
): Promise<{ mp4Url: string | null; reachable: boolean }> {
  const cleanTitle = cleanAlbumTitle(albumTitle)
  const mainArtist = primaryArtist(artist)
  const query = `${cleanTitle} ${mainArtist}`.trim()

  const refFpPromise = albumHint?.coverUrl
    ? computeCoverFingerprint(albumHint.coverUrl, cache)
    : Promise.resolve(null)

  const token = await getAppleMusicToken(cache)
  if (!token) {
    return fallbackCnHtmlResolve(albumTitle, artist, refFpPromise, cache)
  }

  try {
    const isCjk = hasNonLatinScript(`${albumTitle} ${artist}`)
    const storefronts: Array<'cn' | 'us' | 'tw' | 'hk' | 'jp'> = isCjk
      ? ['cn', 'tw', 'hk', 'us']
      : ['us', 'cn', 'hk', 'tw']

    // Stage 1 (~300-450ms): Direct amp-api search with extend=editorialVideo across 4 storefronts IN PARALLEL!
    const results = await Promise.all(storefronts.map((sf) => searchAmpAlbums(query, sf, token)))
    const allHits = results.flat()

    const pickBestVerified = async (hits: AmpAlbumHit[]): Promise<string | null> => {
      // Deduplicate by album ID, keeping whichever storefront entry HAS editorialVideo squareM3u8
      const byId = new Map<string, ScoredAmpHit>()
      for (const h of hits) {
        const m = isStrictMetadataMatch(albumTitle, artist, h.title, h.artist)
        if (!m.ok) continue
        const prev = byId.get(h.id)
        if (!prev || (!prev.squareM3u8 && h.squareM3u8) || (Boolean(prev.squareM3u8) === Boolean(h.squareM3u8) && m.score > prev.score)) {
          byId.set(h.id, { ...h, score: m.score })
        }
      }

      // Only candidates WITH 1:1 square editorialVideo can produce a motion cover; rank by highest match score!
      const withVideo = Array.from(byId.values())
        .filter((h) => Boolean(h.squareM3u8))
        .sort((a, b) => b.score - a.score)

      for (const cand of withVideo.slice(0, 3)) {
        const [visualOk, mp4Url] = await Promise.all([
          coversVisuallyMatch(refFpPromise, cand.coverUrl, cand.score, cache),
          extractFastSquareMp4FromMasterM3u8(cand.squareM3u8!)
        ])
        if (visualOk && mp4Url) return mp4Url
      }
      return null
    }

    const stage1Mp4 = await pickBestVerified(allHits)
    if (stage1Mp4) return { mp4Url: stage1Mp4, reachable: true }

    // Stage 2: Track-based lookup (separate from title-only album search so unrelated artists NEVER slip through)
    const songLookupTasks: Array<Promise<AmpAlbumHit[]>> = []
    const titleSearchTasks: Array<Promise<AmpAlbumHit[]>> = []
    if (albumHint?.trackTitle && albumHint.trackTitle.trim()) {
      songLookupTasks.push(
        lookupAmpAlbumBySong(albumHint.trackTitle, artist, 'us', token),
        lookupAmpAlbumBySong(albumHint.trackTitle, artist, 'cn', token),
        lookupAmpAlbumBySong(albumHint.trackTitle, artist, 'tw', token)
      )
    }
    if (cleanTitle.length >= 2 && cleanTitle !== query) {
      titleSearchTasks.push(
        searchAmpAlbums(cleanTitle, isCjk ? 'tw' : 'us', token),
        searchAmpAlbums(cleanTitle, 'cn', token)
      )
    }

    if (songLookupTasks.length > 0 || titleSearchTasks.length > 0) {
      const [songHitsNested, titleHitsNested] = await Promise.all([
        Promise.all(songLookupTasks),
        Promise.all(titleSearchTasks)
      ])
      const songHits = songHitsNested.flat()
      const titleHits = titleHitsNested.flat()

      const directMp4 = await pickBestVerified([...songHits, ...titleHits])
      if (directMp4) return { mp4Url: directMp4, reachable: true }

      // ONLY song-verified hits (already artist+track verified!) can bridge translated album titles,
      // and STILL must pass strict inner-artwork visual verification!
      const songLinkedWithVideo = songHits.filter(
        (h) =>
          Boolean(h.squareM3u8) &&
          (artistSimilarity(artist, h.artist) >= 0.72 || isPurelyOppositeScript(artist, h.artist))
      )
      for (const cand of songLinkedWithVideo.slice(0, 2)) {
        const [visualOk, mp4Url] = await Promise.all([
          coversVisuallyMatch(refFpPromise, cand.coverUrl, 0.75, cache),
          extractFastSquareMp4FromMasterM3u8(cand.squareM3u8!)
        ])
        if (visualOk && mp4Url) return { mp4Url, reachable: true }
      }
    }

    return { mp4Url: null, reachable: true }
  } catch {
    return { mp4Url: null, reachable: false }
  }
}

/* ============================================================================
   LOCAL SSD MP4 CACHE & APPLE-ONLY RESOLVER ENTRYPOINT
   ============================================================================ */

function stableMp4Hash(remoteMp4Url: string): string {
  return DiskCache.hashKey(remoteMp4Url.split('?')[0])
}

function backgroundCacheMotionMp4(
  remoteMp4Url: string,
  normKey: string,
  diskKey: string,
  cache: DiskCache
): void {
  const hash = stableMp4Hash(remoteMp4Url)
  const expectedFile = `${hash}.mp4`
  if (cache.getCoverPath(expectedFile)) {
    const updated: CachedMotionEntry = {
      remoteMp4Url,
      localFileName: expectedFile,
      fetchedAt: Date.now()
    }
    memCache.set(normKey, updated)
    try {
      cache.putLyric(diskKey, JSON.stringify(updated))
    } catch {
      // ignore
    }
    return
  }

  if (bgDownloading.has(hash)) return
  bgDownloading.add(hash)

  void (async () => {
    try {
      const res = await fetchWithTimeout(remoteMp4Url, 25000)
      if (!res.ok) return
      const contentLength = Number(res.headers.get('content-length') ?? 0)
      if (contentLength > MAX_LOCAL_MP4_BYTES) return
      const buf = Buffer.from(await res.arrayBuffer())
      if (buf.byteLength === 0 || buf.byteLength > MAX_LOCAL_MP4_BYTES) return

      const dims = readMp4Dimensions(buf)
      if (!isStrictSquareDims(dims)) {
        const rejected: CachedMotionEntry = {
          remoteMp4Url: null,
          localFileName: null,
          fetchedAt: Date.now()
        }
        memCache.set(normKey, rejected)
        cache.putLyric(diskKey, JSON.stringify(rejected))
        return
      }

      const savedName = cache.putCover(hash, buf, 'mp4')
      const updated: CachedMotionEntry = {
        remoteMp4Url,
        localFileName: savedName,
        fetchedAt: Date.now()
      }
      memCache.set(normKey, updated)
      cache.putLyric(diskKey, JSON.stringify(updated))
    } catch {
      // ignore background caching failures
    } finally {
      bgDownloading.delete(hash)
    }
  })()
}

function toPlayableUrl(entry: CachedMotionEntry, cache: DiskCache): string | null {
  if (!entry.remoteMp4Url) return null
  if (entry.localFileName && cache.getCoverPath(entry.localFileName)) {
    return `vinyl-local://cover/${encodeURIComponent(entry.localFileName)}`
  }
  return entry.remoteMp4Url
}

function isCacheEntryFresh(entry: CachedMotionEntry, now: number): boolean {
  if (!entry.remoteMp4Url) {
    return now - entry.fetchedAt < MISS_TTL_MS
  }
  return now - entry.fetchedAt < HIT_TTL_MS
}

/**
 * Resolves a verified, strictly 1:1 square Apple Music Motion Artwork (.mp4):
 * - Apple Music ONLY via direct `amp-api.music.apple.com` across CN / US / TW / HK storefronts (~350ms).
 * - Traditional/Simplified CJK normalization + song-based album lookup fallback for maximum hit rate.
 * - Calibrated visual verification + strict 1:1 square M3U8 & MP4 header check + local SSD cache.
 */
export async function resolveAppleMotionCover(
  albumTitle: string,
  artist: string,
  cache: DiskCache,
  albumHint?: MotionCoverAlbumHint
): Promise<string | null> {
  const cleanTitle = albumTitle.trim()
  const cleanArtist = artist.trim()
  if (!cleanTitle || /^(未知专辑|unknown album)$/i.test(cleanTitle)) return null

  const coverSig = albumHint?.coverUrl
    ? DiskCache.hashKey(toSmallThumbnailUrl(albumHint.coverUrl)).slice(0, 8)
    : 'nocov'
  const normKey = `${normalizeToken(cleanAlbumTitle(cleanTitle))}::${normalizeToken(primaryArtist(cleanArtist))}::${coverSig}`
  if (!normKey || normKey.startsWith('::::')) return null

  // v9 purges v8 mismatched covers (enforces multi-alias artist guard + inner-artwork visual check)
  const diskKey = `apple-motion-v9::${normKey}`
  const now = Date.now()

  const mem = memCache.get(normKey)
  if (mem && isCacheEntryFresh(mem, now)) {
    if (mem.remoteMp4Url && (!mem.localFileName || !cache.getCoverPath(mem.localFileName))) {
      backgroundCacheMotionMp4(mem.remoteMp4Url, normKey, diskKey, cache)
    }
    return toPlayableUrl(mem, cache)
  }

  const diskRaw = cache.getLyric(diskKey)
  if (diskRaw) {
    try {
      const parsed = JSON.parse(diskRaw) as CachedMotionEntry
      if (parsed && typeof parsed.fetchedAt === 'number' && isCacheEntryFresh(parsed, now)) {
        memCache.set(normKey, parsed)
        if (parsed.remoteMp4Url && (!parsed.localFileName || !cache.getCoverPath(parsed.localFileName))) {
          backgroundCacheMotionMp4(parsed.remoteMp4Url, normKey, diskKey, cache)
        }
        return toPlayableUrl(parsed, cache)
      }
    } catch {
      // ignore corrupted cache
    }
  }

  const existing = inflight.get(normKey)
  if (existing) return existing

  const task = (async (): Promise<string | null> => {
    const appleRes = await resolveFromApple(cleanTitle, cleanArtist, albumHint, cache)
    const remoteMp4Url = appleRes.mp4Url

    const hash = remoteMp4Url ? stableMp4Hash(remoteMp4Url) : ''
    const existingLocal =
      remoteMp4Url && cache.getCoverPath(`${hash}.mp4`) ? `${hash}.mp4` : null

    const entry: CachedMotionEntry = {
      remoteMp4Url,
      localFileName: existingLocal,
      fetchedAt: Date.now()
    }
    if (remoteMp4Url || appleRes.reachable) {
      memCache.set(normKey, entry)
      if (memCache.size > 96) {
        const oldest = memCache.keys().next().value
        if (oldest) memCache.delete(oldest)
      }
      try {
        cache.putLyric(diskKey, JSON.stringify(entry))
      } catch {
        // ignore
      }
    }

    if (remoteMp4Url && !existingLocal) {
      backgroundCacheMotionMp4(remoteMp4Url, normKey, diskKey, cache)
    }

    return toPlayableUrl(entry, cache)
  })()

  inflight.set(normKey, task)
  try {
    return await task
  } finally {
    inflight.delete(normKey)
  }
}
