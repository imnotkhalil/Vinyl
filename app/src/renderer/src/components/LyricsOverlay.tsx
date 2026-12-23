import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  findActiveLyricIndex,
  getLineVocalEndTime,
  isNonChineseLyrics
} from '../../../shared/lrcParser'
import type { LyricLine, Track } from '../../../shared/types'
import { getExactLyricClock, useAppStore } from '../store/useAppStore'
import { formatDuration } from '../utils/formatTime'
import { isWindowBackgrounded, subscribeWindowVisibility } from '../utils/windowVisibility'

interface LyricsOverlayProps {
  lines: LyricLine[]
  currentTime: number
  duration: number
  isPlaying: boolean
  isDarkText: boolean
  active: boolean
  showTranslation: boolean
  onToggleTranslation: () => void
  onSeek: (timeSec: number) => void
  onClose: () => void
}

export interface KaraokeToken {
  text: string
  isSpace: boolean
  start: number
  end: number
}

const HAS_LATIN_WORD_RE = /[A-Za-z0-9]/

/** Splits a lyric line into sequential tokens with proportional [0..1] progress slices so multi-line English wraps sweep strictly one line at a time */
export function buildKaraokeTokens(text: string): KaraokeToken[] {
  const rawParts = HAS_LATIN_WORD_RE.test(text)
    ? text.match(/(\s+|[^\s]+)/g) ?? [text]
    : Array.from(text)

  const totalWeight = rawParts.reduce(
    (acc, part) => acc + (/^\s+$/.test(part) ? 0.35 : Math.max(1, part.length)),
    0
  )
  if (totalWeight <= 0) return []

  let cursor = 0
  return rawParts.map((part) => {
    const isSpace = /^\s+$/.test(part)
    const weight = isSpace ? 0.35 : Math.max(1, part.length)
    const start = cursor / totalWeight
    cursor += weight
    const end = cursor / totalWeight
    return { text: part, isSpace, start, end }
  })
}

/**
 * Renders an active lyric line with millisecond-exact verbatim word timing (NetEase YRC / Enhanced LRC)
 * when available, or proportional vocal-window karaoke sweep for line-level LRC.
 */
export function renderKaraokeLine(
  line: LyricLine,
  smoothTime: number,
  lineEndTime: number,
  litTextColor: string,
  dimTextColor: string,
  fallbackTokens?: KaraokeToken[]
): React.ReactNode {
  // +0.07s perceptual visual-attack alignment so illumination lands right on vocal syllable onset
  const visualTime = smoothTime + 0.07

  if (line.words && line.words.length > 0) {
    return line.words.map((w, wIdx) => {
      if (/^\s+$/.test(w.text)) {
        return <React.Fragment key={wIdx}>{w.text}</React.Fragment>
      }
      // Lift leading/trailing spaces outside the inline-block span so CSS whitespace collapsing never merges English words
      const leadSpace = /^\s+/.exec(w.text)?.[0] ?? ''
      const trailSpace = /\s+$/.exec(w.text)?.[0] ?? ''
      const core = w.text.slice(leadSpace.length, w.text.length - trailSpace.length)
      if (!core) {
        return <React.Fragment key={wIdx}>{w.text}</React.Fragment>
      }
      const dur = Math.max(0.04, w.duration)
      const localRatio = Math.max(0, Math.min(1, (visualTime - w.time) / dur))
      const edgeStart = (localRatio * 116 - 16).toFixed(1)
      const edgeEnd = (localRatio * 116).toFixed(1)
      return (
        <React.Fragment key={wIdx}>
          {leadSpace}
          <span
            className="karaoke-word"
            style={{
              backgroundImage: `linear-gradient(90deg, ${litTextColor} 0%, ${litTextColor} ${edgeStart}%, ${dimTextColor} ${edgeEnd}%, ${dimTextColor} 100%)`
            }}
          >
            {core}
          </span>
          {trailSpace}
        </React.Fragment>
      )
    })
  }

  const tokens = fallbackTokens ?? buildKaraokeTokens(line.text)
  const lineDur = Math.max(0.4, lineEndTime - line.time)
  const prog = Math.max(0, Math.min(1, (visualTime - line.time) / lineDur))

  return tokens.map((tok, tIdx) => {
    if (tok.isSpace) return <React.Fragment key={tIdx}>{tok.text}</React.Fragment>
    const localRatio = Math.max(
      0,
      Math.min(1, (prog - tok.start) / Math.max(0.001, tok.end - tok.start))
    )
    const edgeStart = (localRatio * 116 - 16).toFixed(1)
    const edgeEnd = (localRatio * 116).toFixed(1)
    return (
      <span
        key={tIdx}
        className="karaoke-word"
        style={{
          backgroundImage: `linear-gradient(90deg, ${litTextColor} 0%, ${litTextColor} ${edgeStart}%, ${dimTextColor} ${edgeEnd}%, ${dimTextColor} 100%)`
        }}
      >
        {tok.text}
      </span>
    )
  })
}

