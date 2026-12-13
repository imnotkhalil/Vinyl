import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowUpRight,
  Crosshair,
  Dices,
  Disc3,
  Heart,
  ListPlus,
  Loader2,
  Music2,
  Pause,
  Play,
  Repeat,
  Repeat1,
  RotateCw,
  Search,
  Shuffle,
  SkipBack,
  SkipForward,
  Sparkles,
  X
} from 'lucide-react'
import { findActiveLyricIndex, getLineVocalEndTime } from '../../../shared/lrcParser'
import type { Album, LyricLine, Track } from '../../../shared/types'
import { useAppStore } from '../store/useAppStore'
import { formatDuration } from '../utils/formatTime'
import { isWindowBackgrounded, subscribeWindowVisibility } from '../utils/windowVisibility'
import { CoverArt } from './CoverArt'
import {
  buildKaraokeTokens,
  renderKaraokeLine,
  useMonotonicPlaybackTime
} from './LyricsOverlay'

interface BentoSlot {
  c: number
  r: number
  w: number
  h: number
  hero?: boolean
}

const SUPER_COLS = 8
const SUPER_ROWS = 6

// Exact 8x6 = 48-cell center block: 100% pure square tiles (3x3 hero, 2x2, 1x1)
const CENTER_BLOCK_SLOTS: BentoSlot[] = [
  { c: 2, r: 1, w: 3, h: 3, hero: true },
  { c: 0, r: 0, w: 2, h: 2 },
  { c: 2, r: 0, w: 1, h: 1 },
  { c: 3, r: 0, w: 1, h: 1 },
  { c: 4, r: 0, w: 1, h: 1 },
  { c: 5, r: 0, w: 1, h: 1 },
  { c: 6, r: 0, w: 2, h: 2 },
  { c: 0, r: 2, w: 2, h: 2 },
  { c: 5, r: 1, w: 1, h: 1 },
  { c: 5, r: 2, w: 1, h: 1 },
  { c: 5, r: 3, w: 1, h: 1 },
  { c: 6, r: 2, w: 2, h: 2 },
  { c: 0, r: 4, w: 2, h: 2 },
  { c: 2, r: 4, w: 2, h: 2 },
  { c: 4, r: 4, w: 1, h: 1 },
  { c: 4, r: 5, w: 1, h: 1 },
  { c: 5, r: 4, w: 2, h: 2 },
  { c: 7, r: 4, w: 1, h: 1 },
  { c: 7, r: 5, w: 1, h: 1 }
]

// Exact 8x6 = 48-cell surrounding block: 100% pure square tiles (eight 2x2 + sixteen 1x1 = 24 slots)
const SURROUND_BLOCK_SLOTS: BentoSlot[] = [
  { c: 0, r: 0, w: 2, h: 2 },
  { c: 2, r: 0, w: 1, h: 1 },
  { c: 3, r: 0, w: 1, h: 1 },
  { c: 4, r: 0, w: 2, h: 2 },
  { c: 6, r: 0, w: 1, h: 1 },
  { c: 7, r: 0, w: 1, h: 1 },
  { c: 2, r: 1, w: 2, h: 2 },
  { c: 6, r: 1, w: 2, h: 2 },
  { c: 0, r: 2, w: 1, h: 1 },
  { c: 1, r: 2, w: 1, h: 1 },
  { c: 4, r: 2, w: 1, h: 1 },
  { c: 5, r: 2, w: 1, h: 1 },
  { c: 0, r: 3, w: 2, h: 2 },
  { c: 2, r: 3, w: 1, h: 1 },
  { c: 3, r: 3, w: 1, h: 1 },
  { c: 4, r: 3, w: 2, h: 2 },
  { c: 6, r: 3, w: 1, h: 1 },
  { c: 7, r: 3, w: 1, h: 1 },
  { c: 2, r: 4, w: 2, h: 2 },
  { c: 6, r: 4, w: 2, h: 2 },
  { c: 0, r: 5, w: 1, h: 1 },
  { c: 1, r: 5, w: 1, h: 1 },
  { c: 4, r: 5, w: 1, h: 1 },
  { c: 5, r: 5, w: 1, h: 1 }
]

const CENTER_NON_HERO_COUNT = CENTER_BLOCK_SLOTS.length - 1 // 18
const SURROUND_SLOT_COUNT = SURROUND_BLOCK_SLOTS.length // 24

const SPIRAL_BLOCK_LIMIT = 121
const SPIRAL_COORDS: Array<{ tx: number; ty: number }> = []
const SPIRAL_INDEX_MAP = new Map<string, number>()

;(function buildSpiralTable() {
  let x = 0
  let y = 0
  SPIRAL_COORDS.push({ tx: 0, ty: 0 })
  SPIRAL_INDEX_MAP.set('0:0', 0)
  let step = 1
  const dirs = [
    [1, 0],
    [0, 1],
    [-1, 0],
    [0, -1]
  ]
  let dirIdx = 0
  while (SPIRAL_COORDS.length < SPIRAL_BLOCK_LIMIT) {
    for (let repeat = 0; repeat < 2; repeat++) {
      const [dx, dy] = dirs[dirIdx % 4]
      for (let s = 0; s < step; s++) {
        x += dx
        y += dy
        const idx = SPIRAL_COORDS.length
        SPIRAL_COORDS.push({ tx: x, ty: y })
        SPIRAL_INDEX_MAP.set(`${x}:${y}`, idx)
        if (SPIRAL_COORDS.length >= SPIRAL_BLOCK_LIMIT) return
      }
      dirIdx++
    }
    step++
  }
})()

function hashCoord(tx: number, ty: number, slotIdx: number, seed: number): number {
  let h =
    Math.imul(tx + 374761393, 668265263) ^
    Math.imul(ty + 1274126177, 2246822519) ^
    Math.imul(slotIdx + 1, 2654435761) ^
    Math.imul(seed + 11, 3266489917)
  h = Math.imul(h ^ (h >>> 15), 2246822519)
  h = Math.imul(h ^ (h >>> 13), 3266489917)
  return (h ^ (h >>> 16)) >>> 0
}

function getSurroundSlots(tx: number, ty: number): BentoSlot[] {
  const flipX = ((tx ^ ty) & 1) !== 0
  const flipY = ((tx * 3 + ty) & 2) !== 0
  if (!flipX && !flipY) return SURROUND_BLOCK_SLOTS
  return SURROUND_BLOCK_SLOTS.map((s) => ({
    c: flipX ? SUPER_COLS - s.c - s.w : s.c,
    r: flipY ? SUPER_ROWS - s.r - s.h : s.r,
    w: s.w,
    h: s.h
  }))
}

interface MacroRange {
  minTx: number
  maxTx: number
  minTy: number
  maxTy: number
}

function normalizeCoverIdentity(url?: string): string {
  if (!url) return ''
  return url
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/\?.*$/, '')
    .replace(/t002r\d+x\d+m000/i, 't002r0x0m000')
    .replace(/\/\d{3,4}x\d{3,4}(bb)?\./i, '/0x0.')
}

