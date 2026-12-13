import { isNonChineseLyrics } from '../../shared/lrcParser'
import type { LyricLine, LyricResult, Track } from '../../shared/types'
import type { DiskCache } from '../storage/diskCache'

const CREDIT_LINE_RE = /^(作词|作曲|词|曲|编曲|制作人|混音|母带|和声|吉他|贝斯|鼓)\s*[:：]/

async function translateBatchToZh(texts: string[]): Promise<string[] | null> {
  if (texts.length === 0) return []
  const joined = texts.join('\n')
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 5000)

  try {
    const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=zh-CN&dt=t&q=${encodeURIComponent(joined)}`
    const res = await fetch(url, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36'
      },
      signal: controller.signal
    })
    clearTimeout(timer)
    if (!res.ok) return null

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const data = (await res.json()) as any
    if (!Array.isArray(data?.[0])) return null
    const fullTranslated = data[0].map((seg: [string]) => seg?.[0] ?? '').join('')
    const split = fullTranslated.split('\n').map((s: string) => s.trim())
    if (split.length === texts.length) {
      return split
    }
    return null
  } catch {
    clearTimeout(timer)
    return null
  }
}

/**
 * Enriches non-Chinese lyric tracks with Simplified Chinese translations when the music platform
 * did not supply an official bilingual translation track, and caches the result locally.
 */
export async function ensureBilingualLyrics(
  track: Track,
  result: LyricResult,
  cache: DiskCache,
  cacheOnly = false
): Promise<LyricResult> {
  const lines = result.lines
  if (lines.length === 0) return result

  const alreadyTranslated = lines.filter((l) => Boolean(l.translation?.trim())).length
  if (alreadyTranslated >= Math.max(3, Math.floor(lines.length * 0.25))) {
    return result
  }

  if (!isNonChineseLyrics(lines)) {
    return result
  }

  const transCacheKey = `trans-zh::${track.source}::${track.id}`
  const cachedJson = cache.getLyric(transCacheKey)
  if (cachedJson) {
    try {
      const cachedMap = JSON.parse(cachedJson) as Record<string, string>
      const enriched: LyricLine[] = lines.map((line) => ({
        ...line,
        translation: line.translation || cachedMap[line.text] || undefined
      }))
      return { ...result, lines: enriched }
    } catch {
      // regenerate below
    }
  }

  // Deduplicate unique translatable lines to minimize requests & preserve choruses cleanly
  const uniqueTexts: string[] = []
  const seen = new Set<string>()
  for (const line of lines) {
    const txt = line.text.trim()
    if (!txt || line.translation || CREDIT_LINE_RE.test(txt)) continue
    if (!seen.has(txt)) {
      seen.add(txt)
      uniqueTexts.push(txt)
    }
  }

  if (uniqueTexts.length === 0 || cacheOnly) return result

  const translatedMap: Record<string, string> = {}
  const CHUNK_SIZE = 28
  const chunks: string[][] = []
  for (let i = 0; i < uniqueTexts.length; i += CHUNK_SIZE) {
    chunks.push(uniqueTexts.slice(i, i + CHUNK_SIZE))
  }
  const chunkResults = await Promise.all(chunks.map((chunk) => translateBatchToZh(chunk)))
  for (let c = 0; c < chunks.length; c++) {
    const chunk = chunks[c]
    const translated = chunkResults[c]
    if (!translated) continue
    for (let j = 0; j < chunk.length; j++) {
      const orig = chunk[j]
      const zh = translated[j]
      if (zh && zh !== orig) {
        translatedMap[orig] = zh
      }
    }
  }

  if (Object.keys(translatedMap).length === 0) {
    return result
  }

  cache.putLyric(transCacheKey, JSON.stringify(translatedMap))
  const enriched: LyricLine[] = lines.map((line) => ({
    ...line,
    translation: line.translation || translatedMap[line.text.trim()] || undefined
  }))
  return { ...result, lines: enriched }
}