/**
 * Hardware-locked real-time lyric clock:
 * Polls HTMLAudioElement.currentTime directly on an unbroken rAF loop (zero tear-down stutter),
 * accounts for output latency + preview/user offsets, and freezes immediately during buffering/switching.
 */
export function useMonotonicPlaybackTime(
  currentTime: number,
  isPlaying: boolean,
  active: boolean
): number {
  const lyricOffsetSec = useAppStore((s) => s.lyricOffsetSec)
  const streamOffsetSec = useAppStore((s) => s.streamOffsetSec)

  const fallbackTimeRef = useRef(currentTime)
  fallbackTimeRef.current = currentTime

  const [smoothTime, setSmoothTime] = useState(() => getExactLyricClock(currentTime).time)
  const anchorRef = useRef({
    rawTime: getExactLyricClock(currentTime).time,
    rawWall: performance.now(),
    emitted: getExactLyricClock(currentTime).time
  })

  // Immediate snap on pause, seek, track switch, or manual offset nudge
  useEffect(() => {
    const clk = getExactLyricClock(currentTime)
    const now = performance.now()
    if (!isPlaying || clk.paused || clk.buffering || Math.abs(clk.time - anchorRef.current.emitted) > 0.12) {
      anchorRef.current = { rawTime: clk.time, rawWall: now, emitted: clk.time }
      setSmoothTime(clk.time)
    }
  }, [currentTime, isPlaying, lyricOffsetSec, streamOffsetSec])

  useEffect(() => {
    if (!active || !isPlaying) return
    let rafId = 0
    let lastEmitTs = 0
    let backgrounded = isWindowBackgrounded()

    const stopLoop = () => {
      if (rafId) {
        cancelAnimationFrame(rafId)
        rafId = 0
      }
    }

    const tick = (now: number) => {
      rafId = 0
      if (backgrounded) return

      // Throttle React state re-renders to ~30Hz (33ms): smooth karaoke sweeps with 75% lower React CPU!
      if (lastEmitTs > 0 && now - lastEmitTs < 32) {
        rafId = requestAnimationFrame(tick)
        return
      }
      lastEmitTs = now

      const clk = getExactLyricClock(fallbackTimeRef.current)
      const a = anchorRef.current

      if (clk.paused || clk.buffering) {
        if (Math.abs(clk.time - a.emitted) > 0.004) {
          a.rawTime = clk.time
          a.rawWall = now
          a.emitted = clk.time
          setSmoothTime(clk.time)
        }
        rafId = requestAnimationFrame(tick)
        return
      }

      if (Math.abs(clk.time - a.rawTime) > 0.0005) {
        a.rawTime = clk.time
        a.rawWall = now
      }

      // Tight 32ms micro-interpolation between Chromium's ~10ms audio render quantums (zero runaway drift!)
      const sinceRaw = Math.max(0, (now - a.rawWall) / 1000)
      const target = clk.live
        ? a.rawTime + (sinceRaw < 0.055 ? Math.min(0.032, sinceRaw) : 0)
        : a.rawTime + Math.min(0.25, sinceRaw)

      const next =
        target < a.emitted - 0.015 || target > a.emitted + 0.08
          ? target
          : Math.max(a.emitted, target)

      if (Math.abs(next - a.emitted) > 0.008) {
        a.emitted = next
        setSmoothTime(next)
      }
      rafId = requestAnimationFrame(tick)
    }

    const startLoop = () => {
      if (rafId || backgrounded) return
      lastEmitTs = 0
      rafId = requestAnimationFrame(tick)
    }

    const unsubVis = subscribeWindowVisibility((hidden) => {
      backgrounded = hidden
      if (hidden) stopLoop()
      else startLoop()
    })

    startLoop()
    return () => {
      stopLoop()
      unsubVis()
    }
  }, [active, isPlaying])

  return smoothTime
}

interface StageLyricsRibbonProps {
  lines: LyricLine[]
  currentTime: number
  duration: number
  isPlaying: boolean
  showTranslation: boolean
  dockExpanded?: boolean
  onClick?: () => void
}

