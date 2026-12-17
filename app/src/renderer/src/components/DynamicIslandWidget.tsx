import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Disc3, Heart, Pause, Play, SkipBack, SkipForward } from 'lucide-react'
import { findActiveLyricIndex, getLineVocalEndTime } from '../../../shared/lrcParser'
import {
  DEFAULT_APP_SETTINGS,
  DEFAULT_PALETTE,
  type AppSettings,
  type LyricLine,
  type PlayerSnapshot
} from '../../../shared/types'
import {
  computeButtonMaterialVars,
  resolveButtonMaterialLevel,
  resolveButtonMaterialTier
} from '../utils/buttonMaterial'
import { formatDuration } from '../utils/formatTime'
import { CoverArt } from './CoverArt'
import { buildKaraokeTokens, renderKaraokeLine } from './LyricsOverlay'

const INITIAL_SNAPSHOT: PlayerSnapshot = {
  track: null,
  isPlaying: false,
  currentTime: 0,
  duration: 0,
  vinylMaterial: 'tinted',
  palette: DEFAULT_PALETTE
}

interface IslandLyricsPayload {
  lines: LyricLine[]
  showTranslation: boolean
  lyricOffsetSec: number
}

/**
 * Smooth overflow marquee for Dynamic Island lyrics / translation / title:
 * - Centers cleanly when text fits within the fixed pill width.
 * - When text overflows, glides smoothly from start to end (synchronized with lyric line progress if provided,
 *   or smooth CSS marquee loop for idle titles / translations) with soft edge fade masks and ZERO "..." truncation!
 */
