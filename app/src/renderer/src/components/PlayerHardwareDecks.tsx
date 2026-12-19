import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Disc3, ListMusic, Pause, Play, SkipBack, SkipForward } from 'lucide-react'
import { findActiveLyricIndex, getLineVocalEndTime } from '../../../shared/lrcParser'
import type { LyricLine, PaletteTheme, Track } from '../../../shared/types'
import { getAudioReactiveLevels } from '../store/useAppStore'
import { formatDuration } from '../utils/formatTime'
import { isWindowBackgrounded, subscribeWindowVisibility } from '../utils/windowVisibility'
import { CoverArt } from './CoverArt'
import { buildKaraokeTokens, renderKaraokeLine, useMonotonicPlaybackTime } from './LyricsOverlay'
import { SleeveLinerNotes } from './SleeveLinerNotes'

interface HardwareDeckCommonProps {
  track: Track | null
  isPlaying: boolean
  currentTime: number
  duration: number
  palette: PaletteTheme
  showLinerNotes: boolean
  onTogglePlay: () => void
  onPrev: () => void
  onNext: () => void
  onToggleLinerNotes: () => void
}

/**
 * Teenage Engineering × Transparent Walkman Cassette Deck:
 * - Real dual tape spools whose magnetic tape packs shrink on the left and grow on the right 1:1 with progress
 * - Physical mechanical transport keys + album artwork cassette label
 * - Flips 180° in 3D to reveal the 2-column album tracklist (SleeveLinerNotes)
 */
