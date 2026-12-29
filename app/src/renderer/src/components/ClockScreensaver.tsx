import React, { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { SlidersHorizontal, Sparkles } from 'lucide-react'
import { findActiveLyricIndex, getLineVocalEndTime } from '../../../shared/lrcParser'
import type {
  BackdropStyle,
  ClockScreensaverStyle,
  ClockScreensaverVinylMode,
  LyricLine,
  PaletteTheme,
  Track,
  VinylMaterial
} from '../../../shared/types'
import { CoverArt } from './CoverArt'
import { FluidBackdrop } from './FluidBackdrop'
import { buildKaraokeTokens, renderKaraokeLine, useMonotonicPlaybackTime } from './LyricsOverlay'
import { VinylDisc } from './VinylDisc'

interface ClockScreensaverProps {
  open: boolean
  track: Track | null
  motionCoverUrl?: string | null
  isPlaying: boolean
  currentTime: number
  duration: number
  lines: LyricLine[]
  showTranslation: boolean
  palette: PaletteTheme
  vinylMaterial: VinylMaterial
  backdropStyle: BackdropStyle
  clockStyle: ClockScreensaverStyle
  clockScale: number
  fontScale: number
  vinylMode: ClockScreensaverVinylMode
  showLyrics: boolean
  onChangeClockStyle: (style: ClockScreensaverStyle) => void
  onChangeClockScale: (scale: number, commit: boolean) => void
  onChangeFontScale: (scale: number, commit: boolean) => void
  onChangeVinylMode: (mode: ClockScreensaverVinylMode) => void
  onChangeShowLyrics: (show: boolean) => void
  onChangeBackdropStyle: (style: BackdropStyle) => void
  onClose: () => void
}

const WEEKDAYS_ZH = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']

const CLOCK_STYLE_OPTIONS: Array<{ id: ClockScreensaverStyle; label: string }> = [
  { id: 'frosted', label: '经典玻璃' },
  { id: 'frosted-crystal', label: '冰晶折射' },
  { id: 'liquid-chrome', label: '液态金属' },
  { id: 'brushed-gold', label: '香槟鎏金' },
  { id: 'aurora-prism', label: '极光棱镜' },
  { id: 'porcelain', label: '温润陶瓷' },
  { id: 'hollow', label: '镂空描边' },
  { id: 'double-hollow', label: '双层镂空' },
  { id: 'editorial', label: '衬线优雅' },
  { id: 'neon', label: '霓虹氛围' },
  { id: 'monolith', label: '极简厚重' },
  { id: 'dot-matrix', label: '复古点阵' }
]

const CLOCK_SCALE_PRESETS = [80, 100, 125, 150]
const FONT_SCALE_PRESETS = [80, 100, 125, 150]

const BACKDROP_OPTIONS: Array<{ id: BackdropStyle; label: string }> = [
  { id: 'liquid', label: '液态丝绸' },
  { id: 'prism', label: '棱镜色散' },
  { id: 'ripple', label: '静谧水波' },
  { id: 'bokeh', label: '暗房焦外' },
  { id: 'obsidian_magma', label: '黑曜琉璃流脉' },
  { id: 'ink_smoke', label: '液态水墨彩烟' },
  { id: 'ink_gold', label: '鎏金等高线' },
  { id: 'caustics', label: '深海焦散' },
  { id: 'aurora_veil', label: '极光丝幕' },
  { id: 'eclipse_halo', label: '日蚀曜环' }
]

const VINYL_MODE_OPTIONS: Array<{ id: ClockScreensaverVinylMode; label: string }> = [
  { id: 'both', label: '黑胶+封面' },
  { id: 'cover', label: '仅专辑封面' },
  { id: 'hidden', label: '隐藏唱片' }
]

/**
 * iOS Lock-Screen / Apple StandBy Depth-Layered Gallery Clock Screensaver:
 * - Mounted via Portal into document.body (z-index: 150)
 * - Mouse cursor & bottom-right exit/customize buttons automatically hide after 2s of stillness
 * - Dedicated bottom-right customize popover for clock materials, clock size, text size, and optical backdrop
 */
export const ClockScreensaver: React.FC<ClockScreensaverProps> = ({
  open,
  track,
  motionCoverUrl,
  isPlaying,
  currentTime,
  duration,
  lines,
  showTranslation,
  palette,
  vinylMaterial,
  backdropStyle,
  clockStyle,
  clockScale,
  fontScale,
  vinylMode,
  showLyrics,
  onChangeClockStyle,
  onChangeClockScale,
  onChangeFontScale,
  onChangeVinylMode,
  onChangeShowLyrics,
  onChangeBackdropStyle,
  onClose
}) => {
  const [rendered, setRendered] = useState(open)
  const [exiting, setExiting] = useState(false)
  const [now, setNow] = useState(() => new Date())
  const [cursorHidden, setCursorHidden] = useState(false)
  const [panelOpen, setPanelOpen] = useState(false)
  const idleTimerRef = useRef<number | null>(null)
  const lastMouseRef = useRef<{ x: number; y: number }>({ x: -1, y: -1 })
  const panelOpenRef = useRef(panelOpen)
  panelOpenRef.current = panelOpen
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  // Smooth enter & exit presence lifecycle (keeps overlay mounted during 460ms exit dissolve)
  useEffect(() => {
    if (open) {
      setRendered(true)
      setExiting(false)
      return
    }
    if (!rendered) return
    setPanelOpen(false)
    setCursorHidden(false)
    setExiting(true)
    const timer = window.setTimeout(() => {
      setRendered(false)
      setExiting(false)
    }, 460)
    return () => window.clearTimeout(timer)
  }, [open, rendered])

  useEffect(() => {
    if (!open) {
      setPanelOpen(false)
      return
    }
    setNow(new Date())
    setCursorHidden(false)
    lastMouseRef.current = { x: -1, y: -1 }

    const tickTimer = window.setInterval(() => {
      setNow(new Date())
    }, 1000)

    const armCursorFade = () => {
      if (idleTimerRef.current) {
        window.clearTimeout(idleTimerRef.current)
        idleTimerRef.current = null
      }
      setCursorHidden(false)
      if (!panelOpenRef.current) {
        idleTimerRef.current = window.setTimeout(() => {
          if (!panelOpenRef.current) {
            setCursorHidden(true)
          }
        }, 2000)
      }
    }

    armCursorFade()

    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        if (panelOpenRef.current) {
          setPanelOpen(false)
        } else {
          onCloseRef.current()
        }
      }
    }
    const handleMove = (e: MouseEvent) => {
      const prev = lastMouseRef.current
      if (prev.x >= 0 && Math.hypot(e.clientX - prev.x, e.clientY - prev.y) < 2) return
      lastMouseRef.current = { x: e.clientX, y: e.clientY }
      armCursorFade()
    }

    window.addEventListener('keydown', handleKey, true)
    window.addEventListener('mousemove', handleMove)
    return () => {
      window.clearInterval(tickTimer)
      if (idleTimerRef.current) {
        window.clearTimeout(idleTimerRef.current)
        idleTimerRef.current = null
      }
      window.removeEventListener('keydown', handleKey, true)
      window.removeEventListener('mousemove', handleMove)
    }
  }, [open])

  // Re-arm the 2-second fade immediately when closing the customize popover
  useEffect(() => {
    if (!open) return
    if (idleTimerRef.current) {
      window.clearTimeout(idleTimerRef.current)
      idleTimerRef.current = null
    }
    if (panelOpen) {
      setCursorHidden(false)
      return
    }
    idleTimerRef.current = window.setTimeout(() => {
      setCursorHidden(true)
    }, 2000)
  }, [open, panelOpen])

  const smoothTime = useMonotonicPlaybackTime(currentTime, isPlaying, rendered && lines.length > 0)
  const activeIdx = useMemo(
    () => (rendered && lines.length > 0 ? findActiveLyricIndex(lines, smoothTime) : -1),
    [rendered, lines, smoothTime]
  )
  const activeLine = activeIdx >= 0 ? lines[activeIdx] : lines[0] ?? null
  const fallbackTokens = useMemo(
    () => (activeLine && !activeLine.words?.length ? buildKaraokeTokens(activeLine.text) : []),
    [activeLine]
  )
  const lineEndTime = useMemo(() => {
    if (!activeLine) return 0
    return activeIdx >= 0 ? getLineVocalEndTime(lines, activeIdx, duration) : activeLine.time + 4.5
  }, [activeLine, activeIdx, lines, duration])

  if (!rendered) return null

  const hh = String(now.getHours()).padStart(2, '0')
  const mm = String(now.getMinutes()).padStart(2, '0')
  const timeText = `${hh}:${mm}`
  const dateLabel = `${now.getMonth() + 1}月${now.getDate()}日 · ${WEEKDAYS_ZH[now.getDay()]}`
  const clampedScale = Math.max(60, Math.min(160, Math.round(clockScale || 100)))
  const scaleFactor = clampedScale / 100
  const clampedFontScale = Math.max(70, Math.min(160, Math.round(fontScale || 100)))
  const fontScaleFactor = clampedFontScale / 100

  return createPortal(
    <div
      className={`clock-screensaver-overlay ${cursorHidden ? 'is-cursor-hidden' : ''} ${
        exiting ? 'is-exiting' : ''
      }`}
      style={
        {
          '--clock-font-scale': fontScaleFactor.toFixed(3)
        } as React.CSSProperties
      }
      onClick={() => {
        if (exiting) return
        if (panelOpen) setPanelOpen(false)
        else onClose()
      }}
      role="dialog"
      aria-label="景深大时钟待机屏保"
    >
      <FluidBackdrop colors={palette.meshColors} isPlaying={isPlaying} styleMode={backdropStyle} />
      <div className="clock-screensaver-vignette" aria-hidden="true" />

      {/* Bottom-Right Dedicated Clock & Text Customizer Control (auto-fades after 2s idle along with cursor) */}
      <div
        className={`clock-hud-corner ${cursorHidden && !panelOpen ? 'is-hidden' : ''}`}
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          className={`clock-hud-btn ${panelOpen ? 'active' : ''}`}
          onClick={() => setPanelOpen((v) => !v)}
          title="调整时钟与文字样式"
          aria-label="调整时钟与文字样式"
        >
          <SlidersHorizontal size={16} />
        </button>

        {panelOpen && (
          <div className="clock-customizer-popover">
            <div className="clock-pop-section">
              <div className="clock-pop-head">
                <Sparkles size={13} />
                <span>时钟材质与样式</span>
              </div>
              <div className="clock-pop-grid cols-3">
                {CLOCK_STYLE_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    className={`clock-pop-chip ${clockStyle === opt.id ? 'active' : ''}`}
                    onClick={() => onChangeClockStyle(opt.id)}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="clock-pop-section">
              <div className="clock-pop-head">
                <span>时钟大小</span>
                <span className="clock-pop-badge">{clampedScale}%</span>
              </div>
              <input
                type="range"
                min={60}
                max={160}
                step={1}
                value={clampedScale}
                onChange={(e) => onChangeClockScale(Number(e.target.value), false)}
                onPointerUp={(e) =>
                  onChangeClockScale(Number((e.target as HTMLInputElement).value), true)
                }
                onKeyUp={(e) =>
                  onChangeClockScale(Number((e.target as HTMLInputElement).value), true)
                }
                className="clock-size-range"
                aria-label="时钟大小缩放（60%-160%）"
              />
              <div className="clock-pop-grid cols-4">
                {CLOCK_SCALE_PRESETS.map((pct) => (
                  <button
                    key={pct}
                    type="button"
                    className={`clock-pop-chip ${clampedScale === pct ? 'active' : ''}`}
                    onClick={() => onChangeClockScale(pct, true)}
                  >
                    {pct}%
                  </button>
                ))}
              </div>
            </div>

            <div className="clock-pop-section">
              <div className="clock-pop-head">
                <span>文字大小</span>
                <span className="clock-pop-badge">{clampedFontScale}%</span>
              </div>
              <input
                type="range"
                min={70}
                max={160}
                step={1}
                value={clampedFontScale}
                onChange={(e) => onChangeFontScale(Number(e.target.value), false)}
                onPointerUp={(e) =>
                  onChangeFontScale(Number((e.target as HTMLInputElement).value), true)
                }
                onKeyUp={(e) =>
                  onChangeFontScale(Number((e.target as HTMLInputElement).value), true)
                }
                className="clock-size-range"
                aria-label="屏保文字大小缩放（70%-160%）"
              />
              <div className="clock-pop-grid cols-4">
                {FONT_SCALE_PRESETS.map((pct) => (
                  <button
                    key={pct}
                    type="button"
                    className={`clock-pop-chip ${clampedFontScale === pct ? 'active' : ''}`}
                    onClick={() => onChangeFontScale(pct, true)}
                  >
                    {pct}%
                  </button>
                ))}
              </div>
            </div>

            <div className="clock-pop-section">
              <div className="clock-pop-head">
                <span>黑胶唱片显示</span>
              </div>
              <div className="clock-pop-grid cols-3">
                {VINYL_MODE_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    className={`clock-pop-chip ${vinylMode === opt.id ? 'active' : ''}`}
                    onClick={() => onChangeVinylMode(opt.id)}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="clock-pop-section">
              <div className="clock-pop-head">
                <span>屏保歌词</span>
              </div>
              <div className="clock-pop-grid cols-2">
                <button
                  type="button"
                  className={`clock-pop-chip ${showLyrics ? 'active' : ''}`}
                  onClick={() => onChangeShowLyrics(true)}
                >
                  显示歌词
                </button>
                <button
                  type="button"
                  className={`clock-pop-chip ${!showLyrics ? 'active' : ''}`}
                  onClick={() => onChangeShowLyrics(false)}
                >
                  隐藏歌词
                </button>
              </div>
            </div>

            <div className="clock-pop-section">
              <div className="clock-pop-head">
                <span>光学背景</span>
              </div>
              <div className="clock-pop-grid cols-2">
                {BACKDROP_OPTIONS.map((bg) => (
                  <button
                    key={bg.id}
                    type="button"
                    className={`clock-pop-chip ${backdropStyle === bg.id ? 'active' : ''}`}
                    onClick={() => onChangeBackdropStyle(bg.id)}
                  >
                    {bg.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Middle Depth Layer: Monumental iOS-Style Clock Behind the Record */}
      <div
        className="clock-depth-hero"
        style={
          {
            '--clock-scale': scaleFactor.toFixed(3),
            '--clock-accent': palette.accent
          } as React.CSSProperties
        }
      >
        <div className="clock-depth-date">{dateLabel}</div>
        <div
          className={`clock-depth-digits clock-style-${clockStyle}`}
          data-text={timeText}
        >
          <span>{hh}</span>
          <span className="clock-depth-colon">:</span>
          <span>{mm}</span>
        </div>

        {/* Foreground Depth Occlusion Layer: Optional Spinning Vinyl + Floating Album Sleeve */}
        {vinylMode !== 'hidden' && (
          <div className={`clock-depth-subject ${vinylMode === 'cover' ? 'is-cover-only' : ''}`}>
            {vinylMode === 'both' && (
              <div className="clock-subject-disc">
                <VinylDisc
                  track={track}
                  isPlaying={isPlaying}
                  material={vinylMaterial}
                  palette={palette}
                />
              </div>
            )}
            {track?.coverUrl && (
              <div className="clock-subject-sleeve">
                <CoverArt
                  src={track.coverUrl}
                  motionUrl={motionCoverUrl}
                  alt={track.title}
                  highRes
                  eager
                />
              </div>
            )}
          </div>
        )}
      </div>

      {/* Pure Minimalist Live Karaoke Lyric Strip (toggleable in customizer popover) */}
      {showLyrics && activeLine && (
        <div className="clock-depth-footer">
          <div key={activeIdx} className="clock-depth-lyric">
            <div className="clock-depth-lyric-main apple-lyric-main karaoke-lit">
              {activeIdx >= 0 ? (
                renderKaraokeLine(
                  activeLine,
                  smoothTime,
                  lineEndTime,
                  '#ffffff',
                  'rgba(255, 255, 255, 0.38)',
                  fallbackTokens
                )
              ) : (
                <span style={{ color: 'rgba(255,255,255,0.52)' }}>{activeLine.text}</span>
              )}
            </div>
            {showTranslation && activeLine.translation && (
              <div className="clock-depth-lyric-trans">{activeLine.translation}</div>
            )}
          </div>
        </div>
      )}
    </div>,
    document.body
  )
}