/** Compact synchronized karaoke ribbon displayed beneath the turntable sleeve & vinyl disc (pure white + auto-lifts on dock hover) */
export const StageLyricsRibbon: React.FC<StageLyricsRibbonProps> = ({
  lines,
  currentTime,
  duration,
  isPlaying,
  showTranslation,
  dockExpanded = false,
  onClick
}) => {
  const smoothTime = useMonotonicPlaybackTime(currentTime, isPlaying, lines.length > 0)
  const activeIdx = useMemo(() => findActiveLyricIndex(lines, smoothTime), [lines, smoothTime])
  const activeLine = activeIdx >= 0 ? lines[activeIdx] : lines[0]

  const tokens = useMemo(
    () => (activeLine && !activeLine.words?.length ? buildKaraokeTokens(activeLine.text) : []),
    [activeLine]
  )

  if (!activeLine) return null

  const lineEndTime =
    activeIdx >= 0
      ? getLineVocalEndTime(lines, activeIdx, duration)
      : activeLine.time + 4.5

  const litTextColor = '#ffffff'
  const dimTextColor = 'rgba(255, 255, 255, 0.42)'

  const content = (
    <div key={`${activeLine.time}-${activeIdx}`} className="stage-lyrics-line-wrap">
      <div className="stage-lyrics-main apple-lyric-main karaoke-lit">
        {activeIdx >= 0
          ? renderKaraokeLine(
              activeLine,
              smoothTime,
              lineEndTime,
              litTextColor,
              dimTextColor,
              tokens
            )
          : <span style={{ color: dimTextColor }}>{activeLine.text}</span>}
      </div>
      {showTranslation && activeLine.translation && (
        <div className="stage-lyrics-trans">{activeLine.translation}</div>
      )}
    </div>
  )

  if (!onClick) {
    return (
      <div className={`stage-lyrics-ribbon is-static ${dockExpanded ? 'dock-lifted' : ''}`}>
        {content}
      </div>
    )
  }

  return (
    <button
      className={`stage-lyrics-ribbon ${dockExpanded ? 'dock-lifted' : ''}`}
      onClick={onClick}
      type="button"
      title="点击展开完整滚动歌词"
    >
      {content}
    </button>
  )
}

interface SplitLyricsPanelProps {
  track: Track | null
  lines: LyricLine[]
  currentTime: number
  duration: number
  isPlaying: boolean
  showTranslation: boolean
  active: boolean
  offsetX?: number
  fontScale?: number
  onOffsetXChange?: (nextX: number, commit?: boolean) => void
  onSeek: (timeSec: number) => void
}

const SPLIT_LYRICS_OFFSET_LIMIT = 220

/**
 * Split-screen Editorial Scrolling Lyrics Stage (revealed on the right when clicking the bottom lyrics):
 * - Song title + artist header
 * - Optical depth-of-field blur on surrounding lines
 * - Staggered elastic drag-lag cascade when lines advance ("拖动效果")
 * - Mouse-wheel & vertical pointer-drag scrolling with direct click-any-line seek
 * - Direct horizontal pointer-drag anywhere on the lyrics column to reposition horizontally
 */
