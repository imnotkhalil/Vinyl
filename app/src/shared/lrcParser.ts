import type { LyricLine, LyricWord } from './types'

const TIME_TAG_RE = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g
const ENHANCED_WORD_TAG_RE = /<(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?>/g
const OFFSET_TAG_RE = /^\[offset:\s*([+-]?\d+)\s*\]$/i
const YRC_LINE_RE = /^\[(\d+),(\d+)\](.*)$/
const YRC_WORD_RE = /\((\d+),(\d+),\d+\)([^(]*)/g
const QRC_XML_CONTENT_RE = /LyricContent="([\s\S]*?)"\s*\/>/
const QRC_WORD_RE = /([\s\S]*?)\((\d+),(\d+)\)/g
const CJK_CHAR_RE = /[\u4e00-\u9fff]/g
const LETTER_OR_KANA_RE = /[A-Za-z\u3040-\u30ff\uac00-\ud7af]/g

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&apos;|&#39;/g, "'")
    .replace(/&quot;|&#34;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;|&#160;|&#32;/g, ' ')
}

function parseTimestamp(minStr: string, secStr: string, fracStr?: string): number {
  const mins = Number(minStr)
  const secs = Number(secStr)
  let frac = 0
  if (fracStr) {
    if (fracStr.length === 1) frac = Number(fracStr) / 10
    else if (fracStr.length === 2) frac = Number(fracStr) / 100
    else frac = Number(fracStr.slice(0, 3)) / 1000
  }
  return mins * 60 + secs + frac
}

function extractOffsetSec(raw: string): number {
  for (const line of raw.split(/\r?\n/)) {
    const m = OFFSET_TAG_RE.exec(line.trim())
    if (m) {
      const ms = Number(m[1])
      if (Number.isFinite(ms)) return ms / 1000
    }
  }
  return 0
}

function parseEnhancedWords(content: string, offsetSec: number): { text: string; words?: LyricWord[] } {
  ENHANCED_WORD_TAG_RE.lastIndex = 0
  if (!ENHANCED_WORD_TAG_RE.test(content)) {
    return { text: content }
  }
  ENHANCED_WORD_TAG_RE.lastIndex = 0
  const matches: Array<{ time: number; index: number; endIndex: number }> = []
  let m: RegExpExecArray | null
  while ((m = ENHANCED_WORD_TAG_RE.exec(content)) !== null) {
    matches.push({
      time: Math.max(0, parseTimestamp(m[1], m[2], m[3]) - offsetSec),
      index: m.index,
      endIndex: m.index + m[0].length
    })
  }
  if (matches.length === 0) return { text: content }

  const words: LyricWord[] = []
  let plain = ''
  for (let i = 0; i < matches.length; i++) {
    const segStart = matches[i].endIndex
    const segEnd = i + 1 < matches.length ? matches[i + 1].index : content.length
    const segText = decodeHtmlEntities(content.slice(segStart, segEnd))
    if (!segText) continue
    plain += segText
    const nextT = i + 1 < matches.length ? matches[i + 1].time : matches[i].time + 0.45
    words.push({
      time: matches[i].time,
      duration: Math.max(0.06, nextT - matches[i].time),
      text: segText
    })
  }

  return {
    text: plain.trim() || content.replace(ENHANCED_WORD_TAG_RE, '').trim(),
    words: words.length > 0 ? words : undefined
  }
}

export function isNonChineseLyrics(lines: LyricLine[]): boolean {
  if (lines.length === 0) return false
  let cjkCount = 0
  let foreignCount = 0
  for (const line of lines) {
    const clean = line.text.trim()
    // Ignore metadata credit lines like "词：xxx" / "曲：xxx"
    if (/^(作词|作曲|词|曲|编曲|制作人|混音|吉他|和声)\s*[:：]/.test(clean)) continue
    cjkCount += (clean.match(CJK_CHAR_RE) ?? []).length
    foreignCount += (clean.match(LETTER_OR_KANA_RE) ?? []).length
  }
  const total = cjkCount + foreignCount
  if (total < 12) return false
  return foreignCount > cjkCount * 2.5
}

function attachTranslations(lines: LyricLine[], translationRaw?: string): void {
  if (!translationRaw || !translationRaw.trim() || lines.length === 0) return
  const transOffset = extractOffsetSec(translationRaw)
  const transEntries: Array<{ time: number; text: string }> = []

  for (const rawLine of translationRaw.split(/\r?\n/)) {
    const trimmed = rawLine.trim()
    if (!trimmed || trimmed.startsWith('{')) continue
    TIME_TAG_RE.lastIndex = 0
    const times: number[] = []
    let match: RegExpExecArray | null
    while ((match = TIME_TAG_RE.exec(trimmed)) !== null) {
      times.push(Math.max(0, parseTimestamp(match[1], match[2], match[3]) - transOffset))
    }
    if (times.length === 0) continue
    const content = decodeHtmlEntities(trimmed.replace(TIME_TAG_RE, '').trim())
    if (!content || /^\/+$/.test(content)) continue
    for (const time of times) {
      transEntries.push({ time, text: content })
    }
  }
  if (transEntries.length === 0) return

  for (const line of lines) {
    let best: { time: number; text: string } | null = null
    let bestDiff = 0.65
    for (const t of transEntries) {
      const diff = Math.abs(t.time - line.time)
      if (diff <= bestDiff) {
        bestDiff = diff
        best = t
      }
    }
    if (best && best.text !== line.text) {
      line.translation = best.text
    }
  }
}

/**
 * Parses NetEase verbatim word-by-word YRC format:
 * `[lineStartMs,lineDurMs](wordStartMs,wordDurMs,0)text...`
 */
export function parseYrc(raw: string, translationRaw?: string): LyricLine[] {
  if (!raw || !raw.trim()) return []
  const lines: LyricLine[] = []

  for (const rawLine of raw.split(/\r?\n/)) {
    const trimmed = rawLine.trim()
    if (!trimmed || trimmed.startsWith('{')) continue
    const lineMatch = YRC_LINE_RE.exec(trimmed)
    if (!lineMatch) continue

    const lineStartMs = Number(lineMatch[1])
    const lineDurMs = Number(lineMatch[2])
    const body = lineMatch[3] ?? ''
    if (!Number.isFinite(lineStartMs) || !Number.isFinite(lineDurMs)) continue

    YRC_WORD_RE.lastIndex = 0
    const words: LyricWord[] = []
    let fullText = ''
    let wm: RegExpExecArray | null
    while ((wm = YRC_WORD_RE.exec(body)) !== null) {
      const wStart = Number(wm[1]) / 1000
      const wDur = Math.max(0.03, Number(wm[2]) / 1000)
      const wText = decodeHtmlEntities(wm[3] ?? '')
      if (!wText) continue
      fullText += wText
      words.push({ time: wStart, duration: wDur, text: wText })
    }

    const cleanText = fullText.trim()
    if (!cleanText) continue

    const time = Math.max(0, lineStartMs / 1000)
    const endTime = lineDurMs > 0 ? time + lineDurMs / 1000 : undefined
    lines.push({
      time,
      endTime,
      text: cleanText,
      words: words.length > 0 ? words : undefined
    })
  }

  lines.sort((a, b) => a.time - b.time)
  attachTranslations(lines, translationRaw)
  return lines
}

/**
 * Parses QQ Music verbatim word-by-word QRC format (XML or raw body):
 * `[lineStartMs,lineDurMs]字(wordStartMs,wordDurMs)...`
 */
export function parseQrc(rawXmlOrBody: string, translationRaw?: string): LyricLine[] {
  if (!rawXmlOrBody || !rawXmlOrBody.trim()) return []

  const xmlMatch = QRC_XML_CONTENT_RE.exec(rawXmlOrBody)
  const content = xmlMatch ? decodeHtmlEntities(xmlMatch[1]) : rawXmlOrBody
  const offsetSec = extractOffsetSec(content)
  const lines: LyricLine[] = []

  for (const rawLine of content.split(/\r?\n/)) {
    const trimmed = rawLine.trim()
    if (!trimmed) continue
    const lineMatch = YRC_LINE_RE.exec(trimmed)
    if (!lineMatch) continue

    const lineStartMs = Number(lineMatch[1])
    const lineDurMs = Number(lineMatch[2])
    const body = lineMatch[3] ?? ''
    if (!Number.isFinite(lineStartMs) || !Number.isFinite(lineDurMs)) continue

    QRC_WORD_RE.lastIndex = 0
    const words: LyricWord[] = []
    let fullText = ''
    let wm: RegExpExecArray | null
    while ((wm = QRC_WORD_RE.exec(body)) !== null) {
      const wText = decodeHtmlEntities(wm[1] ?? '')
      const wStart = Math.max(0, Number(wm[2]) / 1000 - offsetSec)
      const wDur = Math.max(0.03, Number(wm[3]) / 1000)
      if (!wText) continue
      fullText += wText
      words.push({ time: wStart, duration: wDur, text: wText })
    }

    const cleanText = fullText.trim()
    if (!cleanText) continue

    const time = Math.max(0, lineStartMs / 1000 - offsetSec)
    const endTime = lineDurMs > 0 ? time + lineDurMs / 1000 : undefined
    lines.push({
      time,
      endTime,
      text: cleanText,
      words: words.length > 0 ? words : undefined
    })
  }

  lines.sort((a, b) => a.time - b.time)
  attachTranslations(lines, translationRaw)
  return lines
}

export function parseLrc(raw: string, translationRaw?: string): LyricLine[] {
  if (!raw || !raw.trim()) return []

  const mainOffsetSec = extractOffsetSec(raw)
  const mainEntries: Array<{ time: number; text: string; words?: LyricWord[] }> = []
  const blankStops: number[] = []

  for (const rawLine of raw.split(/\r?\n/)) {
    const trimmed = rawLine.trim()
    if (!trimmed || trimmed.startsWith('{')) continue
    TIME_TAG_RE.lastIndex = 0
    const times: number[] = []
    let match: RegExpExecArray | null
    while ((match = TIME_TAG_RE.exec(trimmed)) !== null) {
      // Standard LRC [offset:+ms] shifts timestamps earlier (subtract offsetSec)
      times.push(Math.max(0, parseTimestamp(match[1], match[2], match[3]) - mainOffsetSec))
    }
    if (times.length === 0) continue

    const rawContent = trimmed.replace(TIME_TAG_RE, '').trim()
    if (!rawContent) {
      for (const t of times) blankStops.push(t)
      continue
    }

    const parsed = parseEnhancedWords(decodeHtmlEntities(rawContent), mainOffsetSec)
    if (!parsed.text) continue
    for (const time of times) {
      mainEntries.push({ time, text: parsed.text, words: parsed.words })
    }
  }

  if (mainEntries.length === 0) return []
  mainEntries.sort((a, b) => a.time - b.time)
  blankStops.sort((a, b) => a - b)

  const result: LyricLine[] = mainEntries.map((entry) => {
    const line: LyricLine = { time: entry.time, text: entry.text }
    if (entry.words) line.words = entry.words
    return line
  })

  // Merge duplicate timestamps if second entry looks like inline bilingual line
  const merged: LyricLine[] = []
  for (const item of result) {
    const prev = merged[merged.length - 1]
    if (prev && Math.abs(prev.time - item.time) < 0.05 && !prev.translation && prev.text !== item.text) {
      prev.translation = item.text
    } else {
      merged.push(item)
    }
  }

  // Apply explicit blank-line vocal stop markers as endTime (prevents sweeping across instrumental breaks)
  if (blankStops.length > 0) {
    let stopPtr = 0
    for (let i = 0; i < merged.length; i++) {
      const curTime = merged[i].time
      const nextTime = i + 1 < merged.length ? merged[i + 1].time : Infinity
      while (stopPtr < blankStops.length && blankStops[stopPtr] <= curTime + 0.15) {
        stopPtr++
      }
      if (stopPtr < blankStops.length && blankStops[stopPtr] < nextTime - 0.05) {
        merged[i].endTime = blankStops[stopPtr]
      }
    }
  }

  attachTranslations(merged, translationRaw)
  return merged
}

/** Computes realistic vocal end timestamp for karaoke sweep when explicit endTime is absent */
export function getLineVocalEndTime(lines: LyricLine[], idx: number, trackDuration: number): number {
  const line = lines[idx]
  if (!line) return 0
  if (line.words && line.words.length > 0) {
    const last = line.words[line.words.length - 1]
    return Math.max(line.time + 0.2, last.time + last.duration)
  }
  if (line.endTime && line.endTime > line.time + 0.12) {
    return line.endTime
  }
  const nextTime =
    idx + 1 < lines.length ? lines[idx + 1].time : Math.max(trackDuration, line.time + 4.2)
  const rawSpan = Math.max(0.45, nextTime - line.time)

  // Bound plain line-level LRC sweep to realistic vocal singing cadence so lines never lag behind during breaths/fills
  const nonSpaceLen = line.text.replace(/\s+/g, '').length
  const isLatin = (line.text.match(/[A-Za-z]/g)?.length ?? 0) > nonSpaceLen * 0.5
  const estVocal = isLatin
    ? Math.max(1.5, line.text.trim().split(/\s+/).length * 0.4 + 0.45)
    : Math.max(1.5, nonSpaceLen * 0.3 + 0.45)
  const cappedSpan = rawSpan > estVocal * 1.25 ? Math.min(rawSpan * 0.9, estVocal * 1.16) : rawSpan * 0.94
  return line.time + Math.max(0.45, cappedSpan)
}

export function findActiveLyricIndex(lines: LyricLine[], currentTime: number): number {
  if (lines.length === 0) return -1
  // +0.11s perceptual lead compensates for frame paint + blur/focus transition so lyrics arrive right on vocal onset
  const leadTime = currentTime + 0.11
  if (leadTime < lines[0].time) return -1

  let lo = 0
  let hi = lines.length - 1
  let ans = 0
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (lines[mid].time <= leadTime) {
      ans = mid
      lo = mid + 1
    } else {
      hi = mid - 1
    }
  }
  return ans
}
