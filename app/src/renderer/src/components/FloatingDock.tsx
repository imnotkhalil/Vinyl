import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  ChevronsLeft,
  Crosshair,
  Disc3,
  Heart,
  ListMusic,
  ListPlus,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Star
} from 'lucide-react'
import { useAppStore } from '../store/useAppStore'
import { formatDuration } from '../utils/formatTime'
import { CoverArt } from './CoverArt'

interface FloatingDockProps {
  onHoverChange?: (hovering: boolean) => void
  cinemaHidden?: boolean
}

/** Auto-scrolling marquee for overflowing title / artist+album lines; centers cleanly when text fits */
const MorphMarqueeText: React.FC<{
  text: string
  expanded: boolean
  variant?: 'title' | 'subtitle'
}> = ({ text, expanded, variant = 'title' }) => {
  const viewportRef = useRef<HTMLDivElement | null>(null)
  const measureRef = useRef<HTMLSpanElement | null>(null)
  const [overflowPx, setOverflowPx] = useState(0)

  useLayoutEffect(() => {
    const vp = viewportRef.current
    const el = measureRef.current
    if (!vp || !el) return
    const check = () => {
      const diff = el.scrollWidth - vp.clientWidth
      setOverflowPx(diff > 4 ? diff : 0)
    }
    check()
    const observer = new ResizeObserver(check)
    observer.observe(vp)
    return () => observer.disconnect()
  }, [text, expanded])

  const shouldScroll = expanded && overflowPx > 0
  const durationSec = Math.max(7.5, Math.min(22, text.length * 0.26 + 4.8))
  const isSub = variant === 'subtitle'

  return (
    <div
      ref={viewportRef}
      className={`morph-title-viewport ${isSub ? 'is-sub' : ''} ${shouldScroll ? 'is-scrolling' : ''}`}
      title={text}
    >
      <span
        ref={measureRef}
        className={isSub ? 'morph-sub-measure' : 'morph-title-measure'}
        aria-hidden="true"
      >
        {text}
      </span>
      {shouldScroll ? (
        <div
          className="morph-title-marquee-track"
          style={{ '--marquee-duration': `${durationSec.toFixed(1)}s` } as React.CSSProperties}
        >
          <span className={isSub ? 'morph-sub-item' : 'morph-title-item'}>{text}</span>
          <span className={isSub ? 'morph-sub-item' : 'morph-title-item'} aria-hidden="true">
            {text}
          </span>
        </div>
      ) : (
        <span className={isSub ? 'morph-sub-static' : 'morph-title-static'}>{text}</span>
      )}
    </div>
  )
}