export const SplitLyricsPanel: React.FC<SplitLyricsPanelProps> = ({
  track,
  lines,
  currentTime,
  duration,
  isPlaying,
  showTranslation,
  active,
  offsetX = 0,
  fontScale = 1,
  onOffsetXChange,
  onSeek
}) => {
  const smoothTime = useMonotonicPlaybackTime(currentTime, isPlaying, active && lines.length > 0)
  const activeIdx = useMemo(() => findActiveLyricIndex(lines, smoothTime), [lines, smoothTime])
  const resolvedIdx = activeIdx >= 0 ? activeIdx : 0

  const viewportRef = useRef<HTMLDivElement | null>(null)
  const lineRefs = useRef<Array<HTMLButtonElement | null>>([])

  const safeFontScale = Math.max(0.75, Math.min(1.35, Number(fontScale) || 1))
  const prevFontScaleRef = useRef(safeFontScale)
  const fontJustChanged = prevFontScaleRef.current !== safeFontScale
  const [isResizingFont, setIsResizingFont] = useState(false)
  const fontResizeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const [autoOffsetY, setAutoOffsetY] = useState(0)
  const [reelAnimated, setReelAnimated] = useState(false)
  const [hoveringPanel, setHoveringPanel] = useState(false)
  const [draggingX, setDraggingX] = useState(false)
  const [showEmptyHint, setShowEmptyHint] = useState(false)

  // Manual wheel / pointer-drag browsing state (auto-returns to active lyric after 3.2s idle)
  const [manualScrollY, setManualScrollY] = useState<number | null>(null)
  const [browseFocusIdx, setBrowseFocusIdx] = useState<number | null>(null)
  const manualScrollYRef = useRef<number | null>(null)
  const returnTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const suppressClickUntilRef = useRef(0)
  const latestOffsetXRef = useRef(offsetX)
  latestOffsetXRef.current = offsetX
  const dragRef = useRef({
    down: false,
    pointerId: -1,
    startX: 0,
    startY: 0,
    startOffsetY: 0,
    startOffsetX: 0,
    allowVertical: true,
    axis: null as 'x' | 'y' | null,
    captured: false
  })

  const clearManualBrowse = useCallback(() => {
    if (returnTimerRef.current) {
      clearTimeout(returnTimerRef.current)
      returnTimerRef.current = null
    }
    manualScrollYRef.current = null
    setManualScrollY(null)
    setBrowseFocusIdx(null)
  }, [])

  useEffect(() => {
    return () => {
      if (returnTimerRef.current) clearTimeout(returnTimerRef.current)
      if (fontResizeTimerRef.current) clearTimeout(fontResizeTimerRef.current)
    }
  }, [])

  // Reset browse & disable initial jump animation when switching tracks or opening panel
  useEffect(() => {
    clearManualBrowse()
    setReelAnimated(false)
  }, [track?.id, active, clearManualBrowse])

  // Grace delay before showing "暂无歌词" while next track's lyrics are fetching
  useEffect(() => {
    if (!active || lines.length > 0) {
      setShowEmptyHint(false)
      return
    }
    const timer = setTimeout(() => setShowEmptyHint(true), 700)
    return () => clearTimeout(timer)
  }, [active, lines.length, track?.id])

  const computeCenterOffsetForIdx = useCallback((idx: number): number | null => {
    const vp = viewportRef.current
    const el = lineRefs.current[idx]
    if (!vp || !el) return null
    const vpH = vp.clientHeight
    if (vpH <= 0) return null
    const center = el.offsetTop + el.offsetHeight / 2
    const firstEl = lineRefs.current[0]
    // Keep initial lines cleanly tucked near the song header (like reference), never pushing line 0 halfway down
    const maxTopY = firstEl ? Math.max(12, 18 - firstEl.offsetTop) : 18
    return Math.min(maxTopY, vpH * 0.42 - center)
  }, [])

  useLayoutEffect(() => {
    if (!active || lines.length === 0) return
    if (prevFontScaleRef.current !== safeFontScale) {
      prevFontScaleRef.current = safeFontScale
      setIsResizingFont(true)
      if (fontResizeTimerRef.current) clearTimeout(fontResizeTimerRef.current)
      fontResizeTimerRef.current = setTimeout(() => {
        setIsResizingFont(false)
        fontResizeTimerRef.current = null
      }, 140)
    }
    const nextY = computeCenterOffsetForIdx(resolvedIdx)
    if (nextY === null) return
    setAutoOffsetY(nextY)
    if (!reelAnimated) {
      const id = requestAnimationFrame(() => setReelAnimated(true))
      return () => cancelAnimationFrame(id)
    }
    return undefined
  }, [
    active,
    resolvedIdx,
    lines.length,
    showTranslation,
    safeFontScale,
    computeCenterOffsetForIdx,
    reelAnimated
  ])

  useEffect(() => {
    if (!active) return
    const onResize = () => {
      const nextY = computeCenterOffsetForIdx(resolvedIdx)
      if (nextY !== null) setAutoOffsetY(nextY)
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [active, resolvedIdx, computeCenterOffsetForIdx])

  const updateManualOffset = useCallback(
    (rawNextY: number) => {
      const vp = viewportRef.current
      const firstEl = lineRefs.current[0]
      const lastEl = lineRefs.current[lines.length - 1]
      if (!vp || !firstEl || !lastEl) return
      const vpCenter = vp.clientHeight * 0.42
      const maxY = Math.max(18 - firstEl.offsetTop, vpCenter - (firstEl.offsetTop + firstEl.offsetHeight / 2))
      const minY = vpCenter - (lastEl.offsetTop + lastEl.offsetHeight / 2)
      const clampedY = Math.max(minY, Math.min(maxY, rawNextY))

      manualScrollYRef.current = clampedY
      setManualScrollY(clampedY)

      // Determine line closest to center seek crosshair
      let bestIdx = resolvedIdx
      let bestDist = Infinity
      for (let i = 0; i < lines.length; i += 1) {
        const el = lineRefs.current[i]
        if (!el) continue
        const centerY = el.offsetTop + el.offsetHeight / 2 + clampedY
        const dist = Math.abs(centerY - vpCenter)
        if (dist < bestDist) {
          bestDist = dist
          bestIdx = i
        }
      }
      setBrowseFocusIdx(bestIdx)

      if (returnTimerRef.current) clearTimeout(returnTimerRef.current)
      returnTimerRef.current = setTimeout(() => {
        manualScrollYRef.current = null
        setManualScrollY(null)
        setBrowseFocusIdx(null)
        returnTimerRef.current = null
      }, 3200)
    },
    [lines.length, resolvedIdx]
  )

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (!active || lines.length <= 1) return
    e.stopPropagation()
    const baseY = manualScrollYRef.current ?? autoOffsetY
    const delta = e.deltaMode === 1 ? e.deltaY * 32 : e.deltaY
    updateManualOffset(baseY - delta * 0.85)
  }

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!active || e.button !== 0) return
    e.stopPropagation()
    const inViewport = Boolean(viewportRef.current?.contains(e.target as Node))
    dragRef.current = {
      down: true,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      startOffsetY: manualScrollYRef.current ?? autoOffsetY,
      startOffsetX: latestOffsetXRef.current,
      allowVertical: inViewport && lines.length > 1,
      axis: null,
      captured: false
    }
  }

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current
    if (!d.down || e.pointerId !== d.pointerId) return
    const dx = e.clientX - d.startX
    const dy = e.clientY - d.startY

    if (!d.axis) {
      const dist = Math.hypot(dx, dy)
      if (dist <= 7) return
      if (!d.allowVertical || Math.abs(dx) > Math.abs(dy) * 1.15) {
        d.axis = 'x'
        setDraggingX(true)
      } else {
        d.axis = 'y'
      }
      if (!d.captured) {
        try {
          e.currentTarget.setPointerCapture(e.pointerId)
          d.captured = true
        } catch {
          // ignore
        }
      }
    }

    if (d.axis === 'x') {
      const clampedX = Math.max(
        -SPLIT_LYRICS_OFFSET_LIMIT,
        Math.min(SPLIT_LYRICS_OFFSET_LIMIT, Math.round(d.startOffsetX + dx))
      )
      latestOffsetXRef.current = clampedX
      onOffsetXChange?.(clampedX, false)
    } else if (d.axis === 'y') {
      updateManualOffset(d.startOffsetY + dy)
    }
  }

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current
    if (!d.down || e.pointerId !== d.pointerId) return
    d.down = false
    if (d.captured) {
      d.captured = false
      try {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId)
        }
      } catch {
        // ignore
      }
    }
    if (d.axis === 'x') {
      setDraggingX(false)
      const snappedX = Math.abs(latestOffsetXRef.current) <= 6 ? 0 : latestOffsetXRef.current
      latestOffsetXRef.current = snappedX
      onOffsetXChange?.(snappedX, true)
      suppressClickUntilRef.current = performance.now() + 80
    } else if (d.axis === 'y') {
      suppressClickUntilRef.current = performance.now() + 80
    }
    d.axis = null
  }

  const isBrowsing = manualScrollY !== null
  const displayOffsetY = manualScrollY ?? autoOffsetY
  const focusCenterIdx = browseFocusIdx ?? resolvedIdx

  const activeLine = lines[resolvedIdx]
  const fallbackTokens = useMemo(
    () => (activeLine && !activeLine.words?.length ? buildKaraokeTokens(activeLine.text) : []),
    [activeLine]
  )
  const lineEndTime = activeLine
    ? getLineVocalEndTime(lines, resolvedIdx, duration)
    : currentTime + 4

  return (
    <div
      className={`split-lyrics-panel ${active ? 'is-active' : ''} ${
        draggingX ? 'is-dragging-x' : ''
      }`}
      style={
        {
          '--split-offset-x': `${Math.round(offsetX)}px`,
          '--split-font-scale': String(safeFontScale)
        } as React.CSSProperties
      }
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onMouseEnter={() => setHoveringPanel(true)}
      onMouseLeave={() => setHoveringPanel(false)}
      aria-hidden={!active}
    >
      {/* Editorial Song Title + Artist Header (drag horizontally to move; double-click to recenter) */}
      {track && (
        <div
          className="split-lyrics-header"
          onDoubleClick={(e) => {
            e.stopPropagation()
            onOffsetXChange?.(0, true)
          }}
          title="左右拖动可调节歌词水平位置 · 双击居中复位"
        >
          <div className="split-lyrics-title" title={track.title}>
            {track.title}
          </div>
          <div className="split-lyrics-artist" title={track.artist}>
            {track.artist}
          </div>
        </div>
      )}

      {/* Scrollable / Draggable Blurred Lyrics Viewport */}
      <div
        ref={viewportRef}
        className={`split-lyrics-viewport ${isBrowsing ? 'is-browsing' : ''}`}
        onWheel={handleWheel}
      >
        {lines.length === 0 ? (
          showEmptyHint ? (
            <div className="split-lyrics-empty">暂无歌词</div>
          ) : null
        ) : (
        <div
          className={`split-lyrics-reel ${
            isBrowsing
              ? 'is-manual'
              : reelAnimated && !isResizingFont && !fontJustChanged
                ? 'is-animated'
                : ''
          }`}
          style={{ transform: `translate3d(0, ${displayOffsetY.toFixed(1)}px, 0)` }}
        >
          {lines.map((line, idx) => {
            const dist = idx - focusCenterIdx
            const absDist = Math.abs(dist)
            const isActive = idx === resolvedIdx
            const isBrowseFocus = isBrowsing && idx === focusCenterIdx
            const isFarHidden = absDist > 7

            // Optical depth-of-field blur ONLY on nearby visible lines (1..4) — avoids 80+ offscreen GPU blur layers!
            const baseBlur =
              isActive || isBrowseFocus || absDist > 5
                ? 0
                : absDist === 1
                  ? 0.9
                  : absDist === 2
                    ? 1.9
                    : absDist === 3
                      ? 3.0
                      : 4.0
            const effectiveBlur =
              isBrowsing || hoveringPanel ? Math.max(0, baseBlur * 0.32) : baseBlur

            // Staggered elastic drag lag: active pulls first, surrounding lines cascade behind like silk
            const dragDelayMs =
              isBrowsing || absDist > 5
                ? 0
                : isActive
                  ? 0
                  : dist < 0
                    ? Math.min(4, absDist) * 28
                    : Math.min(5, absDist) * 44

            const distClass = isActive
              ? 'is-active'
              : isBrowseFocus
                ? 'is-browse-focus'
                : absDist === 1
                  ? 'is-near'
                  : absDist === 2
                    ? 'is-mid'
                    : isFarHidden
                      ? 'is-offscreen'
                      : 'is-far'

            return (
              <button
                key={`${line.time}-${idx}`}
                ref={(el) => {
                  lineRefs.current[idx] = el
                }}
                type="button"
                className={`split-lyric-line ${distClass} ${effectiveBlur > 0.05 ? 'has-blur' : ''}`}
                style={
                  {
                    '--split-blur': effectiveBlur > 0.05 ? `${effectiveBlur.toFixed(2)}px` : '0px',
                    '--split-drag-delay': `${dragDelayMs}ms`
                  } as React.CSSProperties
                }
                onClick={(e) => {
                  e.stopPropagation()
                  if (performance.now() < suppressClickUntilRef.current) return
                  onSeek(line.time)
                  clearManualBrowse()
                }}
              >
                <div className="split-lyric-main">
                  {isActive
                    ? renderKaraokeLine(
                        line,
                        smoothTime,
                        lineEndTime,
                        '#ffffff',
                        'rgba(255, 255, 255, 0.42)',
                        fallbackTokens
                      )
                    : line.text}
                </div>
                {showTranslation && line.translation && (
                  <div className="split-lyric-trans">{line.translation}</div>
                )}
              </button>
            )
          })}
        </div>
        )}
      </div>
    </div>
  )
}