const IslandScrollText: React.FC<{
  contentKey: string
  className: string
  progressRatio?: number | null
  children: React.ReactNode
}> = ({ contentKey, className, progressRatio = null, children }) => {
  const viewportRef = useRef<HTMLDivElement | null>(null)
  const contentRef = useRef<HTMLSpanElement | null>(null)
  const [overflowPx, setOverflowPx] = useState(0)

  useLayoutEffect(() => {
    const vp = viewportRef.current
    const inner = contentRef.current
    if (!vp || !inner) return
    const measure = () => {
      const diff = Math.ceil(inner.scrollWidth - vp.clientWidth)
      setOverflowPx(diff > 3 ? diff : 0)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(vp)
    observer.observe(inner)
    return () => observer.disconnect()
  }, [contentKey])

  const isOverflow = overflowPx > 0
  const useProgressScroll = isOverflow && typeof progressRatio === 'number' && Number.isFinite(progressRatio)
  // Smooth S-curve scroll tracking the active karaoke vocal window so active words stay squarely in view
  const clamped = useProgressScroll ? Math.max(0, Math.min(1, (progressRatio! - 0.14) / 0.72)) : 0
  const scrollOffsetPx = useProgressScroll ? -(overflowPx * clamped) : 0
  const cssDurationSec = Math.max(4.2, Math.min(14, overflowPx * 0.042 + 2.6))

  return (
    <div
      ref={viewportRef}
      className={`island-marquee-viewport ${isOverflow ? 'is-overflowing' : ''} ${className}`}
    >
      <span
        ref={contentRef}
        key={contentKey}
        className={`island-marquee-inner ${isOverflow && !useProgressScroll ? 'is-auto-scroll' : ''}`}
        style={
          useProgressScroll
            ? { transform: `translate3d(${scrollOffsetPx.toFixed(1)}px, 0, 0)` }
            : isOverflow
              ? ({
                  '--island-scroll-dist': `-${overflowPx}px`,
                  '--island-scroll-dur': `${cssDurationSec.toFixed(1)}s`
                } as React.CSSProperties)
              : undefined
        }
      >
        {children}
      </span>
    </div>
  )
}

export const DynamicIslandWidget: React.FC = () => {
  const [snap, setSnap] = useState<PlayerSnapshot>(INITIAL_SNAPSHOT)
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_APP_SETTINGS)
  const [scalePreview, setScalePreview] = useState<number | null>(null)
  const [lyricsData, setLyricsData] = useState<IslandLyricsPayload>({
    lines: [],
    showTranslation: true,
    lyricOffsetSec: 0
  })
  const [expanded, setExpanded] = useState(false)
  const [scrubRatio, setScrubRatio] = useState<number | null>(null)
  const [dragging, setDragging] = useState(false)
  const [docked, setDocked] = useState(true)
  const [magnetPreview, setMagnetPreview] = useState(false)
  const [justSnapped, setJustSnapped] = useState(false)
  const [smoothTime, setSmoothTime] = useState(0)
  const [systemPrefersLight, setSystemPrefersLight] = useState<boolean>(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-color-scheme: light)').matches
      : false
  )

  const leaveTimerRef = useRef<number | null>(null)
  const snapAnimTimerRef = useRef<number | null>(null)
  const progressRef = useRef<HTMLDivElement | null>(null)
  const dragStateRef = useRef<{
    armed: boolean
    dragging: boolean
    pointerId: number
    startClientX: number
    startClientY: number
  }>({ armed: false, dragging: false, pointerId: -1, startClientX: 0, startClientY: 0 })

  // Track base timestamp for smooth 30Hz karaoke clock between 500ms snapshot syncs
  const clockBaseRef = useRef<{ time: number; perf: number }>({ time: 0, perf: performance.now() })

  useEffect(() => {
    document.documentElement.style.background = 'transparent'
    document.body.style.background = 'transparent'
    document.body.style.overflow = 'hidden'
    window.vinylAPI?.setIslandMouseIgnore(true)

    void window.vinylAPI?.getSettings().then((s) => {
      if (s) setSettings(s)
    })

    const mq =
      typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-color-scheme: light)')
        : null
    const onMqChange = (e: MediaQueryListEvent) => setSystemPrefersLight(e.matches)
    mq?.addEventListener('change', onMqChange)

    const unsubSnap = window.vinylAPI?.onPlayerSnapshot((next) => {
      clockBaseRef.current = { time: next.currentTime, perf: performance.now() }
      setSnap(next)
      setSmoothTime(next.currentTime)
    })
    const unsubSettings = window.vinylAPI?.onIslandSettingsSync((nextSettings) => {
      setSettings(nextSettings)
      setScalePreview(null)
    })
    const unsubScale = window.vinylAPI?.onIslandScalePreview((scale) => {
      setScalePreview(scale)
    })
    const unsubLyrics = window.vinylAPI?.onIslandLyricsSync((payload) => {
      setLyricsData(payload)
    })
    const unsubDock = window.vinylAPI?.onIslandDockState((state) => {
      setDocked(state.docked)
      setMagnetPreview(state.magnetPreview)
      if (state.justSnapped) {
        if (snapAnimTimerRef.current) window.clearTimeout(snapAnimTimerRef.current)
        setJustSnapped(true)
        snapAnimTimerRef.current = window.setTimeout(() => {
          snapAnimTimerRef.current = null
          setJustSnapped(false)
        }, 420)
      }
    })

    const handleGlobalPointerUp = () => {
      const st = dragStateRef.current
      if (!st.armed && !st.dragging) return
      const wasDragging = st.dragging
      st.armed = false
      st.dragging = false
      st.pointerId = -1
      if (wasDragging) {
        setDragging(false)
        window.vinylAPI?.endIslandDrag()
      }
    }

    window.addEventListener('pointerup', handleGlobalPointerUp)
    window.addEventListener('pointercancel', handleGlobalPointerUp)
    window.addEventListener('blur', handleGlobalPointerUp)

    return () => {
      if (leaveTimerRef.current) window.clearTimeout(leaveTimerRef.current)
      if (snapAnimTimerRef.current) window.clearTimeout(snapAnimTimerRef.current)
      mq?.removeEventListener('change', onMqChange)
      window.removeEventListener('pointerup', handleGlobalPointerUp)
      window.removeEventListener('pointercancel', handleGlobalPointerUp)
      window.removeEventListener('blur', handleGlobalPointerUp)
      unsubSnap?.()
      unsubSettings?.()
      unsubScale?.()
      unsubLyrics?.()
      unsubDock?.()
    }
  }, [])

  // Lightweight 30Hz local playback clock for silky karaoke lyric sweep & lyric scrolling in compact mode
  useEffect(() => {
    if (!snap.isPlaying || expanded || lyricsData.lines.length === 0) {
      setSmoothTime(snap.currentTime)
      return
    }
    let rafId = 0
    let lastPaint = 0
    const tick = (now: number) => {
      if (now - lastPaint >= 32) {
        lastPaint = now
        const elapsed = (now - clockBaseRef.current.perf) / 1000
        const nextT = Math.min(
          snap.duration > 0 ? snap.duration : clockBaseRef.current.time + elapsed,
          clockBaseRef.current.time + Math.max(0, elapsed)
        )
        setSmoothTime(nextT)
      }
      rafId = window.requestAnimationFrame(tick)
    }
    rafId = window.requestAnimationFrame(tick)
    return () => window.cancelAnimationFrame(rafId)
  }, [snap.isPlaying, snap.currentTime, snap.duration, expanded, lyricsData.lines.length])

  // Global Liquid Glass CSS variables matching App.tsx 1:1
  const themeMode = settings.themeMode ?? 'dark'
  const resolvedTheme: 'dark' | 'light' =
    themeMode === 'system' ? (systemPrefersLight ? 'light' : 'dark') : themeMode
  const effectiveLevel = resolveButtonMaterialLevel({
    buttonMaterial: settings.buttonMaterial ?? 'matte',
    buttonMaterialLevel: settings.buttonMaterialLevel
  })
  const effectiveTier = resolveButtonMaterialTier(effectiveLevel).id
  const glassColorMode = settings.glassColorMode ?? 'ambient'
  const glassTintColor = settings.glassTintColor ?? '#4f9cf9'
  const islandScalePct = Math.max(
    50,
    Math.min(120, Math.round(scalePreview ?? settings.dynamicIslandScale ?? 100))
  )
  const islandScale = islandScalePct / 100
  const islandSkin = settings.dynamicIslandSkin ?? 'classic'
  const lyricFontWeight = Math.max(
    300,
    Math.min(700, Math.round((settings.lyricFontWeight ?? 600) / 100) * 100)
  )

  // Scale standalone desktop-window Liquid Glass opacity smoothly with user's 0..100 material slider
  const glassT = Math.max(0, Math.min(1, effectiveLevel / 100))
  const islandSurfaceAlpha =
    resolvedTheme === 'light'
      ? Number((0.76 - glassT * 0.62).toFixed(3)) // 0.76 (solid) -> 0.14 (ultra-clear crystal glass!)
      : Number((0.88 - glassT * 0.62).toFixed(3)) // 0.88 (solid) -> 0.26 (crystal obsidian glass)
  const islandBaseFill =
    resolvedTheme === 'light'
      ? `rgba(255, 255, 255, ${islandSurfaceAlpha})`
      : `rgba(14, 18, 26, ${islandSurfaceAlpha})`
  const islandSheenAlpha =
    resolvedTheme === 'light'
      ? Number((0.22 - glassT * 0.12).toFixed(3))
      : Number((0.14 - glassT * 0.04).toFixed(3))
  const islandGlassBg =
    resolvedTheme === 'light'
      ? `linear-gradient(154deg, rgba(255, 255, 255, ${islandSheenAlpha}) 0%, rgba(255, 255, 255, 0.03) 48%, rgba(255, 255, 255, ${(islandSheenAlpha * 0.6).toFixed(3)}) 100%), ${islandBaseFill}`
      : `linear-gradient(154deg, rgba(255, 255, 255, ${islandSheenAlpha}) 0%, rgba(255, 255, 255, 0.02) 38%, rgba(255, 255, 255, 0.06) 100%), ${islandBaseFill}`
  const islandEarStroke =
    resolvedTheme === 'light' ? 'rgba(15, 23, 42, 0.14)' : 'rgba(255, 255, 255, 0.24)'

  const materialVars = useMemo(
    () =>
      computeButtonMaterialVars(effectiveLevel, {
        colorMode: glassColorMode,
        tintColor: glassTintColor,
        resolvedTheme
      }),
    [effectiveLevel, glassColorMode, glassTintColor, resolvedTheme]
  )

  const handleEnter = () => {
    if (leaveTimerRef.current) {
      window.clearTimeout(leaveTimerRef.current)
      leaveTimerRef.current = null
    }
    window.vinylAPI?.setIslandMouseIgnore(false)
    setExpanded(true)
  }

  const handleLeave = () => {
    if (scrubRatio !== null || dragStateRef.current.dragging) return
    if (leaveTimerRef.current) window.clearTimeout(leaveTimerRef.current)
    leaveTimerRef.current = window.setTimeout(() => {
      leaveTimerRef.current = null
      setExpanded(false)
      window.vinylAPI?.setIslandMouseIgnore(true)
    }, 180)
  }

  // Only start OS drag AFTER moving >= 5px on non-interactive surfaces (never arm drag on buttons/links/progress!)
  const handlePillPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    const target = e.target as HTMLElement
    if (
      target.closest(
        'button, .island-progress-track, .island-controls, .island-cover-btn, .island-title-link, .island-artist-link'
      )
    ) {
      return
    }
    dragStateRef.current = {
      armed: true,
      dragging: false,
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY
    }
  }

  const handlePillPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = dragStateRef.current
    if (!st.armed || st.dragging) return
    if (Math.hypot(e.clientX - st.startClientX, e.clientY - st.startClientY) >= 5) {
      st.dragging = true
      setDragging(true)
      try {
        e.currentTarget.setPointerCapture(e.pointerId)
      } catch {
        // ignore if pointer already released
      }
      // Main process polls screen.getCursorScreenPoint() at 125Hz -> 1:1 DPI-accurate, zero drift!
      window.vinylAPI?.beginIslandDrag()
    }
  }

  const handlePillPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = dragStateRef.current
    if (!st.armed && !st.dragging) return
    const wasDragging = st.dragging
    st.armed = false
    st.dragging = false
    st.pointerId = -1
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId)
      } catch {
        // ignore
      }
    }
    if (wasDragging) {
      setDragging(false)
      window.vinylAPI?.endIslandDrag()
    }
  }

  const computeRatio = (clientX: number): number => {
    const el = progressRef.current
    if (!el) return 0
    const rect = el.getBoundingClientRect()
    return Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)))
  }

  const handleProgressDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation()
    if (snap.duration <= 0) return
    e.currentTarget.setPointerCapture(e.pointerId)
    setScrubRatio(computeRatio(e.clientX))
  }

  const handleProgressMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return
    setScrubRatio(computeRatio(e.clientX))
  }

  const handleProgressUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }
    if (scrubRatio !== null && snap.duration > 0) {
      window.vinylAPI?.sendRemoteSeek(scrubRatio * snap.duration)
    }
    setScrubRatio(null)
  }

  const ratio =
    scrubRatio !== null
      ? scrubRatio
      : snap.duration > 0
        ? Math.max(0, Math.min(1, snap.currentTime / snap.duration))
        : 0
  const displayedTime = scrubRatio !== null ? scrubRatio * snap.duration : snap.currentTime
  const accent = snap.palette?.accent || '#38bdf8'

  // Live Lyric Resolution for Playing Compact Mode
  const effectiveLyricTime = Math.max(0, smoothTime + (lyricsData.lyricOffsetSec || 0))
  const activeLyricIdx = useMemo(
    () =>
      snap.isPlaying && lyricsData.lines.length > 0
        ? findActiveLyricIndex(lyricsData.lines, effectiveLyricTime)
        : -1,
    [snap.isPlaying, lyricsData.lines, effectiveLyricTime]
  )
  const activeLine =
    activeLyricIdx >= 0
      ? lyricsData.lines[activeLyricIdx]
      : snap.isPlaying && lyricsData.lines.length > 0
        ? lyricsData.lines[0]
        : null
  const fallbackTokens = useMemo(
    () => (activeLine && !activeLine.words?.length ? buildKaraokeTokens(activeLine.text) : []),
    [activeLine]
  )
  const lineEndTime = useMemo(() => {
    if (!activeLine) return 0
    return activeLyricIdx >= 0
      ? getLineVocalEndTime(lyricsData.lines, activeLyricIdx, snap.duration)
      : activeLine.time + 4.5
  }, [activeLine, activeLyricIdx, lyricsData.lines, snap.duration])

  const activeLineProgress = useMemo(() => {
    if (!activeLine || activeLyricIdx < 0) return 0
    const span = Math.max(0.8, lineEndTime - activeLine.time)
    return Math.max(0, Math.min(1, (effectiveLyricTime - activeLine.time) / span))
  }, [activeLine, activeLyricIdx, effectiveLyricTime, lineEndTime])

  const showLiveLyrics = Boolean(snap.isPlaying && snap.track && activeLine)
  const litColor = resolvedTheme === 'light' ? '#0f172a' : '#ffffff'
  const dimColor =
    resolvedTheme === 'light' ? 'rgba(15, 23, 42, 0.42)' : 'rgba(255, 255, 255, 0.46)'

  return (
    <div
      className={`island-stage ${docked ? 'is-docked' : ''}`}
      data-theme={resolvedTheme}
      data-btn-material={effectiveTier}
      data-glass-color={glassColorMode}
      style={
        {
          ...materialVars,
          '--lyric-font-weight': String(lyricFontWeight),
          '--island-glass-bg': islandGlassBg,
          '--island-ear-fill': islandBaseFill,
          '--island-ear-stroke': islandEarStroke
        } as React.CSSProperties
      }
    >
      <div
        className="island-scale-wrap"
        style={{
          transform: `scale(${islandScale.toFixed(3)})`,
          transformOrigin: 'center top'
        }}
      >
        <div
          className={`island-dock-shell skin-${islandSkin} ${docked ? 'is-docked' : ''} ${expanded ? 'is-expanded' : ''} ${justSnapped ? 'is-just-snapped' : ''}`}
        >
          <div
            className={`island-pill skin-${islandSkin} ${expanded ? 'is-expanded' : ''} ${snap.isPlaying ? 'is-playing' : ''} ${dragging ? 'is-dragging' : ''} ${docked ? 'is-docked' : ''} ${magnetPreview ? 'is-magnet-preview' : ''}`}
            style={{ '--island-accent': accent } as React.CSSProperties}
            onMouseEnter={handleEnter}
            onMouseLeave={handleLeave}
            onPointerDown={handlePillPointerDown}
            onPointerMove={handlePillPointerMove}
            onPointerUp={handlePillPointerUp}
          >
            {!expanded ? (
              islandSkin === 'vinyl-peek' ? (
                <div className="island-vinyl-peek-row">
                  <div className={`island-peek-disc ${snap.isPlaying ? 'spinning' : ''}`}>
                    <div className="island-peek-disc-grooves" />
                    <div className="island-peek-disc-art">
                      {snap.track?.coverUrl ? (
                        <CoverArt src={snap.track.coverUrl} alt={snap.track.title} thumb />
                      ) : (
                        <Disc3 size={16} />
                      )}
                    </div>
                    <div className="island-peek-disc-spindle" />
                  </div>
                  <div className="island-compact-center is-peek-text">
                    {showLiveLyrics && activeLine ? (
                      <>
                        <IslandScrollText
                          contentKey={`lrc-${activeLyricIdx}-${activeLine.text}`}
                          className="island-compact-main is-lyric"
                          progressRatio={activeLineProgress}
                        >
                          {activeLyricIdx >= 0 ? (
                            renderKaraokeLine(
                              activeLine,
                              effectiveLyricTime,
                              lineEndTime,
                              litColor,
                              dimColor,
                              fallbackTokens
                            )
                          ) : (
                            <span style={{ color: dimColor }}>{activeLine.text}</span>
                          )}
                        </IslandScrollText>
                        {lyricsData.showTranslation && activeLine.translation && (
                          <IslandScrollText
                            contentKey={`tr-${activeLyricIdx}-${activeLine.translation}`}
                            className="island-compact-sub is-lyric-trans"
                            progressRatio={activeLineProgress}
                          >
                            {activeLine.translation}
                          </IslandScrollText>
                        )}
                      </>
                    ) : (
                      <>
                        <IslandScrollText
                          contentKey={`title-${snap.track?.id ?? 'idle'}-${snap.track?.title ?? ''}`}
                          className="island-compact-main"
                        >
                          {snap.track ? snap.track.title : 'Vinyl'}
                        </IslandScrollText>
                        <IslandScrollText
                          contentKey={`artist-${snap.track?.id ?? 'idle'}-${snap.track?.artist ?? ''}`}
                          className="island-compact-sub"
                        >
                          {snap.track ? snap.track.artist : '未在播放'}
                        </IslandScrollText>
                      </>
                    )}
                  </div>
                </div>
              ) : islandSkin === 'ribbon' ? (
                <div className="island-ribbon-row">
                  <span className={`island-ribbon-dot ${snap.isPlaying ? 'live' : ''}`} />
                  <div className="island-compact-center">
                    {showLiveLyrics && activeLine ? (
                      <IslandScrollText
                        contentKey={`lrc-${activeLyricIdx}-${activeLine.text}`}
                        className="island-compact-main is-lyric"
                        progressRatio={activeLineProgress}
                      >
                        {activeLyricIdx >= 0 ? (
                          renderKaraokeLine(
                            activeLine,
                            effectiveLyricTime,
                            lineEndTime,
                            litColor,
                            dimColor,
                            fallbackTokens
                          )
                        ) : (
                          <span style={{ color: dimColor }}>{activeLine.text}</span>
                        )}
                      </IslandScrollText>
                    ) : (
                      <IslandScrollText
                        contentKey={`title-${snap.track?.id ?? 'idle'}-${snap.track?.title ?? ''}`}
                        className="island-compact-main"
                      >
                        {snap.track ? `${snap.track.title} · ${snap.track.artist}` : 'Vinyl · 未在播放'}
                      </IslandScrollText>
                    )}
                  </div>
                </div>
              ) : (
              <div className="island-compact-row">
                {/* Left: Square-Rounded Mini Cover */}
                <div className="island-mini-cover">
                  {snap.track?.coverUrl ? (
                    <CoverArt src={snap.track.coverUrl} alt={snap.track.title} thumb />
                  ) : (
                    <Disc3 size={14} className="island-mini-disc" />
                  )}
                </div>

                {/* Center: 2-Line Stack with smooth overflow scrolling */}
                <div className="island-compact-center">
                  {showLiveLyrics && activeLine ? (
                    <>
                      <IslandScrollText
                        contentKey={`lrc-${activeLyricIdx}-${activeLine.text}`}
                        className="island-compact-main is-lyric"
                        progressRatio={activeLineProgress}
                      >
                        {activeLyricIdx >= 0 ? (
                          renderKaraokeLine(
                            activeLine,
                            effectiveLyricTime,
                            lineEndTime,
                            litColor,
                            dimColor,
                            fallbackTokens
                          )
                        ) : (
                          <span style={{ color: dimColor }}>{activeLine.text}</span>
                        )}
                      </IslandScrollText>
                      {lyricsData.showTranslation && activeLine.translation && (
                        <IslandScrollText
                          contentKey={`tr-${activeLyricIdx}-${activeLine.translation}`}
                          className="island-compact-sub is-lyric-trans"
                          progressRatio={activeLineProgress}
                        >
                          {activeLine.translation}
                        </IslandScrollText>
                      )}
                    </>
                  ) : (
                    <>
                      <IslandScrollText
                        contentKey={`title-${snap.track?.id ?? 'idle'}-${snap.track?.title ?? ''}`}
                        className="island-compact-main"
                      >
                        {snap.track ? snap.track.title : 'Vinyl'}
                      </IslandScrollText>
                      <IslandScrollText
                        contentKey={`artist-${snap.track?.id ?? 'idle'}-${snap.track?.artist ?? ''}`}
                        className="island-compact-sub"
                      >
                        {snap.track ? snap.track.artist : '未在播放'}
                      </IslandScrollText>
                    </>
                  )}
                </div>

                {/* Right: Live Visualizer Bars */}
                <span className={`island-wave ${snap.isPlaying ? 'live' : ''}`} aria-hidden="true">
                  <i />
                  <i />
                  <i />
                  <i />
                </span>
              </div>
              )
            ) : (
            <div className="island-expanded-body">
              <div className="island-top-row">
                <button
                  type="button"
                  className="island-cover-btn"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation()
                    window.vinylAPI?.sendRemoteCommand('openAlbum')
                    setExpanded(false)
                    window.vinylAPI?.setIslandMouseIgnore(true)
                  }}
                  aria-label="进入当前专辑选歌界面"
                >
                  {snap.track?.coverUrl ? (
                    <CoverArt src={snap.track.coverUrl} alt={snap.track.title} thumb />
                  ) : (
                    <Disc3 size={20} />
                  )}
                </button>

                <div className="island-meta">
                  <button
                    type="button"
                    className="island-title-link"
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation()
                      window.vinylAPI?.sendRemoteCommand('openPlayer')
                      setExpanded(false)
                      window.vinylAPI?.setIslandMouseIgnore(true)
                    }}
                  >
                    {snap.track?.title ?? '未在播放'}
                  </button>
                  <button
                    type="button"
                    className="island-artist-link"
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation()
                      if (!snap.track) return
                      window.vinylAPI?.sendRemoteCommand('openArtist')
                      setExpanded(false)
                      window.vinylAPI?.setIslandMouseIgnore(true)
                    }}
                    disabled={!snap.track}
                  >
                    {snap.track?.artist ?? '打开 Vinyl 开始听歌'}
                  </button>
                </div>

                <div className="island-controls">
                  <button
                    type="button"
                    className={`island-ctrl-btn ${snap.track?.liked ? 'liked' : ''}`}
                    onClick={() => window.vinylAPI?.sendRemoteCommand('toggleLike')}
                    disabled={!snap.track}
                    aria-label={snap.track?.liked ? '取消喜欢' : '喜欢'}
                  >
                    <Heart size={13} fill={snap.track?.liked ? 'currentColor' : 'none'} />
                  </button>
                  <button
                    type="button"
                    className="island-ctrl-btn"
                    onClick={() => window.vinylAPI?.sendRemoteCommand('prev')}
                    aria-label="上一曲"
                  >
                    <SkipBack size={14} />
                  </button>
                  <button
                    type="button"
                    className="island-ctrl-btn is-play"
                    onClick={() => window.vinylAPI?.sendRemoteCommand('toggle')}
                    aria-label={snap.isPlaying ? '暂停' : '播放'}
                  >
                    {snap.isPlaying ? (
                      <Pause size={14} fill="currentColor" />
                    ) : (
                      <Play size={14} fill="currentColor" style={{ marginLeft: 1 }} />
                    )}
                  </button>
                  <button
                    type="button"
                    className="island-ctrl-btn"
                    onClick={() => window.vinylAPI?.sendRemoteCommand('next')}
                    aria-label="下一曲"
                  >
                    <SkipForward size={14} />
                  </button>
                </div>
              </div>

              <div className="island-progress-row">
                <span className="island-time">{formatDuration(displayedTime)}</span>
                <div
                  ref={progressRef}
                  className="island-progress-track"
                  onPointerDown={handleProgressDown}
                  onPointerMove={handleProgressMove}
                  onPointerUp={handleProgressUp}
                >
                  <div
                    className="island-progress-fill"
                    style={{ width: `${(ratio * 100).toFixed(2)}%` }}
                  />
                </div>
                <span className="island-time">{formatDuration(snap.duration)}</span>
              </div>
            </div>
          )}
          </div>

          {/* Single continuous outer rim along the seamless docked notch contour (ZERO vertical seam lines!) */}
          {docked && (expanded || islandSkin === 'classic') && (
            <svg className="island-dock-rim" aria-hidden="true">
              <path
                className={`island-dock-rim-path ${expanded ? 'is-expanded' : ''}`}
                fill="none"
                stroke="var(--island-ear-stroke)"
                strokeWidth="1.15"
              />
            </svg>
          )}
        </div>
      </div>
    </div>
  )
}
