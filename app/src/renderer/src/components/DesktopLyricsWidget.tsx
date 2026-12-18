import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  Languages,
  Lock,
  Move,
  Palette,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Type,
  X
} from 'lucide-react'
import { findActiveLyricIndex } from '../../../shared/lrcParser'
import {
  DEFAULT_DESKTOP_LYRICS,
  DEFAULT_PALETTE,
  type DesktopLyricsSnapshot,
  type DesktopLyricsTheme,
  type LyricLine
} from '../../../shared/types'

const THEME_CYCLE: DesktopLyricsTheme[] = ['ambient', 'contrast', 'warm_gold']

function resolveWordHighlightPercent(line: LyricLine, clockSec: number): number {
  if (!line.words || line.words.length === 0) return 100
  const first = line.words[0]
  const last = line.words[line.words.length - 1]
  const totalStart = first.time
  const totalEnd = Math.max(totalStart + 0.1, last.time + Math.max(0.05, last.duration))
  if (clockSec <= totalStart) return 0
  if (clockSec >= totalEnd) return 100
  return Math.max(0, Math.min(100, ((clockSec - totalStart) / (totalEnd - totalStart)) * 100))
}

export const DesktopLyricsWidget: React.FC = () => {
  const [snapshot, setSnapshot] = useState<DesktopLyricsSnapshot>({
    track: null,
    isPlaying: false,
    currentTime: 0,
    duration: 0,
    syncedAt: Date.now(),
    lines: [],
    lyricOffsetSec: 0,
    streamOffsetSec: 0,
    palette: DEFAULT_PALETTE,
    settings: DEFAULT_DESKTOP_LYRICS
  })
  const [locked, setLocked] = useState(false)
  const [hovering, setHovering] = useState(false)
  const [clockSec, setClockSec] = useState(0)

  const snapRef = useRef(snapshot)
  snapRef.current = snapshot

  useEffect(() => {
    let active = true
    void window.vinylAPI?.getDesktopLyricsSnapshot().then((initial) => {
      if (!active || !initial) return
      setSnapshot(initial)
      setLocked(Boolean(initial.settings?.locked))
    })
    void window.vinylAPI?.isDesktopLyricsLocked().then((l) => {
      if (active) setLocked(Boolean(l))
    })
    const offSnap = window.vinylAPI?.onDesktopLyricsSnapshot((next) => {
      setSnapshot(next)
      if (next.settings) setLocked(Boolean(next.settings.locked))
    })
    const offLock = window.vinylAPI?.onDesktopLyricsLockChanged((nextLocked) => {
      setLocked(Boolean(nextLocked))
    })
    return () => {
      active = false
      offSnap?.()
      offLock?.()
    }
  }, [])

  // Smooth 60fps local clock interpolation so word-by-word karaoke sweep stays fluid without IPC spam
  useEffect(() => {
    let raf = 0
    const tick = () => {
      const s = snapRef.current
      const elapsed = s.isPlaying ? Math.max(0, (Date.now() - s.syncedAt) / 1000) : 0
      const baseTime = Math.min(s.duration > 0 ? s.duration : 99999, s.currentTime + elapsed)
      const totalOffset = (s.streamOffsetSec || 0) + (s.lyricOffsetSec || 0)
      setClockSec(Math.max(0, baseTime + totalOffset))
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [])

  const settings = snapshot.settings ?? DEFAULT_DESKTOP_LYRICS
  const activeIdx = useMemo(
    () => findActiveLyricIndex(snapshot.lines, clockSec),
    [snapshot.lines, clockSec]
  )
  const activeLine = activeIdx >= 0 ? snapshot.lines[activeIdx] : null
  const nextLine =
    activeIdx >= 0 && activeIdx + 1 < snapshot.lines.length ? snapshot.lines[activeIdx + 1] : null

  const primaryFillColor =
    settings.theme === 'warm_gold'
      ? '#f7d894'
      : settings.theme === 'contrast'
        ? '#ffffff'
        : snapshot.palette?.accent || '#b7d6f7'

  const secondaryColor =
    settings.theme === 'warm_gold'
      ? 'rgba(255, 240, 204, 0.84)'
      : 'rgba(255, 255, 255, 0.84)'

  const cycleTheme = () => {
    const idx = THEME_CYCLE.indexOf(settings.theme)
    const nextTheme = THEME_CYCLE[(idx + 1) % THEME_CYCLE.length]
    void window.vinylAPI?.updateDesktopLyricsSettings({ theme: nextTheme })
  }

  const adjustFont = (delta: number) => {
    const next = Math.max(20, Math.min(42, (settings.fontSize || 28) + delta))
    void window.vinylAPI?.updateDesktopLyricsSettings({ fontSize: next })
  }

  const toggleTranslation = () => {
    void window.vinylAPI?.updateDesktopLyricsSettings({ showTranslation: !settings.showTranslation })
  }

  const lockClickThrough = () => {
    setHovering(false)
    void window.vinylAPI?.setDesktopLyricsLocked(true)
  }

  const showControls = !locked && hovering
  const displayPrimaryText =
    activeLine?.text ||
    (snapshot.track
      ? `${snapshot.track.title} — ${snapshot.track.artist}`
      : 'Vinyl · 桌面置顶歌词')
  const displaySubText = activeLine
    ? settings.showTranslation && activeLine.translation
      ? activeLine.translation
      : nextLine?.text || ''
    : ''

  return (
    <div
      className={`desktop-lyrics-root ${showControls ? 'is-hovering' : ''} ${locked ? 'is-locked' : ''}`}
      onMouseEnter={() => {
        if (!locked) setHovering(true)
      }}
      onMouseLeave={() => setHovering(false)}
    >
      {/* Sleek Hover Control Pill (hidden automatically when locked for mouse click-through) */}
      <div className={`desktop-lyrics-bar ${showControls ? 'visible' : ''}`}>
        <span className="dl-drag-grip" title="拖动调整桌面歌词位置">
          <Move size={13} />
        </span>

        <button
          className="dl-btn no-drag"
          onClick={() => window.vinylAPI?.sendRemoteCommand('prev')}
          title="上一曲"
        >
          <SkipBack size={13} />
        </button>

        <button
          className="dl-btn no-drag"
          onClick={() => window.vinylAPI?.sendRemoteCommand('toggle')}
          title={snapshot.isPlaying ? '暂停' : '播放'}
        >
          {snapshot.isPlaying ? <Pause size={13} /> : <Play size={13} />}
        </button>

        <button
          className="dl-btn no-drag"
          onClick={() => window.vinylAPI?.sendRemoteCommand('next')}
          title="下一曲"
        >
          <SkipForward size={13} />
        </button>

        <span className="dl-sep" />

        <button className="dl-btn no-drag" onClick={() => adjustFont(-2)} title="缩小字号">
          <Type size={11} />
        </button>
        <button className="dl-btn no-drag" onClick={() => adjustFont(2)} title="放大字号">
          <Type size={15} />
        </button>

        <button
          className="dl-btn no-drag"
          onClick={cycleTheme}
          title={`切换歌词配色（当前：${
            settings.theme === 'ambient'
              ? '动态取色'
              : settings.theme === 'warm_gold'
                ? '暖金复古'
                : '纯白高对比'
          }）`}
        >
          <Palette size={13} />
        </button>

        <button
          className={`dl-btn no-drag ${settings.showTranslation ? 'active' : ''}`}
          onClick={toggleTranslation}
          title={settings.showTranslation ? '隐藏翻译' : '显示双语翻译'}
        >
          <Languages size={13} />
        </button>

        <span className="dl-sep" />

        <button
          className="dl-btn no-drag"
          onClick={lockClickThrough}
          title={window.vinylAPI?.isMac ? '锁定鼠标穿透（可从菜单栏解锁）' : '锁定鼠标穿透（可从主窗口顶栏或系统托盘解锁）'}
        >
          <Lock size={13} />
        </button>

        <button
          className="dl-btn no-drag"
          onClick={() => void window.vinylAPI?.toggleDesktopLyrics()}
          title="关闭桌面歌词"
        >
          <X size={13} />
        </button>
      </div>

      {/* Main Dual-Line Karaoke Lyrics Display */}
      <div className="desktop-lyrics-stage">
        {activeLine?.words && activeLine.words.length > 0 ? (
          <div
            className="desktop-lyrics-primary"
            style={{
              fontSize: `${settings.fontSize || 28}px`
            }}
          >
            {activeLine.words.map((w, idx) => {
              const dur = Math.max(0.04, w.duration)
              const wordEnd = w.time + dur
              const pct =
                clockSec <= w.time
                  ? 0
                  : clockSec >= wordEnd
                    ? 100
                    : Math.round(((clockSec - w.time) / dur) * 100)
              return (
                <span
                  key={`${w.time}-${idx}`}
                  className="desktop-lyrics-word"
                  style={{
                    backgroundImage: `linear-gradient(90deg, ${primaryFillColor} ${pct}%, rgba(255,255,255,0.58) ${pct}%)`
                  }}
                >
                  {w.text}
                </span>
              )
            })}
          </div>
        ) : (
          <div
            className="desktop-lyrics-primary"
            style={{
              fontSize: `${settings.fontSize || 28}px`,
              color: primaryFillColor,
              opacity: activeLine
                ? 0.85 + 0.15 * (resolveWordHighlightPercent(activeLine, clockSec) / 100)
                : 0.9
            }}
          >
            {displayPrimaryText}
          </div>
        )}

        {displaySubText && (
          <div
            className="desktop-lyrics-sub"
            style={{
              fontSize: `${Math.max(13, Math.round((settings.fontSize || 28) * 0.54))}px`,
              color: secondaryColor
            }}
          >
            {displaySubText}
          </div>
        )}
      </div>
    </div>
  )
}