export const LyricsOverlay: React.FC<LyricsOverlayProps> = ({
  lines,
  currentTime,
  duration,
  isPlaying,
  isDarkText,
  active,
  showTranslation,
  onToggleTranslation,
  onSeek,
  onClose
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const lineRefs = useRef<Array<HTMLButtonElement | null>>([])

  const lyricOffsetSec = useAppStore((s) => s.lyricOffsetSec)
  const adjustLyricOffset = useAppStore((s) => s.adjustLyricOffset)
  const resetLyricOffset = useAppStore((s) => s.resetLyricOffset)

  // Unified hardware-locked real-time audio clock
  const smoothTime = useMonotonicPlaybackTime(currentTime, isPlaying, active && lines.length > 0)

  // Interactive drag / wheel browsing state (un-blurs all lyrics while browsing)
  const [isBrowsing, setIsBrowsing] = useState(false)
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null)
  const browseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const dragRef = useRef({
    down: false,
    startY: 0,
    lastY: 0,
    startScrollTop: 0,
    velocity: 0,
    moved: false
  })

  const activeIdx = useMemo(() => findActiveLyricIndex(lines, smoothTime), [lines, smoothTime])
  const hasTranslations = useMemo(
    () => lines.some((l) => Boolean(l.translation?.trim())) || isNonChineseLyrics(lines),
    [lines]
  )

  const scrollToLine = useCallback((idx: number, smooth = true) => {
    const container = containerRef.current
    const el = lineRefs.current[idx]
    if (!container || !el) return
    // Always center the active line dead-middle (50% vertically) inside the lyrics container
    const targetTop = el.offsetTop - container.clientHeight * 0.5 + el.clientHeight / 2
    container.scrollTo({
      top: Math.max(0, targetTop),
      behavior: smooth ? 'smooth' : 'auto'
    })
  }, [])

  // Auto-follow active line when not manually browsing; snap instantly to center on first reveal
  const prevActivePanelRef = useRef(false)
  useEffect(() => {
    if (!active) {
      prevActivePanelRef.current = false
      return
    }
    const targetIdx = activeIdx >= 0 ? activeIdx : 0
    if (!isBrowsing && lines.length > 0) {
      const justOpened = !prevActivePanelRef.current
      prevActivePanelRef.current = true
      scrollToLine(targetIdx, !justOpened)
    }
  }, [activeIdx, active, isBrowsing, lines.length, scrollToLine])

  // On-demand momentum inertia after pointer drag release (0% idle CPU when not coasting!)
  const momentumRafRef = useRef<number | null>(null)
  const stopMomentum = useCallback(() => {
    if (momentumRafRef.current !== null) {
      cancelAnimationFrame(momentumRafRef.current)
      momentumRafRef.current = null
    }
  }, [])

  const startMomentum = useCallback(() => {
    if (momentumRafRef.current !== null) return
    const tick = () => {
      momentumRafRef.current = null
      const dr = dragRef.current
      if (!dr.down && Math.abs(dr.velocity) > 0.35 && containerRef.current) {
        containerRef.current.scrollTop += dr.velocity
        dr.velocity *= 0.91
        momentumRafRef.current = requestAnimationFrame(tick)
      } else if (!dr.down) {
        dr.velocity = 0
      }
    }
    momentumRafRef.current = requestAnimationFrame(tick)
  }, [])

  useEffect(() => stopMomentum, [stopMomentum])

  const enterBrowsingMode = useCallback(() => {
    setIsBrowsing(true)
    if (browseTimerRef.current) clearTimeout(browseTimerRef.current)
    browseTimerRef.current = setTimeout(() => {
      setIsBrowsing(false)
      setHoveredIdx(null)
    }, 2400)
  }, [])

  useEffect(() => {
    return () => {
      if (browseTimerRef.current) clearTimeout(browseTimerRef.current)
    }
  }, [])

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = containerRef.current
    if (!el) return
    stopMomentum()
    dragRef.current = {
      down: true,
      startY: e.clientY,
      lastY: e.clientY,
      startScrollTop: el.scrollTop,
      velocity: 0,
      moved: false
    }
  }

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const dr = dragRef.current
    const el = containerRef.current
    if (!dr.down || !el) return
    const dy = e.clientY - dr.startY
    if (Math.abs(dy) > 5) {
      dr.moved = true
      enterBrowsingMode()
    }
    const step = dr.lastY - e.clientY
    dr.lastY = e.clientY
    dr.velocity = step * 0.95
    el.scrollTop = dr.startScrollTop - dy
  }

  const handlePointerUp = () => {
    dragRef.current.down = false
    if (Math.abs(dragRef.current.velocity) > 0.35) {
      startMomentum()
    }
  }

  const handleWheel = () => {
    enterBrowsingMode()
  }

  const handleLineClick = (e: React.MouseEvent, line: LyricLine) => {
    e.stopPropagation()
    if (dragRef.current.moved) return
    if (browseTimerRef.current) clearTimeout(browseTimerRef.current)
    setIsBrowsing(false)
    setHoveredIdx(null)
    onSeek(line.time)
  }

  const handleBlankAreaClick = () => {
    if (dragRef.current.moved) return
    onClose()
  }

  // Always pure crisp white lyrics across every album color theme
  const primaryColor = '#ffffff'
  const dimTextColor = 'rgba(255, 255, 255, 0.42)'
  const litTextColor = '#ffffff'

  return (
    <div
      className="apple-lyrics-card"
      onClick={handleBlankAreaClick}
      title="点击空白处翻回专辑封面"
      style={{
        width: '100%',
        height: '100%',
        borderRadius: 10,
        background: 'rgba(12, 16, 22, 0.34)',
        backdropFilter: 'blur(30px) saturate(145%)',
        border: '1px solid rgba(255,255,255,0.16)',
        padding: '18px 24px 16px',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        cursor: 'pointer'
      }}
    >
      {/* Minimal Top Bar (Return button removed — clicking any blank area flips back!) */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          marginBottom: 4,
          minHeight: 28,
          flexShrink: 0,
          zIndex: 4
        }}
      >
        <div>
          {isBrowsing && (
            <span
              style={{
                fontSize: 11,
                padding: '2px 8px',
                borderRadius: 999,
                background: 'rgba(255,255,255,0.14)',
                color: primaryColor,
                opacity: 0.86
              }}
            >
              拖动浏览 · 点击跳转
            </span>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          {lines.length > 0 && (
            <div
              className="lyric-offset-pill"
              onClick={(e) => e.stopPropagation()}
              title="歌词时间偏移微调（自动为当前歌曲保存）"
            >
              <button
                type="button"
                className="lyric-offset-step"
                onClick={() => adjustLyricOffset(-0.2)}
                title="歌词延后 0.2 秒"
              >
                −
              </button>
              <button
                type="button"
                className={`lyric-offset-val ${Math.abs(lyricOffsetSec) > 0.01 ? 'adjusted' : ''}`}
                onClick={resetLyricOffset}
                title="点击重置歌词偏移为 0.0s"
              >
                {lyricOffsetSec > 0 ? '+' : ''}
                {lyricOffsetSec.toFixed(1)}s
              </button>
              <button
                type="button"
                className="lyric-offset-step"
                onClick={() => adjustLyricOffset(0.2)}
                title="歌词提前 0.2 秒"
              >
                +
              </button>
            </div>
          )}
          {hasTranslations && (
            <button
              className={`lyric-trans-btn ${showTranslation ? 'active' : ''}`}
              onClick={(e) => {
                e.stopPropagation()
                onToggleTranslation()
              }}
              title={showTranslation ? '隐藏中文歌词翻译' : '显示中文歌词翻译'}
              style={{ color: primaryColor }}
            >
              译
            </button>
          )}
        </div>
      </div>

      {lines.length === 0 ? (
        <div
          style={{
            flex: 1,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: dimTextColor,
            fontSize: 15,
            textAlign: 'center',
            lineHeight: 1.7
          }}
        >
          暂无同步歌词
          <br />
          <span style={{ fontSize: 12 }}>本地歌曲支持自动读取同目录同名 .lrc 文件</span>
        </div>
      ) : (
        <div
          ref={containerRef}
          className="lyrics-scroll-mask apple-lyrics-scroll"
          onWheel={handleWheel}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerLeave={handlePointerUp}
        >
          {lines.map((line, idx) => {
            const isActive = idx === activeIdx
            const dist = activeIdx >= 0 ? idx - activeIdx : idx
            const absDist = Math.abs(dist)

            // Distance-based Apple Music depth-of-field blur (clears completely during drag/browse)
            const blurPx =
              isBrowsing || isActive
                ? 0
                : absDist === 1
                  ? 1.35
                  : absDist === 2
                    ? 2.7
                    : Math.min(4.8, 3.2 + (absDist - 2) * 0.7)

            const lineOpacity = isActive
              ? 1
              : isBrowsing
                ? hoveredIdx === idx
                  ? 0.96
                  : 0.62
                : absDist === 1
                  ? 0.5
                  : absDist === 2
                    ? 0.32
                    : 0.18

            const lineEndTime = isActive
              ? getLineVocalEndTime(lines, idx, duration)
              : line.time + 4

            // Staggered spring wave delay when lines cascade
            const cascadeDelayMs = isBrowsing ? 0 : Math.min(absDist, 4) * 32

            return (
              <button
                key={`${line.time}-${idx}`}
                ref={(el) => {
                  lineRefs.current[idx] = el
                }}
                className={`apple-lyric-line ${isActive ? 'active' : ''} ${
                  isBrowsing && hoveredIdx === idx ? 'browsing-hover' : ''
                }`}
                onClick={(e) => handleLineClick(e, line)}
                onMouseEnter={() => {
                  if (isBrowsing) setHoveredIdx(idx)
                }}
                onMouseLeave={() => {
                  if (hoveredIdx === idx) setHoveredIdx(null)
                }}
                style={{
                  opacity: lineOpacity,
                  filter: blurPx > 0 ? `blur(${blurPx.toFixed(2)}px)` : 'none',
                  transform: isActive
                    ? 'scale(1.03) translateY(-1px)'
                    : isBrowsing && hoveredIdx === idx
                      ? 'scale(1.015) translateX(4px)'
                      : 'scale(0.975)',
                  transitionDelay: `${cascadeDelayMs}ms`,
                  color: primaryColor
                }}
              >
                <div className="apple-lyric-row-head">
                  <div
                    className={`apple-lyric-main ${isActive ? 'karaoke-lit' : ''}`}
                    style={{ color: isActive ? dimTextColor : primaryColor }}
                  >
                    {isActive
                      ? renderKaraokeLine(line, smoothTime, lineEndTime, litTextColor, dimTextColor)
                      : line.text}
                  </div>

                  {isBrowsing && hoveredIdx === idx && (
                    <span className="apple-lyric-time-chip">{formatDuration(line.time)}</span>
                  )}
                </div>

                {showTranslation && line.translation && (
                  <div
                    className="apple-lyric-trans"
                    style={{
                      opacity: isActive ? 0.86 : 0.68,
                      transform: isActive ? 'translateY(0)' : 'translateY(-2px)'
                    }}
                  >
                    {line.translation}
                  </div>
                )}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