export const CassetteDeckStage: React.FC<HardwareDeckCommonProps> = ({
  track,
  isPlaying,
  currentTime,
  duration,
  palette,
  showLinerNotes,
  onTogglePlay,
  onPrev,
  onNext,
  onToggleLinerNotes
}) => {
  const leftSpoolRef = useRef<HTMLDivElement | null>(null)
  const rightSpoolRef = useRef<HTMLDivElement | null>(null)
  const playingRef = useRef(isPlaying)
  playingRef.current = isPlaying
  const angleRef = useRef(0)
  const omegaRef = useRef(0)

  const progress = duration > 0 ? Math.max(0, Math.min(1, currentTime / duration)) : 0.25
  // Physical tape pack radius (in px inside 84px spool bay): left shrinks 40->20, right grows 20->40
  const leftTapeSize = Math.round(78 - progress * 34)
  const rightTapeSize = Math.round(44 + progress * 34)

  useEffect(() => {
    let rafId = 0
    let lastTs = performance.now()
    let backgrounded = isWindowBackgrounded()

    const stop = () => {
      if (rafId) {
        cancelAnimationFrame(rafId)
        rafId = 0
      }
    }

    const tick = (now: number) => {
      rafId = 0
      if (backgrounded) return
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000))
      lastTs = now
      const target = playingRef.current ? 115 : 0
      omegaRef.current += (target - omegaRef.current) * Math.min(1, (playingRef.current ? 3.2 : 2.4) * dt)
      if (!playingRef.current && omegaRef.current < 0.1) omegaRef.current = 0
      if (omegaRef.current > 0) {
        angleRef.current = (angleRef.current + omegaRef.current * dt) % 360
        const rot = `rotate(${angleRef.current.toFixed(1)}deg)`
        if (leftSpoolRef.current) leftSpoolRef.current.style.transform = rot
        if (rightSpoolRef.current) rightSpoolRef.current.style.transform = rot
      }
      if (playingRef.current || omegaRef.current > 0) {
        rafId = requestAnimationFrame(tick)
      }
    }

    const start = () => {
      if (rafId || backgrounded) return
      if (!playingRef.current && omegaRef.current <= 0) return
      lastTs = performance.now()
      rafId = requestAnimationFrame(tick)
    }

    const unsub = subscribeWindowVisibility((hidden) => {
      backgrounded = hidden
      if (hidden) stop()
      else start()
    })

    start()
    return () => {
      stop()
      unsub()
    }
  }, [isPlaying])

  return (
    <div className="hardware-deck-stage cassette-deck-stage">
      <div className={`hardware-flip-card ${showLinerNotes ? 'flipped' : ''}`}>
        {/* Front: Transparent Walkman Shell & Live Magnetic Cassette */}
        <div
          className="hardware-flip-face cassette-shell"
          style={{ '--deck-accent': palette.accent } as React.CSSProperties}
        >
          {/* Corner CNC Screws */}
          <span className="cassette-screw tl" aria-hidden="true" />
          <span className="cassette-screw tr" aria-hidden="true" />
          <span className="cassette-screw bl" aria-hidden="true" />
          <span className="cassette-screw br" aria-hidden="true" />

          {/* Top Hardware Strip */}
          <div className="cassette-top-bar">
            <div className="cassette-brand">
              <span className={`cassette-led ${isPlaying ? 'lit' : ''}`} />
              <span>VINYL WALKMAN · TYPE II CrO₂</span>
            </div>
            <span className="cassette-counter">
              {formatDuration(currentTime)} / {formatDuration(duration)}
            </span>
          </div>

          {/* Transparent Cassette Cartridge */}
          <div
            className="cassette-cartridge"
            onClick={onToggleLinerNotes}
            title="点击卡带翻面查看专辑内页曲目"
          >
            {/* Upper Paper Label with Album Art */}
            <div className="cassette-label">
              <div className="cassette-label-art">
                {track?.coverUrl ? (
                  <CoverArt src={track.coverUrl} alt={track.title} thumb />
                ) : (
                  <Disc3 size={22} />
                )}
              </div>
              <div className="cassette-label-meta">
                <span className="cassette-side-tag">SIDE A · C-60 · HIGH BIAS</span>
                <strong className="cassette-label-title">{track?.title ?? 'Vinyl Tape'}</strong>
                <span className="cassette-label-artist">
                  {[track?.artist, track?.albumTitle].filter(Boolean).join(' · ') || '等待放入磁带'}
                </span>
              </div>
              <span className="cassette-label-index">NR · ON</span>
            </div>

            {/* Dual Spool Window */}
            <div className="cassette-window">
              <div className="cassette-spool-bay">
                <div
                  className="cassette-tape-pack"
                  style={{ width: leftTapeSize, height: leftTapeSize }}
                />
                <div ref={leftSpoolRef} className="cassette-spool-hub">
                  <i />
                  <i />
                  <i />
                </div>
              </div>

              <div className="cassette-window-bridge">
                <div className="cassette-scale-ticks">
                  <span>100</span>
                  <span>50</span>
                  <span>0</span>
                </div>
                <div className="cassette-progress-bar">
                  <div
                    className="cassette-progress-fill"
                    style={{ width: `${(progress * 100).toFixed(1)}%` }}
                  />
                </div>
              </div>

              <div className="cassette-spool-bay">
                <div
                  className="cassette-tape-pack"
                  style={{ width: rightTapeSize, height: rightTapeSize }}
                />
                <div ref={rightSpoolRef} className="cassette-spool-hub">
                  <i />
                  <i />
                  <i />
                </div>
              </div>
            </div>

            {/* Bottom Magnetic Head Trap */}
            <div className="cassette-head-bridge" aria-hidden="true">
              <span className="cassette-capstan" />
              <span className="cassette-head-pad" />
              <span className="cassette-capstan" />
            </div>
          </div>

          {/* Physical Mechanical Transport Keys */}
          <div className="cassette-mech-keys" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              className="cassette-key"
              onClick={onPrev}
              title="上一曲 (REW)"
              aria-label="上一曲"
            >
              <SkipBack size={15} />
              <span>REW</span>
            </button>
            <button
              type="button"
              className={`cassette-key is-play ${isPlaying ? 'depressed' : ''}`}
              onClick={onTogglePlay}
              title={isPlaying ? '暂停' : '播放'}
              aria-label={isPlaying ? '暂停' : '播放'}
            >
              {isPlaying ? <Pause size={16} fill="currentColor" /> : <Play size={16} fill="currentColor" />}
              <span>{isPlaying ? 'PLAYING' : 'PLAY'}</span>
            </button>
            <button
              type="button"
              className="cassette-key"
              onClick={onNext}
              title="下一曲 (FF)"
              aria-label="下一曲"
            >
              <SkipForward size={15} />
              <span>FF</span>
            </button>
            <button
              type="button"
              className="cassette-key"
              onClick={onToggleLinerNotes}
              title="查看专辑内页曲目"
              aria-label="专辑内页"
            >
              <ListMusic size={15} />
              <span>TRACKS</span>
            </button>
          </div>
        </div>

        {/* Back: 2-Column Album Liner Notes */}
        <div className="hardware-flip-face hardware-flip-back">
          <SleeveLinerNotes
            active={showLinerNotes}
            isDarkText={palette.isDarkText}
            onFlipFront={onToggleLinerNotes}
          />
        </div>
      </div>
    </div>
  )
}