function normalizeAlbumKey(title?: string): string {
  return (title ?? '')
    .toLowerCase()
    .replace(/[\s\-_·・()（）[\]【】'’"`~!@#$%^&*+=,.;:?/\\|]+/g, '')
}

function matchesTrackAlbum(alb: Album, tr: Track): boolean {
  if (alb.id === tr.albumId) return true
  const aCover = normalizeCoverIdentity(alb.coverUrl)
  const tCover = normalizeCoverIdentity(tr.coverUrl)
  if (aCover && tCover && aCover === tCover) return true
  const aTitle = normalizeAlbumKey(alb.title)
  const tTitle = normalizeAlbumKey(tr.albumTitle)
  if (aTitle && tTitle && aTitle === tTitle) {
    const aArtist = normalizeAlbumKey(alb.artist)
    const tArtist = normalizeAlbumKey(tr.artist)
    if (!aArtist || !tArtist || aArtist.includes(tArtist) || tArtist.includes(aArtist)) {
      return true
    }
  }
  return false
}

interface AlbumWallLocation {
  tileKey: string
  tx: number
  ty: number
  cx: number
  cy: number
  w: number
  h: number
}

interface CollageSearchHit {
  key: string
  kind: 'song' | 'album'
  title: string
  subtitle: string
  coverUrl?: string
  album: Album
  track?: Track
}

function computeCellSize(): number {
  if (typeof window === 'undefined') return 160
  return Math.round(Math.max(142, Math.min(176, window.innerHeight * 0.168)))
}

function normalizeMatch(text?: string): string {
  return (text ?? '').trim().toLowerCase()
}

function resolveCrispCoverUrl(src?: string): string | undefined {
  if (!src) return undefined
  if (src.includes('y.gtimg.cn/music/photo_new/T002R')) {
    return src.replace(/T002R\d+x\d+M000/, 'T002R800x800M000')
  }
  if (src.includes('music.126.net') && src.includes('?param=')) {
    return src.replace(/\?param=\d+y\d+/, '?param=800y800')
  }
  return src
}

function resolveTileCoverUrl(src: string | undefined, isLarge: boolean): string | undefined {
  if (!src) return undefined
  if (!isLarge) {
    if (src.includes('y.gtimg.cn/music/photo_new/T002R')) {
      return src.replace(/T002R\d+x\d+M000/, 'T002R300x300M000')
    }
    if (src.includes('music.126.net') && src.includes('?param=')) {
      return src.replace(/\?param=\d+y\d+/, '?param=320y320')
    }
  }
  return src
}

function predecodeTileUrl(url?: string, timeoutMs = 110): Promise<void> {
  if (!url) return Promise.resolve()
  return new Promise((resolve) => {
    const img = new Image()
    let settled = false
    const done = () => {
      if (settled) return
      settled = true
      window.clearTimeout(timer)
      img.onload = null
      img.onerror = null
      resolve()
    }
    const timer = window.setTimeout(done, timeoutMs)
    img.onload = () => {
      if (typeof img.decode === 'function') {
        void img.decode().then(done, done)
      } else {
        done()
      }
    }
    img.onerror = done
    img.src = url
    if (img.complete && img.naturalWidth > 0) {
      if (typeof img.decode === 'function') {
        void img.decode().then(done, done)
      } else {
        done()
      }
    }
  })
}

function orderAlbumsBySeed(baseAlbums: Album[], seed: number): Album[] {
  if (seed === 0) return baseAlbums
  return [...baseAlbums].sort((a, b) => {
    const ha = hashCoord(a.id.length, a.title.charCodeAt(0) || 1, 7, seed)
    const hb = hashCoord(b.id.length, b.title.charCodeAt(0) || 1, 7, seed)
    return ha - hb
  })
}

function buildSurroundingAlbums(ordered: Album[], spotlight: Album | null): Album[] {
  if (!spotlight || ordered.length === 0) return ordered
  const spotCover = normalizeCoverIdentity(spotlight.coverUrl)
  const spotTitle = normalizeAlbumKey(spotlight.title)
  const isSpotMatch = (alb: Album): boolean => {
    if (alb.id === spotlight.id) return true
    const c = normalizeCoverIdentity(alb.coverUrl)
    if (spotCover && c && c === spotCover) return true
    const t = normalizeAlbumKey(alb.title)
    if (spotTitle && t && t === spotTitle && alb.source === spotlight.source) return true
    return false
  }

  const result = [...ordered]
  let tail = result.length - 1
  while (tail >= 0 && isSpotMatch(result[tail])) {
    tail--
  }
  for (let i = 0; i <= tail; i++) {
    if (isSpotMatch(result[i])) {
      result[i] = result[tail]
      tail--
      while (tail > i && isSpotMatch(result[tail])) {
        tail--
      }
    }
  }
  result.length = Math.max(0, tail + 1)
  return result
}

function pickBlockSlotAlbum(
  albums: Album[],
  spiralIdx: number | undefined,
  tx: number,
  ty: number,
  slotAlbumIdx: number,
  seed: number
): Album | undefined {
  const len = albums.length
  if (len === 0) return undefined
  if (spiralIdx !== undefined) {
    return spiralIdx === 0
      ? albums[slotAlbumIdx % len]
      : albums[(CENTER_NON_HERO_COUNT + (spiralIdx - 1) * SURROUND_SLOT_COUNT + slotAlbumIdx) % len]
  }
  return albums[hashCoord(tx, ty, slotAlbumIdx, seed) % len]
}

function preloadImageUrl(url?: string, timeoutMs = 650): Promise<void> {
  const resolved = resolveCrispCoverUrl(url)
  if (!resolved) return Promise.resolve()
  return new Promise((resolve) => {
    const img = new Image()
    let settled = false
    const done = () => {
      if (settled) return
      settled = true
      window.clearTimeout(timer)
      img.onload = null
      img.onerror = null
      resolve()
    }
    const timer = window.setTimeout(done, timeoutMs)
    img.onload = done
    img.onerror = done
    img.src = resolved
  })
}

/* ---- Apple-Music Depth-of-Field Left-Aligned Karaoke Lyrics ---- */
interface CollageLyricsStageProps {
  trackKey: string
  lyrics: LyricLine[]
  smoothTime: number
  duration: number
  hasTrack: boolean
}

const CollageLyricsStage: React.FC<CollageLyricsStageProps> = React.memo(
  ({ trackKey, lyrics, smoothTime, duration, hasTrack }) => {
    const viewportRef = useRef<HTMLDivElement | null>(null)
    const trackRef = useRef<HTMLDivElement | null>(null)
    const lineRefs = useRef<Array<HTMLDivElement | null>>([])
    const lastTrackKeyRef = useRef(trackKey)
    const lastFocusIdxRef = useRef(-1)

    const activeIdx = useMemo(() => findActiveLyricIndex(lyrics, smoothTime), [lyrics, smoothTime])
    const focusIdx = activeIdx >= 0 ? activeIdx : 0

    const tokenizedLines = useMemo(
      () => lyrics.map((line) => buildKaraokeTokens(line.text)),
      [lyrics]
    )

    // Pure GPU translate3d positioning: never suspended off-screen by Chromium, 0ms instant sync on return/seek!
    useLayoutEffect(() => {
      const vp = viewportRef.current
      const track = trackRef.current
      if (!vp || !track || lyrics.length === 0) return
      const targetEl = lineRefs.current[focusIdx]
      if (!targetEl) return

      const vpH = vp.clientHeight
      if (vpH <= 0) return
      const targetCenter = targetEl.offsetTop + targetEl.offsetHeight * 0.5
      const translateY = vpH * 0.48 - targetCenter

      const isTrackChange = lastTrackKeyRef.current !== trackKey
      const isJump =
        lastFocusIdxRef.current < 0 || Math.abs(focusIdx - lastFocusIdxRef.current) > 2
      lastTrackKeyRef.current = trackKey
      lastFocusIdxRef.current = focusIdx

      if (isTrackChange || isJump) {
        track.style.transition = 'none'
        track.style.transform = `translate3d(0, ${translateY.toFixed(1)}px, 0)`
        void track.offsetHeight
        track.style.transition = ''
      } else {
        track.style.transform = `translate3d(0, ${translateY.toFixed(1)}px, 0)`
      }
    }, [focusIdx, lyrics, trackKey])

    if (lyrics.length === 0) {
      return (
        <div className="collage-spotlight-lyrics empty">
          <div className="collage-lyric-placeholder">
            <span>{hasTrack ? '纯音乐 / 暂无同步歌词' : '单击专辑居中预览 · 双击进入选歌'}</span>
          </div>
        </div>
      )
    }

    return (
      <div className="collage-spotlight-lyrics">
        <div ref={viewportRef} className="collage-lyrics-scroll collage-lyrics-scroll-mask">
          <div ref={trackRef} className="collage-lyrics-track">
            {lyrics.map((line, idx) => {
              const isActive = idx === activeIdx
              const dist = Math.abs(idx - focusIdx)
              const blurPx = isActive ? 0 : dist === 1 ? 2.2 : Math.min(4.8, 1.5 + dist * 1.45)
              const opacity = isActive ? 1 : dist === 1 ? 0.54 : Math.max(0.18, 0.42 - dist * 0.1)
              const scale = isActive ? 1 : dist === 1 ? 0.9 : 0.85

              const lineEndTime = isActive ? getLineVocalEndTime(lyrics, idx, duration) : line.time + 4
              const tokens = tokenizedLines[idx] ?? []

              return (
                <div
                  key={`${line.time}-${idx}`}
                  ref={(el) => {
                    lineRefs.current[idx] = el
                  }}
                  className={`collage-lyric-row ${isActive ? 'active' : ''}`}
                  style={{
                    opacity,
                    filter: blurPx > 0.05 ? `blur(${blurPx.toFixed(1)}px)` : 'none',
                    transform: `scale(${scale.toFixed(3)})`
                  }}
                >
                  <div className="collage-lyric-text">
                    {isActive ? (
                      renderKaraokeLine(
                        line,
                        smoothTime,
                        lineEndTime,
                        '#ffffff',
                        'rgba(255,255,255,0.42)',
                        tokens
                      )
                    ) : (
                      <span>{line.text}</span>
                    )}
                  </div>

                  {line.translation && (
                    <div className={`collage-lyric-trans ${isActive ? 'visible' : ''}`}>
                      {line.translation}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      </div>
    )
  }
)

/* ---- Isolated 60fps Hero Spotlight Tile (keeps the 150+ wall tiles at 0 re-renders/sec!) ---- */
interface HeroSpotlightTileProps {
  spotlightAlbum: Album
  left: number
  top: number
  width: number
  height: number
  floating?: boolean
  wallVisible?: boolean
  isFocusPulsing: boolean
  onSingleClick: () => void
  onDoubleClick: (el: HTMLElement) => void
  dragMovedRef: React.MutableRefObject<boolean>
}

const HeroSpotlightTile: React.FC<HeroSpotlightTileProps> = React.memo(
  ({
    spotlightAlbum,
    left,
    top,
    width,
    height,
    floating = false,
    wallVisible = true,
    isFocusPulsing,
    onSingleClick,
    onDoubleClick,
    dragMovedRef
  }) => {
    const currentTrack = useAppStore((s) => s.currentTrack)
    const currentMotionCoverUrl = useAppStore((s) => s.currentMotionCoverUrl)
    const isPlaying = useAppStore((s) => s.isPlaying)
    const currentTime = useAppStore((s) => s.currentTime)
    const duration = useAppStore((s) => s.duration)
    const lyrics = useAppStore((s) => s.lyrics)
    const shuffle = useAppStore((s) => s.shuffle)
    const repeatMode = useAppStore((s) => s.repeatMode)

    const openAlbum = useAppStore((s) => s.openAlbum)
    const openPlayerView = useAppStore((s) => s.openPlayerView)
    const togglePlayPause = useAppStore((s) => s.togglePlayPause)
    const playNext = useAppStore((s) => s.playNext)
    const playPrev = useAppStore((s) => s.playPrev)
    const seekTo = useAppStore((s) => s.seekTo)
    const cyclePlaybackMode = useAppStore((s) => s.cyclePlaybackMode)
    const toggleLikeTrack = useAppStore((s) => s.toggleLikeTrack)
    const openPlaylistPicker = useAppStore((s) => s.openPlaylistPicker)

    const smoothTime = useMonotonicPlaybackTime(currentTime, isPlaying, wallVisible)
    const playbackProgress =
      currentTrack && duration > 0 ? Math.max(0, Math.min(1, smoothTime / duration)) : 0

    const modeTitle = shuffle
      ? '随机播放（点击切换列表循环）'
      : repeatMode === 'one'
        ? '单曲循环（点击切换随机播放）'
        : repeatMode === 'all'
          ? '列表循环（点击切换单曲循环）'
          : '顺序播放（点击切换列表循环）'

    const handleProgressPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
      e.stopPropagation()
      if (!currentTrack || duration <= 0) return
      const bar = e.currentTarget
      const scrub = (clientX: number) => {
        const rect = bar.getBoundingClientRect()
        const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)))
        seekTo(ratio * duration)
      }
      scrub(e.clientX)
      const onMove = (ev: PointerEvent) => scrub(ev.clientX)
      const onUp = () => {
        window.removeEventListener('pointermove', onMove)
        window.removeEventListener('pointerup', onUp)
      }
      window.addEventListener('pointermove', onMove)
      window.addEventListener('pointerup', onUp)
    }

    const activeCoverUrl = currentTrack?.coverUrl ?? spotlightAlbum.coverUrl
    const activeCoverAlt = currentTrack?.title ?? spotlightAlbum.title
    const activeTrackKey = currentTrack?.id ?? spotlightAlbum.id

    const [baseCover, setBaseCover] = useState<{ url?: string; alt: string }>({
      url: activeCoverUrl,
      alt: activeCoverAlt
    })
    const [incomingCover, setIncomingCover] = useState<{
      key: string
      url?: string
      alt: string
    } | null>(null)
    const [incomingReady, setIncomingReady] = useState(false)
    const lastTrackKeyRef = useRef(activeTrackKey)
    const lastCoverUrlRef = useRef(activeCoverUrl)
    const coverCommitTimerRef = useRef<number | null>(null)
    const coverRaf1Ref = useRef<number | null>(null)
    const coverRaf2Ref = useRef<number | null>(null)

    const clearCoverTimers = useCallback(() => {
      if (coverCommitTimerRef.current) {
        window.clearTimeout(coverCommitTimerRef.current)
        coverCommitTimerRef.current = null
      }
      if (coverRaf1Ref.current) {
        window.cancelAnimationFrame(coverRaf1Ref.current)
        coverRaf1Ref.current = null
      }
      if (coverRaf2Ref.current) {
        window.cancelAnimationFrame(coverRaf2Ref.current)
        coverRaf2Ref.current = null
      }
    }, [])

    useEffect(() => {
      const trackChanged = activeTrackKey !== lastTrackKeyRef.current
      const coverChanged = activeCoverUrl !== lastCoverUrlRef.current
      if (!trackChanged && !coverChanged) return

      lastTrackKeyRef.current = activeTrackKey
      lastCoverUrlRef.current = activeCoverUrl
      clearCoverTimers()

      setIncomingReady(false)
      setIncomingCover({
        key: `${activeTrackKey}-${activeCoverUrl ?? 'none'}`,
        url: activeCoverUrl,
        alt: activeCoverAlt
      })
    }, [activeTrackKey, activeCoverUrl, activeCoverAlt, clearCoverTimers])

    const handleIncomingCoverLoaded = useCallback(() => {
      if (!incomingCover) return
      clearCoverTimers()
      // Double rAF ensures browser paints initial opacity:0/scale(1.065) even on instant memory cache hits
      coverRaf1Ref.current = window.requestAnimationFrame(() => {
        coverRaf2Ref.current = window.requestAnimationFrame(() => {
          setIncomingReady(true)
        })
      })
      coverCommitTimerRef.current = window.setTimeout(() => {
        setBaseCover({ url: incomingCover.url, alt: incomingCover.alt })
        setIncomingCover(null)
        setIncomingReady(false)
        coverCommitTimerRef.current = null
      }, 540)
    }, [incomingCover, clearCoverTimers])

    useEffect(() => clearCoverTimers, [clearCoverTimers])

    return (
      <div
        className={`collage-hero-tile ${floating ? 'is-floating' : ''} ${isFocusPulsing ? 'focus-pulse' : ''}`}
        style={
          floating
            ? { width, height }
            : {
                left: left + 4,
                top: top + 4,
                width: width - 8,
                height: height - 8
              }
        }
        onClick={(ev) => {
          const target = ev.target as HTMLElement
          if (dragMovedRef.current || target.closest('.collage-interactive-ctrl')) return
          onSingleClick()
        }}
        onDoubleClick={(ev) => {
          const target = ev.target as HTMLElement
          if (target.closest('.collage-interactive-ctrl')) return
          onDoubleClick(ev.currentTarget)
        }}
      >
        <div className="collage-spotlight-art">
          <div className="collage-hero-cover-layer is-base">
            <CoverArt
              src={baseCover.url}
              alt={baseCover.alt}
              highRes
              eager
              motionUrl={currentTrack && !incomingCover ? currentMotionCoverUrl : null}
            />
          </div>
          {incomingCover && (
            <div
              key={incomingCover.key}
              className={`collage-hero-cover-layer is-incoming ${incomingReady ? 'ready' : ''}`}
            >
              <CoverArt
                src={incomingCover.url}
                alt={incomingCover.alt}
                highRes
                eager
                motionUrl={currentTrack ? currentMotionCoverUrl : null}
                onImageLoad={handleIncomingCoverLoaded}
              />
            </div>
          )}
          <div className="collage-spotlight-scrim" />
        </div>

        <div className="collage-spotlight-top">
          <div key={activeTrackKey} className="collage-spotlight-heading collage-heading-swap">
            <div className="collage-spotlight-title">
              {currentTrack?.title ?? spotlightAlbum.title}
            </div>
            <div className="collage-spotlight-artist">
              {currentTrack?.artist ?? spotlightAlbum.artist}
            </div>
          </div>

          <div className="collage-spotlight-top-btns collage-interactive-ctrl">
            {currentTrack ? (
              <>
                <button
                  className="collage-micro-box-btn"
                  onClick={() => openPlaylistPicker(currentTrack)}
                  title="添加到歌单"
                  aria-label="添加到歌单"
                >
                  <ListPlus size={14} />
                </button>
                <button
                  className={`collage-micro-box-btn ${currentTrack.liked ? 'liked' : ''}`}
                  onClick={() => void toggleLikeTrack(currentTrack)}
                  title={currentTrack.liked ? '取消喜欢' : '喜欢'}
                  aria-label={currentTrack.liked ? '取消喜欢' : '喜欢'}
                >
                  <Heart size={13} fill={currentTrack.liked ? 'currentColor' : 'none'} />
                </button>
              </>
            ) : (
              <button
                className="collage-micro-box-btn"
                onClick={() => void openAlbum(spotlightAlbum)}
                title="打开专辑"
                aria-label="打开专辑"
              >
                <ListPlus size={14} />
              </button>
            )}
          </div>
        </div>

        <CollageLyricsStage
          trackKey={currentTrack?.id ?? spotlightAlbum.id}
          lyrics={lyrics}
          smoothTime={smoothTime}
          duration={duration}
          hasTrack={Boolean(currentTrack)}
        />

        <div className="collage-spotlight-footer collage-interactive-ctrl">
          <div
            className="collage-progress-track"
            onPointerDown={handleProgressPointerDown}
            role="slider"
            aria-label="播放进度"
            aria-valuemin={0}
            aria-valuemax={Math.round(duration)}
            aria-valuenow={Math.round(smoothTime)}
          >
            <div
              className="collage-progress-fill"
              style={{ width: `${(playbackProgress * 100).toFixed(2)}%` }}
            >
              <span className="collage-progress-thumb" />
            </div>
          </div>

          <div className="collage-spotlight-bottom">
            <div className="collage-spotlight-controls">
              <button className="collage-ctrl-btn" onClick={() => void playPrev()} title="上一曲">
                <SkipBack size={14} />
              </button>
              <button
                className="collage-ctrl-btn collage-ctrl-play"
                onClick={() => {
                  if (currentTrack) void togglePlayPause()
                  else void openAlbum(spotlightAlbum)
                }}
                title={isPlaying ? '暂停' : '播放'}
              >
                {isPlaying ? (
                  <Pause size={15} fill="currentColor" />
                ) : (
                  <Play size={15} fill="currentColor" style={{ marginLeft: 1 }} />
                )}
              </button>
              <button className="collage-ctrl-btn" onClick={() => void playNext()} title="下一曲">
                <SkipForward size={14} />
              </button>
              <button
                className={`collage-ctrl-btn ${shuffle || repeatMode !== 'off' ? 'active' : ''}`}
                onClick={cyclePlaybackMode}
                title={modeTitle}
              >
                {shuffle ? (
                  <Shuffle size={13} />
                ) : repeatMode === 'one' ? (
                  <Repeat1 size={13} />
                ) : (
                  <Repeat size={13} />
                )}
              </button>
            </div>

            <div className="collage-spotlight-time">
              <span>
                {formatDuration(currentTime)} / {formatDuration(duration)}
              </span>
              {currentTrack && (
                <button
                  className="collage-ctrl-btn"
                  onClick={openPlayerView}
                  title="全屏黑胶界面"
                >
                  <ArrowUpRight size={14} />
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    )
  }
)

/* ---- Memoized 8x6 Macro-Block (0 re-renders during playback or smooth camera pan!) ---- */
interface FlipViewportRect {
  left: number
  top: number
  right: number
  bottom: number
  width: number
}

interface CollageMacroBlockProps {
  tx: number
  ty: number
  cellSize: number
  macroW: number
  macroH: number
  layoutSeed: number
  surroundingAlbums: Album[]
  nextSeed: number | null
  nextSurroundingAlbums: Album[] | null
  flipViewportRect: FlipViewportRect | null
  spotlightAlbum: Album | null
  hasFloatingSpotlight?: boolean
  selectedTileKeyInBlock: string | null
  isFocusPulsing: boolean
  dragMovedRef: React.MutableRefObject<boolean>
  onSelectTile: (tileKey: string, worldCx: number, worldCy: number) => void
  onOpenTile: (album: Album, el: HTMLElement) => void
  onSelectHero: () => void
  onOpenHero: (el: HTMLElement) => void
}

const CollageMacroBlock: React.FC<CollageMacroBlockProps> = React.memo(
  ({
    tx,
    ty,
    cellSize,
    macroW,
    macroH,
    layoutSeed,
    surroundingAlbums,
    nextSeed,
    nextSurroundingAlbums,
    flipViewportRect,
    spotlightAlbum,
    hasFloatingSpotlight = false,
    selectedTileKeyInBlock,
    isFocusPulsing,
    dragMovedRef,
    onSelectTile: _onSelectTile,
    onOpenTile,
    onSelectHero,
    onOpenHero
  }) => {
    const isOrigin = tx === 0 && ty === 0 && !hasFloatingSpotlight
    const slots = useMemo(
      () => (isOrigin ? CENTER_BLOCK_SLOTS : getSurroundSlots(tx, ty)),
      [isOrigin, tx, ty]
    )
    const blockLeft = tx * macroW
    const blockTop = ty * macroH
    const spiralIdx = SPIRAL_INDEX_MAP.get(`${tx}:${ty}`)
    const len = surroundingAlbums.length

    let nonHeroCounter = 0

    return (
      <div
        className="collage-macro-block"
        style={{
          transform: `translate3d(${blockLeft}px, ${blockTop}px, 0)`,
          width: macroW,
          height: macroH
        }}
      >
        {slots.map((slot, sIdx) => {
          const left = slot.c * cellSize
          const top = slot.r * cellSize
          const width = slot.w * cellSize
          const height = slot.h * cellSize

          if (slot.hero && spotlightAlbum) {
            return (
              <HeroSpotlightTile
                key="hero-spotlight"
                spotlightAlbum={spotlightAlbum}
                left={left}
                top={top}
                width={width}
                height={height}
                isFocusPulsing={isFocusPulsing}
                onSingleClick={onSelectHero}
                onDoubleClick={onOpenHero}
                dragMovedRef={dragMovedRef}
              />
            )
          }

          const slotAlbumIdx = nonHeroCounter++
          if (len === 0) return null
          const album = pickBlockSlotAlbum(
            surroundingAlbums,
            spiralIdx,
            tx,
            ty,
            slotAlbumIdx,
            layoutSeed
          )

          if (!album) return null
          const tileKey = `${tx}:${ty}:${sIdx}`
          const isLarge = slot.w >= 2 && slot.h >= 2
          const isSelected = selectedTileKeyInBlock === tileKey

          // Viewport-culled 3D card flip: ONLY the ~30 actually visible tiles get 3D layers (120fps locked!)
          const worldL = blockLeft + left
          const worldT = blockTop + top
          const isInFlipView =
            Boolean(flipViewportRect && nextSurroundingAlbums && nextSeed !== null) &&
            worldL + width >= flipViewportRect!.left &&
            worldL <= flipViewportRect!.right &&
            worldT + height >= flipViewportRect!.top &&
            worldT <= flipViewportRect!.bottom

          const nextAlbum =
            isInFlipView && nextSurroundingAlbums && nextSeed !== null
              ? pickBlockSlotAlbum(
                  nextSurroundingAlbums,
                  spiralIdx,
                  tx,
                  ty,
                  slotAlbumIdx,
                  nextSeed
                )
              : null

          const nextCoverUrl = nextAlbum
            ? resolveTileCoverUrl(nextAlbum.coverUrl, isLarge)
            : undefined

          // Silky left-to-right screen-space wave stagger (0..115ms)
          const flipDelayMs =
            isInFlipView && flipViewportRect
              ? Math.round(
                  Math.max(
                    0,
                    Math.min(1, (worldL + width * 0.5 - flipViewportRect.left) / Math.max(1, flipViewportRect.width))
                  ) * 115
                )
              : 0

          return (
            <div
              key={tileKey}
              role="button"
              tabIndex={0}
              className={`collage-tile ${isLarge ? 'is-large' : ''} ${
                isSelected ? 'is-selected' : ''
              } ${nextAlbum ? 'is-flip-tile' : ''}`}
              style={
                {
                  left,
                  top,
                  width,
                  height,
                  ...(nextAlbum ? { '--flip-delay': `${flipDelayMs}ms` } : {})
                } as React.CSSProperties
              }
              onClick={(ev) => {
                if (dragMovedRef.current) return
                onOpenTile(album, ev.currentTarget)
              }}
              onKeyDown={(ev) => {
                if (ev.key === 'Enter' || ev.key === ' ') {
                  ev.preventDefault()
                  onOpenTile(album, ev.currentTarget)
                }
              }}
              aria-label={`进入专辑 ${album.title} - ${album.artist}`}
            >
              <div className="collage-tile-flipper">
                <div className="collage-tile-inner collage-tile-face collage-tile-front">
                  <CoverArt
                    src={album.coverUrl}
                    alt={album.title}
                    thumb={!isLarge}
                    eager
                  />
                  <div className="collage-tile-scrim" />
                  <div className="collage-tile-meta">
                    <div className="collage-tile-title">{album.title}</div>
                    <div className="collage-tile-artist">{album.artist}</div>
                  </div>
                </div>
                {nextAlbum && (
                  <div className="collage-tile-inner collage-tile-face collage-tile-back" aria-hidden="true">
                    {nextCoverUrl ? (
                      <img
                        src={nextCoverUrl}
                        alt=""
                        loading="eager"
                        decoding="sync"
                        style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                      />
                    ) : null}
                    <div className="collage-tile-scrim" />
                    <div className="collage-tile-meta">
                      <div className="collage-tile-title">{nextAlbum.title}</div>
                      <div className="collage-tile-artist">{nextAlbum.artist}</div>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )
        })}
      </div>
    )
  }
)

/* ---- Endless Linear 3D Cover-Flow Random Picker (Razor-Sharp HD, Never Forms a Circle!) ---- */
interface EndlessCoverFlowPickerProps {
  items: Album[]
  winnerIndex: number
  spinGeneration: number
  loading: boolean
  onClose: () => void
  onRespin: () => void
  onEnterAlbum: (album: Album, el: HTMLElement | null) => void
}

const EndlessCoverFlowPicker: React.FC<EndlessCoverFlowPickerProps> = ({
  items,
  winnerIndex,
  spinGeneration,
  loading,
  onClose,
  onRespin,
  onEnterAlbum
}) => {
  const [scrollPos, setScrollPos] = useState(0)
  const [locked, setLocked] = useState(false)
  const winnerCardRef = useRef<HTMLButtonElement | null>(null)

  useEffect(() => {
    setLocked(false)
    const startPos = 2.0
    const targetPos = winnerIndex
    const durationMs = 3100
    const startTs = performance.now()
    let rafId = 0

    // Quintic ease-out: brisk endless glide decelerating smoothly to an effortless stop
    const easeOutQuint = (t: number) => 1 - Math.pow(1 - t, 4.4)

    const tick = (now: number) => {
      const elapsed = now - startTs
      const t = Math.min(1, elapsed / durationMs)
      const eased = easeOutQuint(t)
      const current = startPos + (targetPos - startPos) * eased
      setScrollPos(current)
      if (t < 1) {
        rafId = window.requestAnimationFrame(tick)
      } else {
        setScrollPos(targetPos)
        setLocked(true)
      }
    }

    setScrollPos(startPos)
    rafId = window.requestAnimationFrame(tick)
    return () => window.cancelAnimationFrame(rafId)
  }, [winnerIndex, spinGeneration])

  const winningAlbum = items[winnerIndex] ?? null

  return (
    <div className="collage-roulette-modal collage-interactive-ctrl" onClick={onClose}>
      <div className="collage-conveyor-stage" onClick={(e) => e.stopPropagation()}>
        <div className="collage-roulette-header">
          <div className="collage-roulette-pill">
            <Sparkles size={13} className={locked ? '' : 'collage-roulette-sparkle'} />
            <span>
              {locked ? '为你挑选了这张唱片 · 单击封面进入专辑' : '无尽唱片流穿梭挑选中...'}
            </span>
          </div>
          <button className="collage-roulette-close" onClick={onClose} title="关闭">
            <X size={16} />
          </button>
        </div>

        {/* Endless Horizontal 3D Linear Cover-Flow Stream (1:1 Native HD Resolution, Zero Blur!) */}
        <div className="collage-conveyor-viewport">
          {items.map((alb, idx) => {
            const d = idx - scrollPos
            const absD = Math.abs(d)
            if (absD > 3.9) return null

            const isWinnerCard = locked && idx === winnerIndex
            const tx = d * 246
            const rotY = Math.max(-36, Math.min(36, -d * 18))
            const sc = isWinnerCard ? 1.04 : Math.max(0.72, 1 - absD * 0.13)
            const op =
              locked && idx !== winnerIndex
                ? Math.max(0.14, 0.42 - absD * 0.1)
                : Math.max(0, 1 - absD * 0.24)
            const zIndex = Math.round(50 - absD * 10)
            const crispUrl = resolveCrispCoverUrl(alb.coverUrl)

            return (
              <button
                key={`${spinGeneration}-${idx}`}
                ref={isWinnerCard ? winnerCardRef : undefined}
                className={`collage-conveyor-card ${isWinnerCard ? 'is-winner' : ''}`}
                style={{
                  transform: `translate3d(${tx.toFixed(1)}px, 0, 0) perspective(1100px) rotateY(${rotY.toFixed(2)}deg) scale(${sc.toFixed(3)})`,
                  opacity: op,
                  zIndex
                }}
                onClick={(ev) => {
                  if (!isWinnerCard || !winningAlbum) return
                  onEnterAlbum(winningAlbum, ev.currentTarget)
                }}
                title={isWinnerCard ? '满意？单击直接进入这张专辑' : alb.title}
              >
                <CoverArt src={crispUrl} alt={alb.title} eager />
              </button>
            )
          })}
        </div>

        {/* Winning Album Info + Re-pick / Enter Actions */}
        <div className={`collage-roulette-footer ${locked ? 'visible' : ''}`}>
          {winningAlbum && (
            <>
              <div className="collage-roulette-title">{winningAlbum.title}</div>
              <div className="collage-roulette-artist">{winningAlbum.artist}</div>
              <div className="collage-roulette-actions">
                <button
                  className="collage-picked-btn primary"
                  onClick={() => onEnterAlbum(winningAlbum, winnerCardRef.current)}
                >
                  <Play size={13} fill="currentColor" />
                  <span>进入这张专辑</span>
                </button>
                <button
                  className="collage-picked-btn"
                  onClick={onRespin}
                  disabled={loading}
                >
                  <RotateCw size={13} />
                  <span>不满意，再选一张</span>
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  )
}

export const AlbumCollageView: React.FC<{ isVisible?: boolean }> = ({ isVisible = true }) => {
  const activeSource = useAppStore((s) => s.activeSource)
  const space = useAppStore((s) => s.spaces[s.activeSource])
  const currentTrack = useAppStore((s) => s.currentTrack)
  const isPlaying = useAppStore((s) => s.isPlaying)
  const palette = useAppStore((s) => s.playerPalette)
  const collageDriftSpeed = useAppStore((s) => s.settings.collageDriftSpeed ?? 50)
  const collageDriftDirection = useAppStore((s) => s.settings.collageDriftDirection ?? 'horizontal')
  const collageCursorAutoHide = useAppStore((s) => s.settings.collageCursorAutoHide !== false)
  const collageCursorHideSec = useAppStore((s) => s.settings.collageCursorHideSec ?? 3)
  const showSettings = useAppStore((s) => s.showSettings)
  const showQueueDrawer = useAppStore((s) => s.showQueueDrawer)
  const showSourceHub = useAppStore((s) => s.showSourceHub)
  const playlistPickerOpen = useAppStore((s) => Boolean(s.playlistPickerTrack))
  const isFloatingMode = Boolean(currentTrack)

  const openAlbum = useAppStore((s) => s.openAlbum)
  const openPlayerView = useAppStore((s) => s.openPlayerView)
  const playTrackList = useAppStore((s) => s.playTrackList)

  const [layoutSeed, setLayoutSeed] = useState(0)
  const [flipPreview, setFlipPreview] = useState<{
    nextSeed: number
    nextSurrounding: Album[]
    viewportRect: FlipViewportRect
    active: boolean
  } | null>(null)
  const shuffleBusyRef = useRef(false)
  const shuffleTimersRef = useRef<number[]>([])
  const [cellSize, setCellSize] = useState<number>(() => computeCellSize())
  const [isDragging, setIsDragging] = useState(false)
  const [isFocusPulsing, setIsFocusPulsing] = useState(false)
  const [selectedTileKey, setSelectedTileKey] = useState<string | null>(null)
  const [cursorHidden, setCursorHidden] = useState(false)
  const cursorTimerRef = useRef<number | null>(null)

  // In-wall Search state
  const [searchQuery, setSearchQuery] = useState('')
  const [searchOpen, setSearchOpen] = useState(false)
  const [remoteTracks, setRemoteTracks] = useState<Track[]>([])
  const [searchingRemote, setSearchingRemote] = useState(false)
  const [jumpedHint, setJumpedHint] = useState<{ album: Album; track?: Track } | null>(null)

  // Endless Linear 3D Cover-Flow Picker state (background wall stays 100% still!)
  const [pickerLoading, setPickerLoading] = useState(false)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [conveyorItems, setConveyorItems] = useState<Album[]>([])
  const [conveyorWinnerIdx, setConveyorWinnerIdx] = useState(22)
  const [spinGeneration, setSpinGeneration] = useState(0)
  const lastPickedIdRef = useRef<string | null>(null)

  const focusPulseTimerRef = useRef<number | null>(null)
  const searchWrapRef = useRef<HTMLDivElement | null>(null)
  const viewportRef = useRef<HTMLDivElement | null>(null)
  const worldRef = useRef<HTMLDivElement | null>(null)
  const floatingModeRef = useRef(isFloatingMode)
  const isPlayingRef = useRef(isPlaying)
  const driftSpeedRef = useRef(collageDriftSpeed)
  const driftDirectionRef = useRef(collageDriftDirection)
  const pickerOpenRef = useRef(pickerOpen)
  const jumpedHintRef = useRef(jumpedHint)
  const manualInteractUntilRef = useRef(0)

  useEffect(() => {
    floatingModeRef.current = isFloatingMode
  }, [isFloatingMode])

  useEffect(() => {
    isPlayingRef.current = isPlaying
  }, [isPlaying])

  useEffect(() => {
    const level = Math.max(0, Math.min(100, collageDriftSpeed))
    // Map 0..100 user scale smoothly to 0..148 px/s drift speed (lively & fluid!)
    driftSpeedRef.current = level * 1.48
  }, [collageDriftSpeed])

  useEffect(() => {
    driftDirectionRef.current = collageDriftDirection === 'vertical' ? 'vertical' : 'horizontal'
  }, [collageDriftDirection])

  // Auto-hide idle mouse cursor on the Album Wall (configurable 1..15s delay, default ON @ 3s)
  const resetCursorIdleTimer = useCallback(() => {
    setCursorHidden(false)
    if (cursorTimerRef.current !== null) {
      window.clearTimeout(cursorTimerRef.current)
      cursorTimerRef.current = null
    }
    if (
      !collageCursorAutoHide ||
      searchOpen ||
      pickerOpen ||
      showSettings ||
      showQueueDrawer ||
      showSourceHub ||
      playlistPickerOpen
    ) {
      return
    }
    const delayMs = Math.max(1, Math.min(15, collageCursorHideSec)) * 1000
    cursorTimerRef.current = window.setTimeout(() => {
      cursorTimerRef.current = null
      setCursorHidden(true)
    }, delayMs)
  }, [
    collageCursorAutoHide,
    collageCursorHideSec,
    pickerOpen,
    playlistPickerOpen,
    searchOpen,
    showQueueDrawer,
    showSettings,
    showSourceHub
  ])

  useEffect(() => {
    resetCursorIdleTimer()
    return () => {
      if (cursorTimerRef.current !== null) {
        window.clearTimeout(cursorTimerRef.current)
        cursorTimerRef.current = null
      }
    }
  }, [resetCursorIdleTimer])

  useEffect(() => {
    pickerOpenRef.current = pickerOpen
  }, [pickerOpen])

  useEffect(() => {
    jumpedHintRef.current = jumpedHint
  }, [jumpedHint])

  const macroW = SUPER_COLS * cellSize
  const macroH = SUPER_ROWS * cellSize

  const getCamForWorldPoint = useCallback((wx: number, wy: number) => {
    const vpW = viewportRef.current?.clientWidth || window.innerWidth
    const vpH = viewportRef.current?.clientHeight || window.innerHeight
    return {
      x: wx - vpW / 2,
      y: wy - vpH / 2
    }
  }, [])

  const getCenteredHeroCam = useCallback(
    (cSize: number) => getCamForWorldPoint(3.5 * cSize, 2.5 * cSize),
    [getCamForWorldPoint]
  )

  const camRef = useRef({
    x: 3.5 * cellSize - (typeof window !== 'undefined' ? window.innerWidth : 1280) / 2,
    y: 2.5 * cellSize - (typeof window !== 'undefined' ? window.innerHeight : 800) / 2,
    vx: 0,
    vy: 0,
    targetX: null as number | null,
    targetY: null as number | null,
    springRate: 0.16
  })

  const dragRef = useRef({
    active: false,
    captured: false,
    pointerId: -1,
    startX: 0,
    startY: 0,
    lastX: 0,
    lastY: 0,
    moved: false
  })
  const dragMovedRef = useRef(false)

  const computeRange = useCallback((camX: number, camY: number, cSize: number): MacroRange => {
    const mW = SUPER_COLS * cSize
    const mH = SUPER_ROWS * cSize
    const vpW = viewportRef.current?.clientWidth || window.innerWidth
    const vpH = viewportRef.current?.clientHeight || window.innerHeight
    const overscan = cSize * 0.65
    return {
      minTx: Math.floor((camX - overscan) / mW),
      maxTx: Math.floor((camX + vpW + overscan) / mW),
      minTy: Math.floor((camY - overscan) / mH),
      maxTy: Math.floor((camY + vpH + overscan) / mH)
    }
  }, [])

  const [macroRange, setMacroRange] = useState<MacroRange>(() =>
    computeRange(camRef.current.x, camRef.current.y, cellSize)
  )
  const macroRangeRef = useRef<MacroRange>(macroRange)

  useEffect(() => {
    return () => {
      if (focusPulseTimerRef.current) window.clearTimeout(focusPulseTimerRef.current)
      for (const id of shuffleTimersRef.current) window.clearTimeout(id)
    }
  }, [])

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (searchWrapRef.current && !searchWrapRef.current.contains(e.target as Node)) {
        setSearchOpen(false)
      }
    }
    window.addEventListener('mousedown', onDown)
    return () => window.removeEventListener('mousedown', onDown)
  }, [])

  // Center immediately on mount and keep responsive on window resize
  useEffect(() => {
    const syncOnMount = () => {
      const nextCell = computeCellSize()
      setCellSize(nextCell)
      const centered = getCenteredHeroCam(nextCell)
      camRef.current.x = centered.x
      camRef.current.y = centered.y
      camRef.current.vx = 0
      camRef.current.vy = 0
      camRef.current.targetX = null
      camRef.current.targetY = null
      if (worldRef.current) {
        worldRef.current.style.transform = `translate3d(${-centered.x}px, ${-centered.y}px, 0)`
      }
      const nextRange = computeRange(centered.x, centered.y, nextCell)
      macroRangeRef.current = nextRange
      setMacroRange(nextRange)
    }

    syncOnMount()
    window.addEventListener('resize', syncOnMount)
    return () => window.removeEventListener('resize', syncOnMount)
  }, [computeRange, getCenteredHeroCam])

  // True dt-normalized 120fps+ GPU-compositor camera inertia + focus glide (0% CPU/GPU when occluded or hidden!)
  useEffect(() => {
    if (!isVisible) return
    let rafId = 0
    let lastTs = performance.now()
    let backgrounded = isWindowBackgrounded()

    const stopLoop = () => {
      if (rafId) {
        window.cancelAnimationFrame(rafId)
        rafId = 0
      }
    }

    const tick = (now: number) => {
      rafId = 0
      if (backgrounded) return
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000))
      lastTs = now
      const cam = camRef.current
      let changed = false

      if (!dragRef.current.active) {
        if (cam.targetX !== null && cam.targetY !== null) {
          const dx = cam.targetX - cam.x
          const dy = cam.targetY - cam.y
          if (Math.hypot(dx, dy) < 0.5) {
            cam.x = cam.targetX
            cam.y = cam.targetY
            cam.targetX = null
            cam.targetY = null
            cam.vx = 0
            cam.vy = 0
          } else {
            const springAlpha = 1 - Math.exp(-(cam.springRate * 62) * dt)
            cam.x += dx * springAlpha
            cam.y += dy * springAlpha
          }
          changed = true
        } else if (Math.abs(cam.vx) > 0.08 || Math.abs(cam.vy) > 0.08) {
          const stepScale = dt * 60
          cam.x += cam.vx * stepScale
          cam.y += cam.vy * stepScale
          const decay = Math.exp(-7.2 * dt)
          cam.vx *= decay
          cam.vy *= decay
          if (Math.abs(cam.vx) <= 0.08) cam.vx = 0
          if (Math.abs(cam.vy) <= 0.08) cam.vy = 0
          changed = true
        } else if (
          (floatingModeRef.current || pickerOpenRef.current) &&
          driftSpeedRef.current > 0 &&
          !jumpedHintRef.current &&
          now >= manualInteractUntilRef.current
        ) {
          // Drift background album wall horizontally (left->right) or vertically (bottom->top); keeps drifting while Random Picker is open!
          const speedScale = isPlayingRef.current || pickerOpenRef.current ? 1 : 0.35
          if (driftDirectionRef.current === 'vertical') {
            cam.y += driftSpeedRef.current * speedScale * dt
          } else {
            cam.x -= driftSpeedRef.current * speedScale * dt
          }
          changed = true
        }
      }

      if (changed && worldRef.current) {
        worldRef.current.style.transform = `translate3d(${(-cam.x).toFixed(2)}px, ${(-cam.y).toFixed(2)}px, 0)`
        const nextRange = computeRange(cam.x, cam.y, cellSize)
        const cur = macroRangeRef.current
        if (
          nextRange.minTx !== cur.minTx ||
          nextRange.maxTx !== cur.maxTx ||
          nextRange.minTy !== cur.minTy ||
          nextRange.maxTy !== cur.maxTy
        ) {
          macroRangeRef.current = nextRange
          setMacroRange(nextRange)
        }
      }

      rafId = window.requestAnimationFrame(tick)
    }

    const startLoop = () => {
      if (rafId || backgrounded) return
      lastTs = performance.now()
      rafId = window.requestAnimationFrame(tick)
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
  }, [cellSize, computeRange, isVisible])

  const rawAlbums: Album[] = useMemo(() => {
    const shelf = space.shelf
    if (!shelf) return []
    // Exclude "未知专辑" / untitled placeholder albums from the Album Wall
    return [...shelf.visibleAlbums, ...shelf.hiddenAlbums].filter((alb) => {
      const t = (alb.title ?? '').trim().toLowerCase()
      return Boolean(t) && t !== '未知专辑' && t !== 'unknown album' && t !== 'unknown'
    })
  }, [space.shelf])

  const allAlbums: Album[] = useMemo(
    () => orderAlbumsBySeed(rawAlbums, layoutSeed),
    [rawAlbums, layoutSeed]
  )

  const spotlightAlbum = useMemo(() => {
    if (currentTrack) {
      return (
        allAlbums.find((a) => matchesTrackAlbum(a, currentTrack)) ?? {
          id: currentTrack.albumId,
          source: currentTrack.source,
          title: currentTrack.albumTitle,
          artist: currentTrack.artist,
          coverUrl: currentTrack.coverUrl,
          trackCount: 1,
          totalPlayCount: 0,
          collectedTrackCount: 0
        }
      )
    }
    return allAlbums[0] ?? null
  }, [allAlbums, currentTrack])

  // Deduplicate the currently playing Hero album in-place (swap-with-tail):
  // - Surrounding neighbors stay 100% frozen at their exact grid coordinates when switching songs/albums
  // - The Hero spotlight album NEVER appears a second time anywhere on the Album Wall!
  const surroundingAlbums = useMemo(
    () => buildSurroundingAlbums(allAlbums, spotlightAlbum),
    [allAlbums, spotlightAlbum]
  )

  // Exact O(1) lookup table from album.id -> canonical primary square tile coordinates
  const albumLocationMap = useMemo(() => {
    const map = new Map<string, AlbumWallLocation>()
    if (spotlightAlbum) {
      map.set(spotlightAlbum.id, {
        tileKey: 'hero-spotlight',
        tx: 0,
        ty: 0,
        cx: 3.5 * cellSize,
        cy: 2.5 * cellSize,
        w: 3 * cellSize,
        h: 3 * cellSize
      })
    }
    for (let idx = 0; idx < surroundingAlbums.length; idx++) {
      const album = surroundingAlbums[idx]
      if (map.has(album.id)) continue
      if (isFloatingMode) {
        const originSlots = getSurroundSlots(0, 0)
        if (idx < originSlots.length) {
          const slot = originSlots[idx]
          map.set(album.id, {
            tileKey: `0:0:${idx}`,
            tx: 0,
            ty: 0,
            cx: (slot.c + slot.w / 2) * cellSize,
            cy: (slot.r + slot.h / 2) * cellSize,
            w: slot.w * cellSize,
            h: slot.h * cellSize
          })
          continue
        }
      }
      if (!isFloatingMode && idx < CENTER_NON_HERO_COUNT) {
        const sIdx = idx + 1
        const slot = CENTER_BLOCK_SLOTS[sIdx]
        map.set(album.id, {
          tileKey: `0:0:${sIdx}`,
          tx: 0,
          ty: 0,
          cx: (slot.c + slot.w / 2) * cellSize,
          cy: (slot.r + slot.h / 2) * cellSize,
          w: slot.w * cellSize,
          h: slot.h * cellSize
        })
      } else {
        const offset = idx - (isFloatingMode ? SURROUND_SLOT_COUNT : CENTER_NON_HERO_COUNT)
        const blockIdx = 1 + Math.floor(offset / SURROUND_SLOT_COUNT)
        const slotIdx = offset % SURROUND_SLOT_COUNT
        const coord = SPIRAL_COORDS[blockIdx]
        if (!coord) continue
        const slots = getSurroundSlots(coord.tx, coord.ty)
        const slot = slots[slotIdx]
        map.set(album.id, {
          tileKey: `${coord.tx}:${coord.ty}:${slotIdx}`,
          tx: coord.tx,
          ty: coord.ty,
          cx: coord.tx * macroW + (slot.c + slot.w / 2) * cellSize,
          cy: coord.ty * macroH + (slot.r + slot.h / 2) * cellSize,
          w: slot.w * cellSize,
          h: slot.h * cellSize
        })
      }
    }
    return map
  }, [spotlightAlbum, surroundingAlbums, cellSize, macroW, macroH, isFloatingMode])

  const glideCameraTo = useCallback(
    (wx: number, wy: number, springRate = 0.16, snapDist = 2600) => {
      const target = getCamForWorldPoint(wx, wy)
      const cam = camRef.current
      const dx = target.x - cam.x
      const dy = target.y - cam.y
      const dist = Math.hypot(dx, dy)
      if (dist > snapDist) {
        const scale = Math.min(920, snapDist * 0.4) / dist
        cam.x = target.x - dx * scale
        cam.y = target.y - dy * scale
        if (worldRef.current) {
          worldRef.current.style.transform = `translate3d(${(-cam.x).toFixed(2)}px, ${(-cam.y).toFixed(2)}px, 0)`
        }
      }
      // Immediately pre-mount union of landing + destination macro-blocks so focusing from afar NEVER flashes black
      const rCur = computeRange(cam.x, cam.y, cellSize)
      const rDst = computeRange(target.x, target.y, cellSize)
      const merged: MacroRange = {
        minTx: Math.min(rCur.minTx, rDst.minTx),
        maxTx: Math.max(rCur.maxTx, rDst.maxTx),
        minTy: Math.min(rCur.minTy, rDst.minTy),
        maxTy: Math.max(rCur.maxTy, rDst.maxTy)
      }
      macroRangeRef.current = merged
      setMacroRange(merged)

      cam.vx = 0
      cam.vy = 0
      cam.springRate = springRate
      cam.targetX = target.x
      cam.targetY = target.y
    },
    [cellSize, computeRange, getCamForWorldPoint]
  )

  const openAlbumWithAnim = useCallback(
    (album: Album, el: HTMLElement | null) => {
      const rect = el?.getBoundingClientRect()
      void openAlbum(
        album,
        rect
          ? {
              rect: {
                left: rect.left,
                top: rect.top,
                width: rect.width,
                height: rect.height,
                mode: 'collage'
              }
            }
          : undefined
      )
    },
    [openAlbum]
  )

  const closePickerModal = useCallback(() => {
    setPickerLoading(false)
    setPickerOpen(false)
    setConveyorItems([])
  }, [])

  const focusHeroAlbum = useCallback(() => {
    closePickerModal()
    setJumpedHint(null)
    setSelectedTileKey('hero-spotlight')
    manualInteractUntilRef.current = 0
    if (!isFloatingMode) {
      glideCameraTo(3.5 * cellSize, 2.5 * cellSize, 0.16)
    }

    setIsFocusPulsing(false)
    if (focusPulseTimerRef.current) window.clearTimeout(focusPulseTimerRef.current)
    window.requestAnimationFrame(() => {
      setIsFocusPulsing(true)
      focusPulseTimerRef.current = window.setTimeout(() => {
        setIsFocusPulsing(false)
      }, 780)
    })
  }, [cellSize, closePickerModal, glideCameraTo, isFloatingMode])

  const handleShuffleLayout = useCallback(() => {
    if (shuffleBusyRef.current || rawAlbums.length === 0) return
    shuffleBusyRef.current = true
    closePickerModal()
    setJumpedHint(null)
    for (const id of shuffleTimersRef.current) window.clearTimeout(id)
    shuffleTimersRef.current = []

    const nextSeed = layoutSeed + 1
    const nextOrdered = orderAlbumsBySeed(rawAlbums, nextSeed)
    const nextSurrounding = buildSurroundingAlbums(nextOrdered, spotlightAlbum)

    const vp = viewportRef.current
    const vpW = vp?.clientWidth || window.innerWidth || 1280
    const vpH = vp?.clientHeight || window.innerHeight || 800
    const cam = camRef.current
    // Extra leading-edge buffer along the active drift axis so tiles drifting into view mid-flip ALSO flip seamlessly
    const isVerticalDrift = driftDirectionRef.current === 'vertical'
    const viewportRect: FlipViewportRect = isVerticalDrift
      ? {
          left: cam.x - 40,
          top: cam.y - 60,
          right: cam.x + vpW + 40,
          bottom: cam.y + vpH + 190,
          width: vpW + 80
        }
      : {
          left: cam.x - 190,
          top: cam.y - 36,
          right: cam.x + vpW + 60,
          bottom: cam.y + vpH + 36,
          width: vpW + 250
        }

    // Pre-decode ONLY the ~30 visible next-face textures BEFORE flipping (instant ~4ms, zero blank flash!)
    const range = macroRangeRef.current
    const urlsToDecode = new Set<string>()
    for (let ty = range.minTy; ty <= range.maxTy; ty++) {
      for (let tx = range.minTx; tx <= range.maxTx; tx++) {
        const blockLeft = tx * macroW
        const blockTop = ty * macroH
        const isOrigin = tx === 0 && ty === 0 && !isFloatingMode
        const slots = isOrigin ? CENTER_BLOCK_SLOTS : getSurroundSlots(tx, ty)
        const spiralIdx = SPIRAL_INDEX_MAP.get(`${tx}:${ty}`)
        let nonHeroCounter = 0
        for (const slot of slots) {
          if (slot.hero && spotlightAlbum) continue
          const alb = pickBlockSlotAlbum(nextSurrounding, spiralIdx, tx, ty, nonHeroCounter++, nextSeed)
          const worldL = blockLeft + slot.c * cellSize
          const worldT = blockTop + slot.r * cellSize
          const w = slot.w * cellSize
          const h = slot.h * cellSize
          if (
            worldL + w < viewportRect.left ||
            worldL > viewportRect.right ||
            worldT + h < viewportRect.top ||
            worldT > viewportRect.bottom
          ) {
            continue
          }
          const resolved = resolveTileCoverUrl(alb?.coverUrl, slot.w >= 2 && slot.h >= 2)
          if (resolved) urlsToDecode.add(resolved)
        }
      }
    }

    void Promise.all(Array.from(urlsToDecode).map((u) => predecodeTileUrl(u, 85))).then(() => {
      // Mount ONLY the ~30 visible back-faces at rotateY(180deg)
      setFlipPreview({ nextSeed, nextSurrounding, viewportRect, active: false })

      // Next composited frame: fire silky left-to-right 3D card-flip wave (320ms + 0..115ms = 435ms)
      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => {
          setFlipPreview((prev) => (prev && prev.nextSeed === nextSeed ? { ...prev, active: true } : prev))
        })
      })

      // Atomically swap front faces to already-decoded next albums & release 3D layers with 0ms seam
      const commitTimer = window.setTimeout(() => {
        setLayoutSeed(nextSeed)
        setFlipPreview(null)
        shuffleBusyRef.current = false
      }, 465)

      shuffleTimersRef.current = [commitTimer]
    })
  }, [cellSize, closePickerModal, isFloatingMode, layoutSeed, macroH, macroW, rawAlbums, spotlightAlbum])

  const jumpToAlbumOnWall = useCallback(
    (album: Album, matchedTrack?: Track) => {
      closePickerModal()
      const loc = albumLocationMap.get(album.id)
      if (loc) {
        setSelectedTileKey(loc.tileKey)
        glideCameraTo(loc.cx, loc.cy, 0.15, 3200)
        setJumpedHint({ album, track: matchedTrack })
      } else {
        void openAlbum(album)
      }
      setSearchOpen(false)
    },
    [albumLocationMap, closePickerModal, glideCameraTo, openAlbum]
  )

  // Launch Preloaded Endless Linear 3D Cover-Flow Picker (background wall stays 100% still!)
  const triggerRandomPick = useCallback(async () => {
    if (allAlbums.length === 0 || pickerLoading) return
    setSearchOpen(false)
    setJumpedHint(null)
    setPickerLoading(true)

    const TOTAL_STRIP = 28
    const WIN_INDEX = 23

    const winnerPool =
      allAlbums.length > 1 && lastPickedIdRef.current
        ? allAlbums.filter((a) => a.id !== lastPickedIdRef.current)
        : allAlbums
    const winner = winnerPool[Math.floor(Math.random() * winnerPool.length)]
    lastPickedIdRef.current = winner.id

    // Shuffle filler albums for the endless horizontal strip
    const shuffled = [...allAlbums].filter((a) => a.id !== winner.id)
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1))
      const tmp = shuffled[i]
      shuffled[i] = shuffled[j]
      shuffled[j] = tmp
    }

    const strip: Album[] = []
    let fillerCursor = 0
    for (let i = 0; i < TOTAL_STRIP; i++) {
      if (i === WIN_INDEX || shuffled.length === 0) {
        strip.push(winner)
      } else {
        strip.push(shuffled[fillerCursor % shuffled.length])
        fillerCursor++
      }
    }

    // Preload crisp 800x800 cover URLs for the entire strip BEFORE spinning (100% sharp, zero blank covers!)
    const uniqueUrls = Array.from(new Set(strip.map((a) => a.coverUrl).filter(Boolean)))
    await Promise.all(uniqueUrls.map((u) => preloadImageUrl(u, 650)))

    setPickerLoading(false)
    setConveyorItems(strip)
    setConveyorWinnerIdx(WIN_INDEX)
    setSpinGeneration((g) => g + 1)
    setPickerOpen(true)
  }, [allAlbums, pickerLoading])

  // Remote search for songs inside the active source
  useEffect(() => {
    const q = searchQuery.trim()
    if (!q || !window.vinylAPI) {
      setRemoteTracks([])
      setSearchingRemote(false)
      return
    }
    let cancelled = false
    setSearchingRemote(true)
    const timer = window.setTimeout(() => {
      void window.vinylAPI
        .search(activeSource, q)
        .then((res) => {
          if (!cancelled) {
            setRemoteTracks(res?.tracks ?? [])
            setSearchingRemote(false)
          }
        })
        .catch(() => {
          if (!cancelled) {
            setRemoteTracks([])
            setSearchingRemote(false)
          }
        })
    }, 240)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [activeSource, searchQuery])

  const searchHits: CollageSearchHit[] = useMemo(() => {
    const q = normalizeMatch(searchQuery)
    if (!q) return []

    const hits: CollageSearchHit[] = []
    const seenKeys = new Set<string>()

    const byId = new Map<string, Album>()
    const byTitle = new Map<string, Album>()
    for (const alb of allAlbums) {
      byId.set(alb.id, alb)
      const nt = normalizeMatch(alb.title)
      if (nt && !byTitle.has(nt)) byTitle.set(nt, alb)
    }

    for (const alb of allAlbums) {
      if (!alb.tracks) continue
      for (const tr of alb.tracks) {
        if (normalizeMatch(tr.title).includes(q) || normalizeMatch(tr.artist).includes(q)) {
          const k = `song:${alb.id}:${tr.id}`
          if (!seenKeys.has(k)) {
            seenKeys.add(k)
            hits.push({
              key: k,
              kind: 'song',
              title: tr.title,
              subtitle: `${tr.artist} · ${alb.title}`,
              coverUrl: tr.coverUrl || alb.coverUrl,
              album: alb,
              track: tr
            })
          }
        }
      }
    }

    for (const tr of remoteTracks) {
      const matchedAlbum =
        byId.get(tr.albumId) ??
        byTitle.get(normalizeMatch(tr.albumTitle)) ??
        allAlbums.find(
          (a) =>
            normalizeMatch(a.title) === normalizeMatch(tr.albumTitle) &&
            normalizeMatch(a.artist).includes(normalizeMatch(tr.artist).slice(0, 2))
        )
      if (!matchedAlbum) continue
      const k = `song:${matchedAlbum.id}:${tr.title}`
      if (!seenKeys.has(k)) {
        seenKeys.add(k)
        hits.push({
          key: k,
          kind: 'song',
          title: tr.title,
          subtitle: `${tr.artist} · ${matchedAlbum.title}`,
          coverUrl: matchedAlbum.coverUrl || tr.coverUrl,
          album: matchedAlbum,
          track: tr
        })
      }
    }

    for (const alb of allAlbums) {
      if (normalizeMatch(alb.title).includes(q) || normalizeMatch(alb.artist).includes(q)) {
        const k = `album:${alb.id}`
        if (!seenKeys.has(k)) {
          seenKeys.add(k)
          hits.push({
            key: k,
            kind: 'album',
            title: alb.title,
            subtitle: alb.artist,
            coverUrl: alb.coverUrl,
            album: alb
          })
        }
      }
    }

    return hits.slice(0, 14)
  }, [allAlbums, remoteTracks, searchQuery])

  // 360° omnidirectional mouse drag + 2D wheel panning
  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || pickerOpen) return
    const target = e.target as HTMLElement
    if (target.closest('.collage-interactive-ctrl')) return

    dragRef.current = {
      active: true,
      captured: false,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      lastX: e.clientX,
      lastY: e.clientY,
      moved: false
    }
    dragMovedRef.current = false
    camRef.current.targetX = null
    camRef.current.targetY = null
    camRef.current.vx = 0
    camRef.current.vy = 0
  }

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current.active || dragRef.current.pointerId !== e.pointerId) return
    const dx = e.clientX - dragRef.current.lastX
    const dy = e.clientY - dragRef.current.lastY
    if (!dragRef.current.moved) {
      if (Math.hypot(e.clientX - dragRef.current.startX, e.clientY - dragRef.current.startY) <= 5) {
        return
      }
      dragRef.current.moved = true
      dragMovedRef.current = true
      if (!dragRef.current.captured) {
        dragRef.current.captured = true
        setIsDragging(true)
        e.currentTarget.setPointerCapture(e.pointerId)
      }
    }
    dragRef.current.lastX = e.clientX
    dragRef.current.lastY = e.clientY

    const cam = camRef.current
    cam.x -= dx
    cam.y -= dy
    cam.vx = -dx * 0.58
    cam.vy = -dy * 0.58

    if (worldRef.current) {
      worldRef.current.style.transform = `translate3d(${-cam.x}px, ${-cam.y}px, 0)`
    }
    const nextRange = computeRange(cam.x, cam.y, cellSize)
    const cur = macroRangeRef.current
    if (
      nextRange.minTx !== cur.minTx ||
      nextRange.maxTx !== cur.maxTx ||
      nextRange.minTy !== cur.minTy ||
      nextRange.maxTy !== cur.maxTy
    ) {
      macroRangeRef.current = nextRange
      setMacroRange(nextRange)
    }
  }

  const endPointerDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current.active || dragRef.current.pointerId !== e.pointerId) return
    const wasCaptured = dragRef.current.captured
    dragRef.current.active = false
    dragRef.current.captured = false
    setIsDragging(false)
    if (dragRef.current.moved) {
      manualInteractUntilRef.current = performance.now() + 1800
    }
    if (wasCaptured && e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }
    window.setTimeout(() => {
      dragRef.current.moved = false
      dragMovedRef.current = false
    }, 0)
  }

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (pickerOpen) return
    manualInteractUntilRef.current = performance.now() + 1800
    const cam = camRef.current
    cam.targetX = null
    cam.targetY = null
    const rawDx = e.shiftKey && Math.abs(e.deltaX) < 1 ? e.deltaY : e.deltaX
    const rawDy = e.shiftKey && Math.abs(e.deltaX) < 1 ? 0 : e.deltaY
    const dx = Math.max(-140, Math.min(140, rawDx))
    const dy = Math.max(-140, Math.min(140, rawDy))
    cam.x += dx * 0.34
    cam.y += dy * 0.34
    cam.vx = Math.max(-14, Math.min(14, cam.vx * 0.35 + dx * 0.048))
    cam.vy = Math.max(-14, Math.min(14, cam.vy * 0.35 + dy * 0.048))
    if (worldRef.current) {
      worldRef.current.style.transform = `translate3d(${-cam.x}px, ${-cam.y}px, 0)`
    }
    const nextRange = computeRange(cam.x, cam.y, cellSize)
    const cur = macroRangeRef.current
    if (
      nextRange.minTx !== cur.minTx ||
      nextRange.maxTx !== cur.maxTx ||
      nextRange.minTy !== cur.minTy ||
      nextRange.maxTy !== cur.maxTy
    ) {
      macroRangeRef.current = nextRange
      setMacroRange(nextRange)
    }
  }

  const visibleBlocks = useMemo(() => {
    const blocks: { tx: number; ty: number }[] = []
    const seen = new Set<string>()
    for (let ty = macroRange.minTy; ty <= macroRange.maxTy; ty++) {
      for (let tx = macroRange.minTx; tx <= macroRange.maxTx; tx++) {
        const key = `${tx}:${ty}`
        seen.add(key)
        blocks.push({ tx, ty })
      }
    }
    // Always keep origin center block & immediate horizontal neighbors warm so focusing from afar is instant with zero black tiles
    for (const [tx, ty] of [
      [0, 0],
      [-1, 0],
      [1, 0]
    ] as const) {
      const key = `${tx}:${ty}`
      if (!seen.has(key)) {
        seen.add(key)
        blocks.push({ tx, ty })
      }
    }
    return blocks
  }, [macroRange])

  const handleSelectTile = useCallback(
    (tileKey: string, worldCx: number, worldCy: number) => {
      setJumpedHint(null)
      setSelectedTileKey(tileKey)
      glideCameraTo(worldCx, worldCy, 0.16)
    },
    [glideCameraTo]
  )

  const handleSelectHero = useCallback(() => {
    setJumpedHint(null)
    setSelectedTileKey('hero-spotlight')
    manualInteractUntilRef.current = 0
    if (!isFloatingMode) {
      glideCameraTo(3.5 * cellSize, 2.5 * cellSize, 0.16)
    }
  }, [cellSize, glideCameraTo, isFloatingMode])

  const handleOpenHero = useCallback(
    (el: HTMLElement) => {
      if (spotlightAlbum) openAlbumWithAnim(spotlightAlbum, el)
    },
    [openAlbumWithAnim, spotlightAlbum]
  )

  const handleMiniCardClick = () => {
    if (isFloatingMode && currentTrack) {
      openPlayerView()
      return
    }
    const centered = getCenteredHeroCam(cellSize)
    const dist = Math.hypot(camRef.current.x - centered.x, camRef.current.y - centered.y)
    if (dist > 90) {
      focusHeroAlbum()
    } else if (currentTrack) {
      openPlayerView()
    } else if (spotlightAlbum) {
      void openAlbum(spotlightAlbum)
    }
  }

  return (
    <section
      className={`collage-scene ${cursorHidden ? 'is-cursor-hidden' : ''}`}
      style={{ '--collage-accent': palette.accent || '#e4c997' } as React.CSSProperties}
      onPointerMove={resetCursorIdleTimer}
      onPointerDown={resetCursorIdleTimer}
      onWheel={resetCursorIdleTimer}
      onPointerLeave={() => {
        if (cursorTimerRef.current !== null) {
          window.clearTimeout(cursorTimerRef.current)
          cursorTimerRef.current = null
        }
        setCursorHidden(false)
      }}
    >
      {/* Top-Right In-Wall Search Bar + Random Album Picker Button */}
      <div ref={searchWrapRef} className="collage-top-toolbar collage-interactive-ctrl">
        <div className={`collage-search-pill ${searchOpen ? 'focused' : ''}`}>
          <Search size={14} className="collage-search-icon" />
          <input
            type="text"
            className="collage-search-input"
            placeholder="搜索歌曲 / 专辑定位..."
            value={searchQuery}
            onFocus={() => setSearchOpen(true)}
            onChange={(e) => {
              setSearchQuery(e.target.value)
              setSearchOpen(true)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && searchHits.length > 0) {
                e.preventDefault()
                const top = searchHits[0]
                jumpToAlbumOnWall(top.album, top.track)
              } else if (e.key === 'Escape') {
                setSearchOpen(false)
              }
            }}
          />
          {searchQuery && (
            <button
              className="collage-search-clear"
              onClick={() => {
                setSearchQuery('')
                setJumpedHint(null)
              }}
              title="清空"
            >
              <X size={13} />
            </button>
          )}
        </div>

        <button
          className={`collage-random-btn ${pickerLoading ? 'spinning' : ''}`}
          onClick={() => void triggerRandomPick()}
          disabled={pickerLoading || allAlbums.length === 0}
          title="随机挑选一张专辑"
        >
          {pickerLoading ? <Loader2 size={15} /> : <Dices size={15} />}
          <span>{pickerLoading ? '准备中...' : '随机挑一张'}</span>
        </button>

        {searchOpen && searchQuery.trim().length > 0 && (
          <div className="collage-search-dropdown">
            {searchHits.length === 0 ? (
              <div className="collage-search-empty">
                {searchingRemote ? '正在搜索曲库...' : '当前专辑墙未找到匹配的歌曲或专辑'}
              </div>
            ) : (
              searchHits.map((hit) => (
                <button
                  key={hit.key}
                  className="collage-search-item"
                  onClick={() => jumpToAlbumOnWall(hit.album, hit.track)}
                >
                  <div className="collage-search-thumb">
                    <CoverArt src={hit.coverUrl} alt={hit.title} thumb />
                  </div>
                  <div className="collage-search-meta">
                    <div className="collage-search-title">{hit.title}</div>
                    <div className="collage-search-sub">{hit.subtitle}</div>
                  </div>
                  <span className={`collage-search-tag ${hit.kind}`}>
                    {hit.kind === 'song' ? (
                      <>
                        <Music2 size={10} /> 歌曲
                      </>
                    ) : (
                      '专辑'
                    )}
                  </span>
                </button>
              ))
            )}
          </div>
        )}
      </div>

      {allAlbums.length === 0 ? (
        <div className="collage-empty">
          <Disc3 size={38} strokeWidth={1.4} />
          <span>当前音源暂无可展示的专辑</span>
        </div>
      ) : (
        <div
          ref={viewportRef}
          className={`collage-infinite-viewport ${isDragging ? 'is-dragging' : ''} ${
            isFloatingMode ? 'has-floating-layer' : ''
          } ${flipPreview ? 'is-flip-mounted' : ''} ${flipPreview?.active ? 'is-card-flipping' : ''}`}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={endPointerDrag}
          onPointerCancel={endPointerDrag}
          onWheel={handleWheel}
        >
          <div className="collage-shuffle-stage">
            <div
              ref={worldRef}
              className="collage-world-layer"
              style={{
                transform: `translate3d(${-camRef.current.x}px, ${-camRef.current.y}px, 0)`
              }}
            >
              {visibleBlocks.map(({ tx, ty }) => {
                const blockPrefix = `${tx}:${ty}:`
                const selectedInBlock =
                  selectedTileKey && selectedTileKey.startsWith(blockPrefix) ? selectedTileKey : null

                return (
                  <CollageMacroBlock
                    key={`${tx}:${ty}`}
                    tx={tx}
                    ty={ty}
                    cellSize={cellSize}
                    macroW={macroW}
                    macroH={macroH}
                    layoutSeed={layoutSeed}
                    surroundingAlbums={surroundingAlbums}
                    nextSeed={flipPreview?.nextSeed ?? null}
                    nextSurroundingAlbums={flipPreview?.nextSurrounding ?? null}
                    flipViewportRect={flipPreview?.viewportRect ?? null}
                    spotlightAlbum={!isFloatingMode && tx === 0 && ty === 0 ? spotlightAlbum : null}
                    hasFloatingSpotlight={isFloatingMode}
                    selectedTileKeyInBlock={selectedInBlock}
                    isFocusPulsing={!isFloatingMode && tx === 0 && ty === 0 && isFocusPulsing}
                    dragMovedRef={dragMovedRef}
                    onSelectTile={handleSelectTile}
                    onOpenTile={openAlbumWithAnim}
                    onSelectHero={handleSelectHero}
                    onOpenHero={handleOpenHero}
                  />
                )
              })}
            </div>
          </div>

          <div className="collage-dof-vignette" aria-hidden="true" />
        </div>
      )}

      {/* Floating Elevated Now-Playing Layer (only active when a track is playing; bottom wall auto-drifts!) */}
      {isFloatingMode && spotlightAlbum && !pickerOpen && allAlbums.length > 0 && (
        <div className="collage-floating-spotlight-layer" aria-label="正在播放悬空图层">
          <div className="collage-floating-backdrop-aura" aria-hidden="true" />
          <HeroSpotlightTile
            floating
            wallVisible={isVisible}
            spotlightAlbum={spotlightAlbum}
            left={0}
            top={0}
            width={Math.max(300, Math.round(cellSize * 3 - 8))}
            height={Math.max(300, Math.round(cellSize * 3 - 8))}
            isFocusPulsing={isFocusPulsing}
            onSingleClick={handleSelectHero}
            onDoubleClick={handleOpenHero}
            dragMovedRef={dragMovedRef}
          />
        </div>
      )}

      {/* Endless Linear 3D Cover-Flow Random Picker (Razor-Sharp HD, Never Wraps Into a Circle!) */}
      {pickerOpen && conveyorItems.length > 0 && (
        <EndlessCoverFlowPicker
          items={conveyorItems}
          winnerIndex={conveyorWinnerIdx}
          spinGeneration={spinGeneration}
          loading={pickerLoading}
          onClose={closePickerModal}
          onRespin={() => void triggerRandomPick()}
          onEnterAlbum={(alb, el) => {
            closePickerModal()
            openAlbumWithAnim(alb, el)
          }}
        />
      )}

      {/* Floating Quick Bar when Jumped via Search */}
      {jumpedHint && !pickerOpen && (
        <div className="collage-picked-dock collage-interactive-ctrl">
          <div className="collage-picked-info">
            <span className="collage-picked-badge search">
              <Search size={10} /> 已定位到专辑
            </span>
            <div className="collage-picked-title">
              {jumpedHint.track ? jumpedHint.track.title : jumpedHint.album.title}
            </div>
            <div className="collage-picked-artist">
              {jumpedHint.album.title} · {jumpedHint.album.artist}
            </div>
          </div>
          <div className="collage-picked-actions">
            {jumpedHint.track && (
              <button
                className="collage-picked-btn primary"
                onClick={() => void playTrackList([jumpedHint.track!], 0)}
              >
                <Play size={13} fill="currentColor" />
                <span>播放此曲</span>
              </button>
            )}
            <button
              className="collage-picked-btn"
              onClick={() => void openAlbum(jumpedHint.album)}
            >
              <span>进入专辑</span>
            </button>
            <button
              className="collage-picked-close"
              onClick={() => setJumpedHint(null)}
              title="关闭提示"
            >
              <X size={14} />
            </button>
          </div>
        </div>
      )}

      {/* Bottom-Left Floating Now-Playing Gallery Mini Card */}
      <button
        className="collage-mini-np"
        onClick={handleMiniCardClick}
        title="聚焦到当前专辑 / 进入完整黑胶播放页"
      >
        <div className="collage-mini-cover">
          <CoverArt
            src={currentTrack?.coverUrl ?? spotlightAlbum?.coverUrl}
            alt={currentTrack?.title ?? 'Vinyl'}
            thumb
          />
        </div>
        <div className="collage-mini-meta">
          <div className="collage-mini-eyebrow">
            {currentTrack ? '正在播放' : `${allAlbums.length} 张专辑墙`}
          </div>
          <div className="collage-mini-title">
            {currentTrack?.title ?? spotlightAlbum?.title ?? '探索专辑画廊'}
          </div>
          <div className="collage-mini-artist">
            {currentTrack?.artist ?? spotlightAlbum?.artist ?? ''}
          </div>
        </div>
      </button>

      {/* Bottom-Right Floating Gallery Shuffle Control (Zero-Flash 3D Card-Flip Shuffle) */}
      <div className="collage-fab-stack">
        <button
          className={`collage-fab-btn collage-shuffle-fab ${flipPreview ? 'is-shuffling' : ''}`}
          onClick={handleShuffleLayout}
          disabled={Boolean(flipPreview)}
          title="重新随机排布专辑墙"
        >
          <Shuffle size={16} />
        </button>
      </div>
    </section>
  )
}