export const FloatingDock: React.FC<FloatingDockProps> = ({
  onHoverChange,
  cinemaHidden = false
}) => {
  const activeView = useAppStore((s) => s.activeView)
  const currentTrack = useAppStore((s) => s.currentTrack)
  const isPlaying = useAppStore((s) => s.isPlaying)
  const currentTime = useAppStore((s) => s.currentTime)
  const duration = useAppStore((s) => s.duration)
  const shuffle = useAppStore((s) => s.shuffle)
  const repeatMode = useAppStore((s) => s.repeatMode)
  const showQueueDrawer = useAppStore((s) => s.showQueueDrawer)
  const pinPlayerDockExpanded = useAppStore((s) => s.settings.pinPlayerDockExpanded)

  const focusFirstAlbumOnShelf = useAppStore((s) => s.focusFirstAlbumOnShelf)
  const focusPlayingAlbumOnShelf = useAppStore((s) => s.focusPlayingAlbumOnShelf)
  const openPlayerView = useAppStore((s) => s.openPlayerView)
  const togglePlayPause = useAppStore((s) => s.togglePlayPause)
  const playNext = useAppStore((s) => s.playNext)
  const playPrev = useAppStore((s) => s.playPrev)
  const seekTo = useAppStore((s) => s.seekTo)
  const cyclePlaybackMode = useAppStore((s) => s.cyclePlaybackMode)
  const toggleLikeTrack = useAppStore((s) => s.toggleLikeTrack)
  const toggleFavoriteTrack = useAppStore((s) => s.toggleFavoriteTrack)
  const openPlaylistPicker = useAppStore((s) => s.openPlaylistPicker)
  const setShowQueueDrawer = useAppStore((s) => s.setShowQueueDrawer)

  const isPlayerView = activeView === 'player'
  const isCollageView = activeView === 'collage'

  // ---- Non-player standard capsule width tracking ----
  const innerRef = useRef<HTMLDivElement | null>(null)
  const [capsuleWidth, setCapsuleWidth] = useState<number | undefined>(undefined)

  useLayoutEffect(() => {
    if (isPlayerView || isCollageView) return
    const inner = innerRef.current
    if (!inner) return
    const updateWidth = () => {
      const next = Math.ceil(inner.getBoundingClientRect().width) + 28
      if (next > 80) setCapsuleWidth(next)
    }
    updateWidth()
    const observer = new ResizeObserver(updateWidth)
    observer.observe(inner)
    return () => observer.disconnect()
  }, [isPlayerView, isCollageView, currentTrack?.id])

  // ---- Dual-State Hover Pill (ONLY inside VinylPlayer; progress pill NEVER auto-hides!) ----
  const [playerExpanded, setPlayerExpanded] = useState(false)
  const [scrubRatio, setScrubRatio] = useState<number | null>(null)
  const [hoverTip, setHoverTip] = useState<{ x: number; y: number; sec: number } | null>(null)
  const scrubRatioRef = useRef<number | null>(null)
  const collapseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const progressBarRef = useRef<HTMLDivElement | null>(null)

  const effectiveDuration = duration > 0 ? duration : currentTrack?.duration ?? 0

  const isExpanded = isPlayerView && (pinPlayerDockExpanded || playerExpanded)

  useEffect(() => {
    setHoverTip(null)
  }, [isPlayerView, isCollageView, currentTrack?.id])

  useEffect(() => {
    if (!isPlayerView) {
      setPlayerExpanded(false)
      onHoverChange?.(false)
    } else {
      onHoverChange?.(isExpanded)
    }
  }, [isPlayerView, isExpanded, onHoverChange])

  useEffect(() => {
    return () => {
      if (collapseTimerRef.current) clearTimeout(collapseTimerRef.current)
    }
  }, [])

  const handlePlayerDockEnter = () => {
    if (collapseTimerRef.current) {
      clearTimeout(collapseTimerRef.current)
      collapseTimerRef.current = null
    }
    setPlayerExpanded(true)
  }

  const handlePlayerDockLeave = () => {
    if (scrubRatio !== null || pinPlayerDockExpanded) return
    if (collapseTimerRef.current) clearTimeout(collapseTimerRef.current)
    collapseTimerRef.current = setTimeout(() => {
      setPlayerExpanded(false)
    }, 220)
  }

  const ratioFromPointer = (clientX: number): number => {
    const bar = progressBarRef.current
    if (!bar) return 0
    const rect = bar.getBoundingClientRect()
    return Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)))
  }

  const updateHoverTip = (clientX: number, ratioOverride?: number) => {
    const bar = progressBarRef.current
    if (!bar || effectiveDuration <= 0 || !currentTrack) {
      setHoverTip(null)
      return
    }
    const rect = bar.getBoundingClientRect()
    const ratio =
      ratioOverride ?? Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)))
    const rawX = rect.left + ratio * rect.width
    const clampedX = Math.max(36, Math.min(window.innerWidth - 36, rawX))
    setHoverTip({
      x: clampedX,
      y: rect.top - 10,
      sec: ratio * effectiveDuration
    })
  }

  const handleProgressDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (effectiveDuration <= 0) return
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    const nextRatio = ratioFromPointer(e.clientX)
    scrubRatioRef.current = nextRatio
    setScrubRatio(nextRatio)
    updateHoverTip(e.clientX, nextRatio)
  }

  const handleProgressMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (effectiveDuration <= 0 || !currentTrack) return
    const nextRatio = ratioFromPointer(e.clientX)
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      scrubRatioRef.current = nextRatio
      setScrubRatio(nextRatio)
    }
    updateHoverTip(e.clientX, nextRatio)
  }

  const handleProgressLeave = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) return
    setHoverTip(null)
  }

  const handleProgressUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const hadCapture = e.currentTarget.hasPointerCapture(e.pointerId)
    if (hadCapture) {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }
    const finalRatio = scrubRatioRef.current ?? (hadCapture ? ratioFromPointer(e.clientX) : null)
    scrubRatioRef.current = null
    setScrubRatio(null)
    const bar = progressBarRef.current
    if (bar) {
      const rect = bar.getBoundingClientRect()
      const stillOver =
        e.clientX >= rect.left &&
        e.clientX <= rect.right &&
        e.clientY >= rect.top - 8 &&
        e.clientY <= rect.bottom + 8
      if (!stillOver) setHoverTip(null)
    } else {
      setHoverTip(null)
    }
    if (finalRatio !== null && effectiveDuration > 0) {
      seekTo(finalRatio * effectiveDuration)
    }
  }

  if (isCollageView) return null

  const liveRatio =
    scrubRatio !== null
      ? scrubRatio
      : effectiveDuration > 0
        ? Math.max(0, Math.min(1, currentTime / effectiveDuration))
        : 0
  const displayedTime = scrubRatio !== null ? scrubRatio * effectiveDuration : currentTime

  const scrubTooltipNode =
    hoverTip && currentTrack && effectiveDuration > 0
      ? createPortal(
          <div
            className={`dock-scrub-tooltip ${scrubRatio !== null ? 'is-scrubbing' : ''}`}
            style={{ left: hoverTip.x, top: hoverTip.y }}
            aria-hidden="true"
          >
            {formatDuration(hoverTip.sec)}
          </div>,
          document.body
        )
      : null

  // ---- Morphing Dual Pill on VinylPlayer (Always visible progress bar, fixed Prev/Next, marquee title, no volume) ----
  if (isPlayerView) {
    const artistAlbumSubtitle = currentTrack
      ? [currentTrack.artist, currentTrack.albumTitle].filter(Boolean).join(' · ')
      : ''

    return (
      <div
        className={`player-morph-dock-wrap ${isExpanded ? 'expanded' : ''} ${
          cinemaHidden ? 'is-cinema-hidden' : ''
        }`}
        onMouseEnter={handlePlayerDockEnter}
        onMouseLeave={handlePlayerDockLeave}
      >
        {/* Floating Upper Mini Action Pill: Heart | (AM Star) | Add to Playlist | Unified Mode (Shuffle/Repeat) */}
        <div className={`player-upper-pill ${isExpanded ? 'visible' : ''}`}>
          <button
            className={`upper-pill-btn ${currentTrack?.liked ? 'liked' : ''}`}
            onClick={() => {
              if (currentTrack) void toggleLikeTrack(currentTrack)
            }}
            title={
              currentTrack?.source === 'apple'
                ? currentTrack.liked
                  ? '已在 Apple Music 资料库（点击移出）'
                  : '同步添加到 Apple Music 资料库'
                : currentTrack?.liked
                  ? '已喜欢'
                  : '喜欢'
            }
          >
            <Heart size={15} fill={currentTrack?.liked ? 'currentColor' : 'none'} />
          </button>

          {currentTrack?.source === 'apple' && (
            <button
              className={`upper-pill-btn ${currentTrack.favorited ? 'liked' : ''}`}
              style={currentTrack.favorited ? { color: '#fa2d48' } : undefined}
              onClick={() => {
                void toggleFavoriteTrack(currentTrack)
              }}
              title={
                currentTrack.favorited
                  ? '已喜爱（同步于 Apple Music「喜爱的歌曲」，点击取消）'
                  : '喜爱（同步至 Apple Music「喜爱的歌曲」歌单）'
              }
              aria-label="Apple Music 喜爱"
            >
              <Star size={15} fill={currentTrack.favorited ? 'currentColor' : 'none'} />
            </button>
          )}

          <button
            className="upper-pill-btn"
            onClick={() => {
              if (currentTrack) openPlaylistPicker(currentTrack)
            }}
            disabled={!currentTrack}
            title="添加到歌单"
            aria-label="添加到歌单"
          >
            <ListPlus size={15} />
          </button>

          <button
            className={`upper-pill-btn ${shuffle || repeatMode !== 'off' ? 'active' : ''}`}
            onClick={cyclePlaybackMode}
            title={
              shuffle
                ? '随机播放（点击切换列表循环）'
                : repeatMode === 'one'
                  ? '单曲循环（点击切换随机播放）'
                  : repeatMode === 'all'
                    ? '列表循环（点击切换单曲循环）'
                    : '顺序播放（点击切换列表循环）'
            }
          >
            {shuffle ? (
              <Shuffle size={15} />
            ) : repeatMode === 'one' ? (
              <Repeat1 size={15} />
            ) : (
              <Repeat size={15} />
            )}
          </button>
        </div>

        {/* Main Morphing Bottom Capsule */}
        <div className={`player-main-pill ${isExpanded ? 'expanded' : ''}`}>
          {/* Left Circular White Play/Pause Button */}
          <button
            className={`morph-play-circle ${isExpanded ? 'visible' : ''}`}
            onClick={() => void togglePlayPause()}
            title={isPlaying ? '暂停' : '播放'}
          >
            {isPlaying ? (
              <Pause size={19} fill="currentColor" />
            ) : (
              <Play size={19} fill="currentColor" style={{ marginLeft: 2 }} />
            )}
          </button>

          {/* Center Column: Fixed [Prev] | Marquee Track Title + Artist·Album | Fixed [Next] + Scrubbable Progress Bar */}
          <div className="morph-center-col">
            <div className={`morph-title-row ${isExpanded ? 'visible' : ''}`}>
              <button
                className="morph-skip-btn"
                onClick={() => void playPrev()}
                title="上一曲"
                aria-label="上一曲"
              >
                <SkipBack size={15} />
              </button>

              <div className="morph-meta-stack">
                <MorphMarqueeText
                  text={currentTrack?.title ?? '未在播放'}
                  expanded={isExpanded}
                  variant="title"
                />
                {artistAlbumSubtitle && (
                  <MorphMarqueeText
                    text={artistAlbumSubtitle}
                    expanded={isExpanded}
                    variant="subtitle"
                  />
                )}
              </div>

              <button
                className="morph-skip-btn"
                onClick={() => void playNext()}
                title="下一曲"
                aria-label="下一曲"
              >
                <SkipForward size={15} />
              </button>
            </div>

            <div className="morph-progress-row">
              <span className="morph-time">{formatDuration(displayedTime)}</span>
              <div
                ref={progressBarRef}
                className="morph-progress-track"
                onPointerDown={handleProgressDown}
                onPointerMove={handleProgressMove}
                onPointerLeave={handleProgressLeave}
                onPointerUp={handleProgressUp}
                onPointerCancel={handleProgressUp}
                aria-label="拖动或点击调节播放进度"
              >
                <div
                  className="morph-progress-fill"
                  style={{ width: `${(liveRatio * 100).toFixed(2)}%` }}
                />
              </div>
              <span className="morph-time">{formatDuration(effectiveDuration)}</span>
            </div>
          </div>

          {/* Right Action: Queue (cleanly balanced opposite Play/Pause) */}
          <div className={`morph-right-actions single ${isExpanded ? 'visible' : ''}`}>
            <button
              className={`morph-icon-btn ${showQueueDrawer ? 'active' : ''}`}
              onClick={() => setShowQueueDrawer(!showQueueDrawer)}
              title="播放队列"
            >
              <ListMusic size={18} />
            </button>
          </div>
        </div>
        {scrubTooltipNode}
      </div>
    )
  }

  // ---- Non-Player Views: Bottom Liquid Glass Capsule with Left Return-First + Locate-Playing & Bottom Progress Bar ----
  return (
    <aside
      className="bottom-player-capsule"
      style={capsuleWidth ? { width: capsuleWidth } : undefined}
      aria-label="底部播放控制胶囊"
    >
      <div ref={innerRef} className="capsule-inner">
        <div className="capsule-left-nav">
          <button
            className="capsule-side-btn capsule-nav-btn"
            onClick={focusFirstAlbumOnShelf}
            title="返回第一张专辑"
            aria-label="返回第一张专辑"
          >
            <ChevronsLeft size={16.5} />
          </button>

          <button
            className="capsule-side-btn capsule-nav-btn"
            onClick={focusPlayingAlbumOnShelf}
            disabled={!currentTrack}
            title={currentTrack ? '定位到当前播放专辑' : '当前无正在播放的专辑'}
            aria-label="定位到当前播放专辑"
            style={{ opacity: currentTrack ? 1 : 0.34 }}
          >
            <Crosshair size={15} />
          </button>
        </div>

        <div className="capsule-divider" />

        <div
          className="capsule-now-playing"
          onClick={openPlayerView}
          title={currentTrack ? '点击进入黑胶播放界面' : '尚未选择曲目'}
          style={{ cursor: 'pointer' }}
        >
          <div className="capsule-cover">
            {currentTrack?.coverUrl ? (
              <CoverArt src={currentTrack.coverUrl} alt={currentTrack.title} thumb />
            ) : (
              <div className="capsule-cover-empty">
                <Disc3 size={18} className={isPlaying ? 'dock-mini-cover spinning' : ''} />
              </div>
            )}
          </div>

          <div className="capsule-meta">
            <div className="capsule-title">{currentTrack ? currentTrack.title : '未在播放'}</div>
            <div className="capsule-artist">
              {currentTrack ? currentTrack.artist : '从唱片架挑选一张黑胶'}
            </div>
          </div>
        </div>

        <div className="capsule-transport">
          <button
            className="capsule-skip-mini"
            onClick={() => void playPrev()}
            disabled={!currentTrack}
            title="上一曲"
            style={{ opacity: currentTrack ? 1 : 0.35 }}
          >
            <SkipBack size={15} />
          </button>

          <button
            className="capsule-play-mini"
            onClick={() => void togglePlayPause()}
            disabled={!currentTrack}
            title={isPlaying ? '暂停' : '播放'}
            style={{ opacity: currentTrack ? 1 : 0.4 }}
          >
            {isPlaying ? (
              <Pause size={16} fill="currentColor" />
            ) : (
              <Play size={16} fill="currentColor" />
            )}
          </button>

          <button
            className="capsule-skip-mini"
            onClick={() => void playNext()}
            disabled={!currentTrack}
            title="下一曲"
            style={{ opacity: currentTrack ? 1 : 0.35 }}
          >
            <SkipForward size={15} />
          </button>
        </div>

        <div className="capsule-divider" />

        <button
          className={`capsule-side-btn ${showQueueDrawer ? 'active' : ''}`}
          onClick={() => setShowQueueDrawer(!showQueueDrawer)}
          title="播放队列"
        >
          <ListMusic size={18} />
        </button>
      </div>

      {/* Illuminated Glowing Progress Bar (matches video: luminous white filament + blooming glowing orb on hover/scrub) */}
      <div
        ref={progressBarRef}
        className={`capsule-progress-bar ${currentTrack && effectiveDuration > 0 ? 'is-interactive' : ''} ${
          scrubRatio !== null ? 'is-scrubbing' : ''
        }`}
        onPointerDown={handleProgressDown}
        onPointerMove={handleProgressMove}
        onPointerLeave={handleProgressLeave}
        onPointerUp={handleProgressUp}
        onPointerCancel={handleProgressUp}
        aria-label={
          currentTrack && effectiveDuration > 0
            ? `${formatDuration(displayedTime)} / ${formatDuration(effectiveDuration)} 调节播放进度`
            : '播放进度'
        }
      >
        <div className="capsule-progress-track">
          <div
            className="capsule-progress-fill"
            style={{ width: `${(liveRatio * 100).toFixed(2)}%` }}
          />
          {currentTrack && effectiveDuration > 0 && (
            <div
              className="capsule-progress-thumb"
              style={{ left: `${(liveRatio * 100).toFixed(2)}%` }}
              aria-hidden="true"
            />
          )}
        </div>
      </div>
      {scrubTooltipNode}
    </aside>
  )
}