/**
 * Muji × Teenage Engineering Transparent Optical Laser CD Player:
 * - Exposed spinning 12cm polycarbonate disc with album art + live beat-reactive rainbow diffraction
 * - Optical laser pickup sled physically glides outward along steel rails 1:1 with track progress
 * - Click disc to play/pause; click corner tracks pill to flip 180° to album liner notes
 */
export const CdPlayerStage: React.FC<HardwareDeckCommonProps> = ({
  track,
  isPlaying,
  currentTime,
  duration,
  palette,
  showLinerNotes,
  onTogglePlay,
  onToggleLinerNotes
}) => {
  const rotorRef = useRef<HTMLDivElement | null>(null)
  const prismRef = useRef<HTMLDivElement | null>(null)
  const playingRef = useRef(isPlaying)
  playingRef.current = isPlaying
  const angleRef = useRef(0)
  const omegaRef = useRef(0)

  const progress = duration > 0 ? Math.max(0, Math.min(1, currentTime / duration)) : 0

  useEffect(() => {
    let rafId = 0
    let lastTs = performance.now()
    let backgrounded = isWindowBackgrounded()

    const stop = () => {
      if (rafId) {
        cancelAnimationFrame(rafId)
        rafId = 0
      }
    }

    const tick = (now: number) => {
      rafId = 0
      if (backgrounded) return
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000))
      lastTs = now
      const target = playingRef.current ? 148 : 0
      omegaRef.current += (target - omegaRef.current) * Math.min(1, (playingRef.current ? 2.8 : 1.9) * dt)
      if (!playingRef.current && omegaRef.current < 0.1) omegaRef.current = 0
      if (omegaRef.current > 0) {
        angleRef.current = (angleRef.current + omegaRef.current * dt) % 360
        if (rotorRef.current) {
          rotorRef.current.style.transform = `rotate(${angleRef.current.toFixed(1)}deg)`
        }
      }
      if (prismRef.current) {
        const lvl = playingRef.current ? getAudioReactiveLevels(now) : { beat: 0, treble: 0, energy: 0 }
        const op = (0.48 + lvl.treble * 0.34 + lvl.beat * 0.22).toFixed(2)
        const shimmerAngle = ((now * 0.018) % 360).toFixed(1)
        prismRef.current.style.opacity = op
        prismRef.current.style.transform = `rotate(${shimmerAngle}deg)`
      }
      if (playingRef.current || omegaRef.current > 0) {
        rafId = requestAnimationFrame(tick)
      }
    }

    const start = () => {
      if (rafId || backgrounded) return
      if (!playingRef.current && omegaRef.current <= 0) return
      lastTs = performance.now()
      rafId = requestAnimationFrame(tick)
    }

    const unsub = subscribeWindowVisibility((hidden) => {
      backgrounded = hidden
      if (hidden) stop()
      else start()
    })

    start()
    return () => {
      stop()
      unsub()
    }
  }, [isPlaying])

  return (
    <div className="hardware-deck-stage cd-deck-stage">
      <div className={`hardware-flip-card ${showLinerNotes ? 'flipped' : ''}`}>
        {/* Front: Transparent Optical CD Chassis */}
        <div
          className="hardware-flip-face cd-chassis"
          style={{ '--deck-accent': palette.accent } as React.CSSProperties}
        >
          <span className="cassette-screw tl" aria-hidden="true" />
          <span className="cassette-screw tr" aria-hidden="true" />
          <span className="cassette-screw bl" aria-hidden="true" />
          <span className="cassette-screw br" aria-hidden="true" />

          <div className="cd-top-strip">
            <div className="cassette-brand">
              <span className={`cassette-led is-laser ${isPlaying ? 'lit' : ''}`} />
              <span>COMPACT DISC · OPTICAL PCM</span>
            </div>
            <button
              type="button"
              className="cd-flip-pill"
              onClick={onToggleLinerNotes}
              title="查看专辑内页曲目"
            >
              <ListMusic size={13} />
              <span>内页曲目</span>
            </button>
          </div>

          {/* Recessed Circular Disc Bay */}
          <div className="cd-bay">
            {/* Optical Laser Pickup Rail & Sled underneath polycarbonate edge */}
            <div className="cd-laser-rail" aria-hidden="true">
              <div
                className={`cd-laser-sled ${isPlaying ? 'lit' : ''}`}
                style={{ left: `${(22 + progress * 64).toFixed(1)}%` }}
              >
                <span className="cd-laser-lens" />
              </div>
            </div>

            {/* Spinning 12cm Polycarbonate Compact Disc */}
            <div
              className="cd-disc-shell"
              onClick={onTogglePlay}
              title={isPlaying ? '点击暂停光盘' : '点击旋转播放'}
            >
              <div ref={rotorRef} className="cd-disc-rotor">
                {track?.coverUrl && (
                  <div className="cd-disc-art">
                    <CoverArt src={track.coverUrl} alt={track.title} highRes />
                  </div>
                )}
                <div className="cd-disc-metallic-ring" />
                <div className="cd-disc-label-text">
                  <span>DIGITAL AUDIO · STEREO</span>
                </div>
              </div>

              {/* Stationary Live Beat-Reactive Laser Rainbow Diffraction */}
              <div ref={prismRef} className="cd-disc-rainbow-diffraction" aria-hidden="true" />
              <div className="cd-disc-specular" aria-hidden="true" />

              {/* Translucent Polycarbonate Center Clamping Hub */}
              <div className="cd-clamping-hub" aria-hidden="true">
                <div className="cd-spindle-core" />
              </div>
            </div>
          </div>

          <div className="cd-bottom-readout">
            <span className="cd-track-meta">
              {track ? `${track.title} — ${track.artist}` : 'INSERT COMPACT DISC'}
            </span>
            <span className="cd-time-mono">
              {formatDuration(currentTime)} / {formatDuration(duration)}
            </span>
          </div>
        </div>

        {/* Back: 2-Column Album Liner Notes */}
        <div className="hardware-flip-face hardware-flip-back">
          <SleeveLinerNotes
            active={showLinerNotes}
            isDarkText={palette.isDarkText}
            onFlipFront={onToggleLinerNotes}
          />
        </div>
      </div>
    </div>
  )
}

interface CinemaLyricsStageProps {
  track: Track | null
  lines: LyricLine[]
  currentTime: number
  duration: number
  isPlaying: boolean
  showTranslation: boolean
  palette: PaletteTheme
  showLinerNotes: boolean
  barsHidden?: boolean
  onToggleLinerNotes: () => void
  onSeek: (sec: number) => void
}

/**
 * Widescreen Editorial Cinema Stage:
 * - Atmospheric 2.39:1 cinema frame + film timecode header
 * - Oversized 3-line synchronized verbatim karaoke typography with optical depth-of-field blur
 */
export const CinemaLyricsStage: React.FC<CinemaLyricsStageProps> = ({
  track,
  lines,
  currentTime,
  duration,
  isPlaying,
  showTranslation,
  palette,
  showLinerNotes,
  barsHidden = false,
  onToggleLinerNotes,
  onSeek
}) => {
  const smoothTime = useMonotonicPlaybackTime(currentTime, isPlaying, lines.length > 0)
  const activeIdx = useMemo(() => findActiveLyricIndex(lines, smoothTime), [lines, smoothTime])
  const resolvedIdx = activeIdx >= 0 ? activeIdx : 0
  const activeLine = lines[resolvedIdx] ?? null
  const [hoverSeek, setHoverSeek] = useState(false)

  const viewportRef = useRef<HTMLDivElement | null>(null)
  const reelRef = useRef<HTMLDivElement | null>(null)
  const lineRefs = useRef<Array<HTMLButtonElement | null>>([])
  const lastTrackIdRef = useRef<string | null>(null)
  const lastCenteredIdxRef = useRef<number>(-1)
  const [reelOffsetY, setReelOffsetY] = useState<number>(0)
  const [reelAnimated, setReelAnimated] = useState<boolean>(false)

  // Mouse-wheel manual lyric browsing state (auto-returns to active lyric after 3.2s idle)
  const [manualScrollY, setManualScrollY] = useState<number | null>(null)
  const [wheelFocusIdx, setWheelFocusIdx] = useState<number | null>(null)
  const manualScrollYRef = useRef<number | null>(null)
  const wheelReturnTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const clearManualScroll = () => {
    if (wheelReturnTimerRef.current) {
      clearTimeout(wheelReturnTimerRef.current)
      wheelReturnTimerRef.current = null
    }
    manualScrollYRef.current = null
    setManualScrollY(null)
    setWheelFocusIdx(null)
  }

  useEffect(() => {
    return () => {
      if (wheelReturnTimerRef.current) clearTimeout(wheelReturnTimerRef.current)
    }
  }, [])

  const fallbackTokens = useMemo(
    () => (activeLine && !activeLine.words?.length ? buildKaraokeTokens(activeLine.text) : []),
    [activeLine]
  )

  const lineEndTime = useMemo(() => {
    if (!activeLine) return 0
    return activeIdx >= 0 ? getLineVocalEndTime(lines, activeIdx, duration) : activeLine.time + 4.5
  }, [activeLine, activeIdx, lines, duration])

  // Measure exact active line center so the entire lyric reel physically drags/glides into center focus
  const recalcReelCenter = (animate: boolean) => {
    const vp = viewportRef.current
    const el = lineRefs.current[resolvedIdx]
    if (!vp || !el) return
    const targetY = vp.clientHeight / 2 - (el.offsetTop + el.offsetHeight / 2)
    setReelAnimated(animate)
    setReelOffsetY(targetY)
  }

  useLayoutEffect(() => {
    if (showLinerNotes || lines.length === 0) {
      clearManualScroll()
      return
    }
    const trackKey = track ? `${track.source}:${track.id}` : null
    const isNewTrack = lastTrackIdRef.current !== trackKey
    if (isNewTrack) {
      clearManualScroll()
    }
    const shouldAnimate = !isNewTrack && lastCenteredIdxRef.current >= 0
    lastTrackIdRef.current = trackKey
    lastCenteredIdxRef.current = resolvedIdx
    recalcReelCenter(shouldAnimate)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resolvedIdx, lines.length, showLinerNotes, track?.id, track?.source, showTranslation])

  useEffect(() => {
    const vp = viewportRef.current
    if (!vp || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => {
      recalcReelCenter(false)
    })
    ro.observe(vp)
    return () => ro.disconnect()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resolvedIdx, lines.length, showLinerNotes])

  const handleCinemaWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (showLinerNotes || lines.length <= 1) return
    const vp = viewportRef.current
    const firstEl = lineRefs.current[0]
    const lastEl = lineRefs.current[lines.length - 1]
    if (!vp || !firstEl || !lastEl) return
    if (Math.abs(e.deltaY) < 0.5) return

    e.stopPropagation()

    const vpHalf = vp.clientHeight / 2
    const maxY = vpHalf - (firstEl.offsetTop + firstEl.offsetHeight / 2)
    const minY = vpHalf - (lastEl.offsetTop + lastEl.offsetHeight / 2)
    const currentY = manualScrollYRef.current ?? reelOffsetY
    const rawNext = currentY - e.deltaY * 0.92
    const clampedY = Math.max(Math.min(minY, maxY), Math.min(Math.max(minY, maxY), rawNext))

    manualScrollYRef.current = clampedY
    setManualScrollY(clampedY)

    // Find which lyric line is closest to viewport center for crisp optical focus
    const centerInReel = vpHalf - clampedY
    let nearest = resolvedIdx
    let minDist = Number.POSITIVE_INFINITY
    for (let i = 0; i < lines.length; i += 1) {
      const el = lineRefs.current[i]
      if (!el) continue
      const mid = el.offsetTop + el.offsetHeight / 2
      const d = Math.abs(mid - centerInReel)
      if (d < minDist) {
        minDist = d
        nearest = i
      }
    }
    setWheelFocusIdx(nearest)

    if (wheelReturnTimerRef.current) clearTimeout(wheelReturnTimerRef.current)
    wheelReturnTimerRef.current = setTimeout(() => {
      manualScrollYRef.current = null
      setManualScrollY(null)
      setWheelFocusIdx(null)
      setReelAnimated(true)
      wheelReturnTimerRef.current = null
    }, 3200)
  }

  if (showLinerNotes) {
    return (
      <div className="cinema-liner-overlay">
        <div className="cinema-liner-card">
          <SleeveLinerNotes
            active={showLinerNotes}
            isDarkText={palette.isDarkText}
            onFlipFront={onToggleLinerNotes}
          />
        </div>
      </div>
    )
  }

  const isWheelBrowsing = manualScrollY !== null
  const displayOffsetY = manualScrollY ?? reelOffsetY
  const focusCenterIdx = isWheelBrowsing && wheelFocusIdx !== null ? wheelFocusIdx : resolvedIdx

  return (
    <div
      className="cinema-stage"
      onMouseEnter={() => setHoverSeek(true)}
      onMouseLeave={() => setHoverSeek(false)}
      onWheel={handleCinemaWheel}
    >
      {/* Top Cinema Editorial Slate */}
      <div className={`cinema-header-bar ${barsHidden ? 'is-cinema-hidden' : ''}`}>
        <button
          type="button"
          className="cinema-cover-chip"
          onClick={onToggleLinerNotes}
          title="查看专辑全部曲目"
        >
          <span className="cinema-mini-art">
            {track?.coverUrl ? (
              <CoverArt src={track.coverUrl} alt={track.title} thumb />
            ) : (
              <Disc3 size={16} />
            )}
          </span>
          <span className="cinema-meta-text">
            <strong>{track?.title ?? 'Vinyl Cinema'}</strong>
            <em>{[track?.artist, track?.albumTitle].filter(Boolean).join(' · ')}</em>
          </span>
        </button>
      </div>

      {/* Centerpiece: Continuous Dragging Vertical Lyric Reel with Elastic Staggered Pull */}
      <div ref={viewportRef} className="cinema-lyrics-viewport">
        {lines.length === 0 ? (
          <div className="cinema-instrumental">
            <div className="cinema-instrumental-title">{track?.title ?? 'Vinyl'}</div>
            <div className="cinema-instrumental-sub">
              {track?.artist ?? '享受纯粹的声场时刻'}
            </div>
          </div>
        ) : (
          <div
            ref={reelRef}
            className={`cinema-lyrics-reel ${
              isWheelBrowsing ? 'is-wheel-scrolling is-browsing' : reelAnimated ? 'is-animated' : ''
            }`}
            style={{ transform: `translate3d(0, ${displayOffsetY.toFixed(1)}px, 0)` }}
          >
            {lines.map((line, idx) => {
              const dist = idx - focusCenterIdx
              const absDist = Math.abs(dist)
              const isActive = idx === resolvedIdx
              const isWheelFocused = isWheelBrowsing && idx === focusCenterIdx
              const stateClass = isActive
                ? 'is-active'
                : isWheelFocused
                  ? 'is-wheel-focus'
                  : absDist === 1
                    ? dist < 0
                      ? 'is-prev'
                      : 'is-next'
                    : 'is-far'
              // Staggered elastic drag lag: active pulls first, trailing lines follow like a physical silk ribbon
              const dragDelayMs = isWheelBrowsing
                ? 0
                : isActive
                  ? 0
                  : dist < 0
                    ? Math.min(3, absDist) * 32
                    : Math.min(4, absDist) * 52

              return (
                <button
                  key={`${line.time}-${idx}`}
                  ref={(node) => {
                    lineRefs.current[idx] = node
                  }}
                  type="button"
                  className={`cinema-reel-line ${stateClass} ${
                    !isActive && (hoverSeek || isWheelBrowsing) ? 'is-interactive' : ''
                  }`}
                  style={
                    {
                      '--cinema-drag-delay': `${dragDelayMs}ms`
                    } as React.CSSProperties
                  }
                  onClick={() => {
                    clearManualScroll()
                    onSeek(line.time)
                  }}
                >
                  {isActive ? (
                    <>
                      <div className="cinema-active-main apple-lyric-main karaoke-lit">
                        {activeIdx >= 0 ? (
                          renderKaraokeLine(
                            line,
                            smoothTime,
                            lineEndTime,
                            '#ffffff',
                            'rgba(255, 255, 255, 0.36)',
                            fallbackTokens
                          )
                        ) : (
                          <span style={{ color: 'rgba(255, 255, 255, 0.55)' }}>{line.text}</span>
                        )}
                      </div>
                      {showTranslation && line.translation && (
                        <div className="cinema-active-trans">{line.translation}</div>
                      )}
                    </>
                  ) : (
                    <>
                      <div className="cinema-neighbor-main">{line.text}</div>
                      {showTranslation &&
                        line.translation &&
                        (absDist <= 1 || (isWheelBrowsing && absDist <= 2)) && (
                          <div className="cinema-neighbor-trans">{line.translation}</div>
                        )}
                    </>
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
