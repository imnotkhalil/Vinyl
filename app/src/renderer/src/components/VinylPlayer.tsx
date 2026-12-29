import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  AudioWaveform,
  Check,
  Clock,
  Disc3,
  Headphones,
  Layers,
  Moon,
  Plus,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Volume2,
  VolumeX
} from 'lucide-react'
import {
  BUILTIN_EQ_PRESETS,
  EQ_BAND_LABELS,
  normalizeEqBands
} from '../../../shared/audioDsp'
import {
  DEFAULT_AUDIO_DSP,
  type AudioQuality,
  type BackdropStyle,
  type ClockScreensaverStyle,
  type PlayerHardwareMode,
  type SleepTimerMode,
  type TurntableDeckStyle,
  type VinylMaterial
} from '../../../shared/types'
import { computeVinylSideInfo } from '../../../shared/vinylSide'
import { useAppStore } from '../store/useAppStore'
import { formatDuration } from '../utils/formatTime'
import { ClockScreensaver } from './ClockScreensaver'
import { CoverArt } from './CoverArt'
import { FluidBackdrop } from './FluidBackdrop'
import { SplitLyricsPanel, StageLyricsRibbon } from './LyricsOverlay'
import {
  CassetteDeckStage,
  CdPlayerStage,
  CinemaLyricsStage
} from './PlayerHardwareDecks'
import { SleeveLinerNotes } from './SleeveLinerNotes'
import { Tonearm } from './Tonearm'
import { VinylDisc } from './VinylDisc'

const HARDWARE_MODE_OPTIONS: Array<{ id: PlayerHardwareMode; label: string; desc: string }> = [
  { id: 'vinyl', label: '黑胶唱机', desc: '经典双联唱盘' },
  { id: 'cassette', label: '透明磁带机', desc: '实时卷带消长' },
  { id: 'cd', label: '透明 CD 机', desc: '激光彩虹衍射' },
  { id: 'cinema', label: '宽银幕影院', desc: '电影大字歌词' }
]

const MATERIAL_OPTIONS: Array<{ id: VinylMaterial; label: string }> = [
  { id: 'tinted', label: '自动彩胶' },
  { id: 'splatter', label: '泼墨大理石' },
  { id: 'picture', label: '图片胶' },
  { id: 'holographic', label: '镭射全息' },
  { id: 'classic', label: '经典黑胶' },
  { id: 'frosted', label: '水晶 CD 盘' }
]

const BACKDROP_STYLE_OPTIONS: Array<{ id: BackdropStyle; label: string }> = [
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

const VALID_BACKDROP_STYLES = new Set<BackdropStyle>(BACKDROP_STYLE_OPTIONS.map((b) => b.id))

const DECK_STYLE_OPTIONS: Array<{ id: TurntableDeckStyle; label: string }> = [
  { id: 'none', label: '极简悬浮' },
  { id: 'walnut', label: '胡桃木' },
  { id: 'aluminum', label: '拉丝银铝' },
  { id: 'acrylic', label: '透明亚克力' }
]

type AppearanceTab = 'hardware' | 'craft' | 'atmosphere'
const APPEARANCE_TAB_ORDER: AppearanceTab[] = ['hardware', 'craft', 'atmosphere']

const QUALITY_OPTIONS: Array<{ id: AudioQuality; label: string }> = [
  { id: 'standard', label: '标准 128k' },
  { id: 'high', label: '极高 320k' },
  { id: 'lossless', label: '无损 FLAC' },
  { id: 'hires', label: 'Hi-Res' }
]

const SLEEP_MINUTE_PRESETS = [15, 30, 45, 60]

interface VinylPlayerProps {
  onZenChange: (zenHidden: boolean) => void
  onCinemaBarsHiddenChange?: (hidden: boolean) => void
  dockHovering?: boolean
}

type RightPopoverMode = 'appearance' | 'audio' | null

const SPLIT_LYRICS_OFFSET_STORAGE_KEY = 'vinyl_split_lyrics_offset_x_v1'
const SPLIT_LYRICS_OPEN_STORAGE_KEY = 'vinyl_split_lyrics_open_v1'

function loadSplitLyricsOffsetX(): number {
  try {
    const raw = window.localStorage.getItem(SPLIT_LYRICS_OFFSET_STORAGE_KEY)
    if (raw !== null) {
      const n = Number(raw)
      if (Number.isFinite(n)) return Math.max(-220, Math.min(220, Math.round(n)))
    }
    // Migrate from previous layout key if present
    const legacy = window.localStorage.getItem('vinyl_split_lyrics_layout_v1')
    if (legacy) {
      const parsed = JSON.parse(legacy) as { offsetX?: number }
      if (Number.isFinite(Number(parsed.offsetX))) {
        return Math.max(-220, Math.min(220, Math.round(Number(parsed.offsetX))))
      }
    }
  } catch {
    // ignore
  }
  return 0
}

function loadSplitLyricsOpen(): boolean {
  try {
    return window.localStorage.getItem(SPLIT_LYRICS_OPEN_STORAGE_KEY) === '1'
  } catch {
    return false
  }
}
type AudioConsoleTab = 'sound' | 'eq' | 'sleep'
const AUDIO_TAB_ORDER: AudioConsoleTab[] = ['sound', 'eq', 'sleep']

/** Animates container height smoothly whenever tabbed console content expands or shrinks */
const SmoothHeightBox: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const innerRef = useRef<HTMLDivElement | null>(null)
  const [height, setHeight] = useState<number | undefined>(undefined)
  const [ready, setReady] = useState(false)

  useLayoutEffect(() => {
    const inner = innerRef.current
    if (!inner) return
    const measure = () => {
      const h = Math.ceil(inner.offsetHeight)
      if (h > 0) setHeight(h)
    }
    measure()
    const rafId = window.requestAnimationFrame(() => setReady(true))
    const ro = new ResizeObserver(measure)
    ro.observe(inner)
    return () => {
      window.cancelAnimationFrame(rafId)
      ro.disconnect()
    }
  }, [])

  return (
    <div
      className={`console-smooth-height ${ready ? 'is-ready' : ''}`}
      style={height !== undefined ? { height } : undefined}
    >
      <div ref={innerRef} className="console-smooth-height-inner">
        {children}
      </div>
    </div>
  )
}

function useAnimatedPresence(open: boolean, exitMs = 240): { mounted: boolean; closing: boolean } {
  const [mounted, setMounted] = useState(open)
  const [closing, setClosing] = useState(false)

  useEffect(() => {
    if (open) {
      setMounted(true)
      setClosing(false)
      return
    }
    if (!mounted) return
    setClosing(true)
    const timer = window.setTimeout(() => {
      setMounted(false)
      setClosing(false)
    }, exitMs)
    return () => window.clearTimeout(timer)
  }, [open, mounted, exitMs])

  return { mounted, closing }
}

export const VinylPlayer: React.FC<VinylPlayerProps> = ({
  onZenChange,
  onCinemaBarsHiddenChange,
  dockHovering = false
}) => {
  const currentTrack = useAppStore((s) => s.currentTrack)
  const queue = useAppStore((s) => s.queue)
  const queueIndex = useAppStore((s) => s.queueIndex)
  const playbackOriginTab = useAppStore((s) => s.playbackOriginTab)
  const shuffle = useAppStore((s) => s.shuffle)
  const isPlaying = useAppStore((s) => s.isPlaying)
  const currentTime = useAppStore((s) => s.currentTime)
  const duration = useAppStore((s) => s.duration)
  const volume = useAppStore((s) => s.volume)
  const actualQuality = useAppStore((s) => s.actualQuality)
  const lyrics = useAppStore((s) => s.lyrics)
  const showLyrics = useAppStore((s) => s.showLyrics)
  const palette = useAppStore((s) => s.playerPalette)
  const currentMotionCoverUrl = useAppStore((s) => s.currentMotionCoverUrl)
  const playerTransitionOrigin = useAppStore((s) => s.playerTransitionOrigin)
  const clearPlayerTransitionOrigin = useAppStore((s) => s.clearPlayerTransitionOrigin)
  const settings = useAppStore((s) => s.settings)
  const sleepTimer = useAppStore((s) => s.sleepTimer)
  const isFlippingSide = useAppStore((s) => s.isFlippingSide)
  const flipTargetSide = useAppStore((s) => s.flipTargetSide)
  const audioOutputDevices = useAppStore((s) => s.audioOutputDevices)
  const showSettings = useAppStore((s) => s.showSettings)
  const showQueueDrawer = useAppStore((s) => s.showQueueDrawer)
  const showSourceHub = useAppStore((s) => s.showSourceHub)
  const playlistPickerOpen = useAppStore((s) => Boolean(s.playlistPickerTrack))

  const togglePlayPause = useAppStore((s) => s.togglePlayPause)
  const playPrev = useAppStore((s) => s.playPrev)
  const playNext = useAppStore((s) => s.playNext)
  const seekTo = useAppStore((s) => s.seekTo)
  const setVolume = useAppStore((s) => s.setVolume)
  const setVinylMaterial = useAppStore((s) => s.setVinylMaterial)
  const setDeckStyle = useAppStore((s) => s.setDeckStyle)
  const setAudioQuality = useAppStore((s) => s.setAudioQuality)
  const updateAudioDsp = useAppStore((s) => s.updateAudioDsp)
  const selectEqPreset = useAppStore((s) => s.selectEqPreset)
  const setEqBandGain = useAppStore((s) => s.setEqBandGain)
  const saveCustomEqPreset = useAppStore((s) => s.saveCustomEqPreset)
  const deleteCustomEqPreset = useAppStore((s) => s.deleteCustomEqPreset)
  const refreshAudioOutputDevices = useAppStore((s) => s.refreshAudioOutputDevices)
  const setAudioOutputDevice = useAppStore((s) => s.setAudioOutputDevice)
  const setSleepTimer = useAppStore((s) => s.setSleepTimer)
  const cancelSleepTimer = useAppStore((s) => s.cancelSleepTimer)
  const previewSettings = useAppStore((s) => s.previewSettings)
  const updateSettings = useAppStore((s) => s.updateSettings)
  const toggleLyrics = useAppStore((s) => s.toggleLyrics)
  const openAlbum = useAppStore((s) => s.openAlbum)
  const openArtist = useAppStore((s) => s.openArtist)
  const showToast = useAppStore((s) => s.showToast)

  const [zenHidden, setZenHidden] = useState(false)
  const [cinemaBarsHidden, setCinemaBarsHidden] = useState(false)
  const [rightPopover, setRightPopover] = useState<RightPopoverMode>(null)
  const [appearanceTab, setAppearanceTab] = useState<AppearanceTab>('hardware')
  const [appearanceTabDir, setAppearanceTabDir] = useState<1 | -1>(1)
  const [clockScreensaverOpen, setClockScreensaverOpen] = useState(false)
  const [splitLyricsOpen, setSplitLyricsOpen] = useState<boolean>(() => loadSplitLyricsOpen())
  const [splitLyricsOffsetX, setSplitLyricsOffsetX] = useState<number>(() =>
    loadSplitLyricsOffsetX()
  )
  const [audioTab, setAudioTab] = useState<AudioConsoleTab>('sound')
  const [audioTabDir, setAudioTabDir] = useState<1 | -1>(1)
  const [outputOpen, setOutputOpen] = useState(false)

  const outputPresence = useAnimatedPresence(outputOpen, 240)
  const appearancePresence = useAnimatedPresence(rightPopover === 'appearance', 240)
  const audioPresence = useAnimatedPresence(rightPopover === 'audio', 240)

  const handleSetSplitLyricsOpen = (next: boolean) => {
    setSplitLyricsOpen(next)
    try {
      window.localStorage.setItem(SPLIT_LYRICS_OPEN_STORAGE_KEY, next ? '1' : '0')
    } catch {
      // ignore
    }
  }

  const handleSplitLyricsOffsetXChange = (nextX: number, commit = false) => {
    const clamped = Math.max(-220, Math.min(220, Math.round(nextX)))
    setSplitLyricsOffsetX(clamped)
    if (commit) {
      try {
        window.localStorage.setItem(SPLIT_LYRICS_OFFSET_STORAGE_KEY, String(clamped))
      } catch {
        // ignore
      }
    }
  }

  const switchAppearanceTab = (next: AppearanceTab) => {
    if (next === appearanceTab) return
    const prevIdx = APPEARANCE_TAB_ORDER.indexOf(appearanceTab)
    const nextIdx = APPEARANCE_TAB_ORDER.indexOf(next)
    setAppearanceTabDir(nextIdx >= prevIdx ? 1 : -1)
    setAppearanceTab(next)
  }

  const switchAudioTab = (next: AudioConsoleTab) => {
    if (next === audioTab) return
    const prevIdx = AUDIO_TAB_ORDER.indexOf(audioTab)
    const nextIdx = AUDIO_TAB_ORDER.indexOf(next)
    setAudioTabDir(nextIdx >= prevIdx ? 1 : -1)
    setAudioTab(next)
  }
  const [customPresetName, setCustomPresetName] = useState('')
  const [savingPreset, setSavingPreset] = useState(false)
  const [fromShelf] = useState(() => playerTransitionOrigin?.mode === 'shelf')
  const [fromOverlay] = useState(() => !playerTransitionOrigin)
  const [displayedCover, setDisplayedCover] = useState<{
    key: string
    url?: string
    alt: string
  }>(() => ({
    key: currentTrack?.id ?? 'empty',
    url: currentTrack?.coverUrl,
    alt: currentTrack?.albumTitle ?? 'Vinyl'
  }))
  const [incomingCover, setIncomingCover] = useState<{
    key: string
    url?: string
    alt: string
    ready: boolean
  } | null>(null)
  const coverSwapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const coverFallbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const zenTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const cinemaTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const lastMousePosRef = useRef<{ x: number; y: number }>({ x: -1, y: -1 })
  const sleeveSceneRef = useRef<HTMLDivElement | null>(null)

  const dsp = settings.audioDsp ?? DEFAULT_AUDIO_DSP
  const eqBands = useMemo(() => normalizeEqBands(dsp.eqBands), [dsp.eqBands])
  const deckStyle: TurntableDeckStyle = settings.deckStyle ?? 'none'
  const hardwareMode: PlayerHardwareMode = settings.playerHardwareMode ?? 'vinyl'
  const sleeveParallaxEnabled = settings.sleeveParallaxEnabled !== false
  const rawBackdropStyle = settings.backdropStyle ?? 'liquid'
  const backdropStyle: BackdropStyle = VALID_BACKDROP_STYLES.has(rawBackdropStyle)
    ? rawBackdropStyle
    : 'ink_smoke'
  const clockStyle: ClockScreensaverStyle = settings.clockScreensaverStyle ?? 'frosted'
  const clockScale = Math.max(60, Math.min(160, Math.round(settings.clockScreensaverScale ?? 100)))
  const clockFontScale = Math.max(
    70,
    Math.min(160, Math.round(settings.clockScreensaverFontScale ?? 100))
  )
  const clockVinylMode = settings.clockScreensaverVinylMode ?? 'both'
  const clockShowLyrics = settings.clockScreensaverShowLyrics !== false
  const clockIdleSec = Math.max(0, Math.round(settings.clockScreensaverIdleSec ?? 0))

  // Subtle 3D pointer-tilt parallax & holographic foil lighting on the album sleeve
  const handleSleevePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!sleeveParallaxEnabled || showLyrics) return
    const el = e.currentTarget
    const rect = el.getBoundingClientRect()
    const nx = Math.max(-1, Math.min(1, ((e.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1))
    const ny = Math.max(-1, Math.min(1, ((e.clientY - rect.top) / Math.max(1, rect.height)) * 2 - 1))
    el.style.setProperty('--sleeve-rx', `${(-ny * 7.5).toFixed(2)}deg`)
    el.style.setProperty('--sleeve-ry', `${(nx * 7.5).toFixed(2)}deg`)
    el.style.setProperty('--sleeve-gx', `${((nx + 1) * 50).toFixed(1)}%`)
    el.style.setProperty('--sleeve-gy', `${((ny + 1) * 50).toFixed(1)}%`)
  }

  const handleSleevePointerLeave = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = e.currentTarget
    el.style.setProperty('--sleeve-rx', '0deg')
    el.style.setProperty('--sleeve-ry', '0deg')
    el.style.setProperty('--sleeve-gx', '50%')
    el.style.setProperty('--sleeve-gy', '50%')
  }

  const sideInfo = useMemo(
    () => computeVinylSideInfo(queue, queueIndex, playbackOriginTab, shuffle),
    [queue, queueIndex, playbackOriginTab, shuffle]
  )
  const activeSideLabel: 'A' | 'B' = isFlippingSide && flipTargetSide ? flipTargetSide : sideInfo.side
  const anyPopoverOpen =
    rightPopover !== null ||
    outputOpen ||
    showSettings ||
    showQueueDrawer ||
    showSourceHub ||
    playlistPickerOpen

  // Optional idle auto-enter into Depth Clock Screensaver when configured in Settings
  useEffect(() => {
    if (clockIdleSec <= 0 || clockScreensaverOpen) return
    let timer: number | null = null
    const arm = () => {
      if (timer) window.clearTimeout(timer)
      if (anyPopoverOpen) return
      timer = window.setTimeout(() => {
        setClockScreensaverOpen(true)
      }, clockIdleSec * 1000)
    }
    const onMove = () => arm()
    const onKey = () => arm()
    const onDown = () => arm()
    arm()
    window.addEventListener('mousemove', onMove)
    window.addEventListener('keydown', onKey)
    window.addEventListener('pointerdown', onDown)
    return () => {
      if (timer) window.clearTimeout(timer)
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('pointerdown', onDown)
    }
  }, [clockIdleSec, clockScreensaverOpen, anyPopoverOpen])

  // Preload-gated zero-jump cover crossfade
  useEffect(() => {
    const nextKey = currentTrack?.id ?? 'empty'
    const nextUrl = currentTrack?.coverUrl
    if (nextUrl === displayedCover.url) {
      if (coverSwapTimerRef.current) clearTimeout(coverSwapTimerRef.current)
      if (coverFallbackTimerRef.current) clearTimeout(coverFallbackTimerRef.current)
      setIncomingCover(null)
      return
    }
    if (coverSwapTimerRef.current) clearTimeout(coverSwapTimerRef.current)
    if (coverFallbackTimerRef.current) clearTimeout(coverFallbackTimerRef.current)

    setIncomingCover({
      key: `${nextKey}-${nextUrl ?? 'none'}`,
      url: nextUrl,
      alt: currentTrack?.albumTitle ?? 'Vinyl',
      ready: false
    })

    coverFallbackTimerRef.current = setTimeout(() => {
      setIncomingCover((prev) => (prev && prev.url === nextUrl ? { ...prev, ready: true } : prev))
    }, 950)

    return () => {
      if (coverFallbackTimerRef.current) clearTimeout(coverFallbackTimerRef.current)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentTrack?.id, currentTrack?.coverUrl])

  useEffect(() => {
    if (!incomingCover?.ready) return
    if (coverSwapTimerRef.current) clearTimeout(coverSwapTimerRef.current)
    const promoted = {
      key: incomingCover.key,
      url: incomingCover.url,
      alt: incomingCover.alt
    }
    coverSwapTimerRef.current = setTimeout(() => {
      setDisplayedCover(promoted)
      setIncomingCover((cur) => (cur && cur.key === promoted.key ? null : cur))
    }, 520)
    return () => {
      if (coverSwapTimerRef.current) clearTimeout(coverSwapTimerRef.current)
    }
  }, [incomingCover?.key, incomingCover?.ready, incomingCover?.url, incomingCover?.alt])

  // Shared-element FLIP glide from AlbumDetail sleeve into turntable sleeve position
  useLayoutEffect(() => {
    const el = sleeveSceneRef.current
    if (!el) return
    if (playerTransitionOrigin && playerTransitionOrigin.mode === 'flat') {
      const target = el.getBoundingClientRect()
      const dx =
        playerTransitionOrigin.left +
        playerTransitionOrigin.width / 2 -
        (target.left + target.width / 2)
      const dy =
        playerTransitionOrigin.top +
        playerTransitionOrigin.height / 2 -
        (target.top + target.height / 2)
      const scale = Math.max(
        0.65,
        Math.min(1.25, playerTransitionOrigin.height / Math.max(1, target.height))
      )

      el.style.transition = 'none'
      el.style.transform = `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0) scale(${scale.toFixed(3)})`
      void el.offsetWidth

      let cleanupTimer: ReturnType<typeof setTimeout> | null = null
      const raf = requestAnimationFrame(() => {
        el.style.transition = 'transform 880ms cubic-bezier(0.16, 1, 0.3, 1)'
        el.style.transform = 'translate3d(0, 0, 0) scale(1)'
        cleanupTimer = setTimeout(() => {
          el.style.transition = ''
          el.style.transform = ''
        }, 670)
      })
      clearPlayerTransitionOrigin()
      return () => {
        cancelAnimationFrame(raf)
        if (cleanupTimer) clearTimeout(cleanupTimer)
      }
    }
    if (playerTransitionOrigin) {
      clearPlayerTransitionOrigin()
    }
    return undefined
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const resetZenTimer = () => {
    setZenHidden(false)
    onZenChange(false)
    if (zenTimerRef.current) clearTimeout(zenTimerRef.current)
    const fadeSec = Number(settings.zenAutoFadeSec ?? 3.5)
    if (fadeSec <= 0 || anyPopoverOpen) return
    zenTimerRef.current = setTimeout(() => {
      setZenHidden(true)
      onZenChange(true)
    }, Math.max(800, fadeSec * 1000))
  }

  useEffect(() => {
    resetZenTimer()
    const onGlobalMove = (e: MouseEvent) => {
      const prev = lastMousePosRef.current
      if (prev.x >= 0 && Math.hypot(e.clientX - prev.x, e.clientY - prev.y) < 2) {
        return
      }
      lastMousePosRef.current = { x: e.clientX, y: e.clientY }
      resetZenTimer()
    }
    const onGlobalKey = () => resetZenTimer()
    window.addEventListener('mousemove', onGlobalMove, { passive: true })
    window.addEventListener('keydown', onGlobalKey, { passive: true })
    return () => {
      window.removeEventListener('mousemove', onGlobalMove)
      window.removeEventListener('keydown', onGlobalKey)
      if (zenTimerRef.current) clearTimeout(zenTimerRef.current)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [anyPopoverOpen, settings.zenAutoFadeSec])

  useEffect(() => {
    return () => {
      onZenChange(false)
      onCinemaBarsHiddenChange?.(false)
    }
  }, [onZenChange, onCinemaBarsHiddenChange])

  // Optional 1-5s idle auto-hide for Widescreen Cinema top track chip & bottom player dock
  useEffect(() => {
    const enabled =
      hardwareMode === 'cinema' &&
      Boolean(settings.cinemaBarsAutoHide) &&
      !showLyrics &&
      !anyPopoverOpen &&
      !dockHovering &&
      !clockScreensaverOpen

    if (cinemaTimerRef.current) {
      clearTimeout(cinemaTimerRef.current)
      cinemaTimerRef.current = null
    }

    if (!enabled) {
      setCinemaBarsHidden(false)
      onCinemaBarsHiddenChange?.(false)
      return
    }

    const delayMs =
      Math.max(1, Math.min(5, Math.round(settings.cinemaBarsHideSec ?? 3))) * 1000
    let lastX = -1
    let lastY = -1

    const scheduleHide = () => {
      setCinemaBarsHidden(false)
      onCinemaBarsHiddenChange?.(false)
      if (cinemaTimerRef.current) clearTimeout(cinemaTimerRef.current)
      cinemaTimerRef.current = setTimeout(() => {
        setCinemaBarsHidden(true)
        onCinemaBarsHiddenChange?.(true)
      }, delayMs)
    }

    const onMove = (e: MouseEvent) => {
      if (lastX >= 0 && Math.hypot(e.clientX - lastX, e.clientY - lastY) < 2) return
      lastX = e.clientX
      lastY = e.clientY
      scheduleHide()
    }
    const onWake = () => scheduleHide()

    scheduleHide()
    window.addEventListener('mousemove', onMove, { passive: true })
    window.addEventListener('mousedown', onWake, { passive: true })
    window.addEventListener('keydown', onWake, { passive: true })
    return () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mousedown', onWake)
      window.removeEventListener('keydown', onWake)
      if (cinemaTimerRef.current) {
        clearTimeout(cinemaTimerRef.current)
        cinemaTimerRef.current = null
      }
    }
  }, [
    hardwareMode,
    settings.cinemaBarsAutoHide,
    settings.cinemaBarsHideSec,
    showLyrics,
    anyPopoverOpen,
    dockHovering,
    clockScreensaverOpen,
    onCinemaBarsHiddenChange
  ])

  // Remember user's chosen lyrics presentation mode across track switches (never auto-reset when lyrics briefly reload)
  const splitLyricsActive = splitLyricsOpen && hardwareMode !== 'cinema'

  useEffect(() => {
    if (!splitLyricsActive) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopImmediatePropagation()
        handleSetSplitLyricsOpen(false)
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [splitLyricsActive])

  const hudClass = zenHidden ? 'zen-hidden' : ''

  const openCurrentAlbumDetail = () => {
    if (!currentTrack) return
    setRightPopover(null)
    const sp = useAppStore.getState().spaces[currentTrack.source]
    const existing = [
      ...(sp?.shelf?.visibleAlbums ?? []),
      ...(sp?.shelf?.hiddenAlbums ?? [])
    ].find((a) => a.id === currentTrack.albumId)
    void openAlbum(
      existing ?? {
        id: currentTrack.albumId,
        source: currentTrack.source,
        title: currentTrack.albumTitle,
        artist: currentTrack.artist,
        coverUrl: currentTrack.coverUrl,
        year: currentTrack.year,
        trackCount: 0,
        totalPlayCount: 0,
        collectedTrackCount: 0
      },
      { palette }
    )
  }

  const sleepBadgeText =
    sleepTimer.mode === 'minutes'
      ? formatDuration(sleepTimer.remainingSec)
      : sleepTimer.mode === 'end_of_track'
        ? '本曲后停'
        : sleepTimer.mode === 'end_of_album'
          ? '本专后停'
          : ''

  return (
    <section
      className={`player-scene ${fromShelf ? 'from-shelf' : fromOverlay ? 'from-overlay' : ''}`}
      onPointerDown={() => {
        resetZenTimer()
        if (rightPopover) setRightPopover(null)
        if (outputOpen) setOutputOpen(false)
      }}
    >
      {/* Beat-Reactive Multi-Mode WebGL Optical Backdrop (Liquid Silk / Prism / Ripple / Bokeh) */}
      <FluidBackdrop
        colors={palette.meshColors}
        isPlaying={isPlaying}
        styleMode={backdropStyle}
      />

      {/* Main Centerpiece: 4 Physical Player Form Factors (Vinyl / Transparent Cassette / Laser CD / Cinema) */}
      {(hardwareMode === 'vinyl' ||
        (splitLyricsActive && (hardwareMode === 'cd' || hardwareMode === 'cassette'))) && (
        <div
          className={`turntable-stage ${deckStyle !== 'none' && hardwareMode === 'vinyl' ? 'has-deck' : ''} ${
            splitLyricsActive ? 'is-split-lyrics' : ''
          }`}
        >
          <div
            ref={sleeveSceneRef}
            className={`sleeve-flip-scene ${fromShelf ? 'from-shelf' : ''} ${
              sleeveParallaxEnabled && !showLyrics ? 'has-parallax' : ''
            }`}
            onPointerMove={handleSleevePointerMove}
            onPointerLeave={handleSleevePointerLeave}
          >
            <div className={`sleeve-flip-card ${showLyrics ? 'flipped' : ''}`}>
              <div
                className="sleeve-flip-face sleeve-flip-front"
                onClick={() => {
                  if (splitLyricsActive) {
                    handleSetSplitLyricsOpen(false)
                  } else {
                    toggleLyrics()
                  }
                }}
                title={
                  splitLyricsActive
                    ? '点击封套收起歌词、恢复唱片播放台'
                    : '点击封套翻面查看唱片内页'
                }
              >
                <div className="cover-swap-layer cover-swap-base">
                  <CoverArt
                    key={displayedCover.url ?? 'empty-base'}
                    src={displayedCover.url}
                    alt={displayedCover.alt}
                    highRes
                    motionUrl={!showLyrics && !incomingCover ? currentMotionCoverUrl : null}
                  />
                </div>

                {incomingCover && (
                  <div
                    key={incomingCover.key}
                    className={`cover-swap-layer cover-swap-incoming ${
                      incomingCover.ready ? 'ready' : ''
                    }`}
                  >
                    <CoverArt
                      src={incomingCover.url}
                      alt={incomingCover.alt}
                      highRes
                      motionUrl={!showLyrics ? currentMotionCoverUrl : null}
                      onImageLoad={() => {
                        requestAnimationFrame(() => {
                          requestAnimationFrame(() => {
                            setIncomingCover((prev) =>
                              prev && prev.key === incomingCover.key && !prev.ready
                                ? { ...prev, ready: true }
                                : prev
                            )
                          })
                        })
                      }}
                    />
                  </div>
                )}
              </div>

              <div className="sleeve-flip-face sleeve-flip-back">
                <SleeveLinerNotes
                  active={showLyrics}
                  isDarkText={palette.isDarkText}
                  onFlipFront={toggleLyrics}
                />
              </div>
            </div>
          </div>

          <div className={`turntable-right-slot ${splitLyricsActive ? 'is-split-lyrics' : ''}`}>
            {hardwareMode === 'vinyl' && (
              <div className={`turntable-disc-wrap turntable-deck deck-${deckStyle}`}>
                <div
                  className={`turntable-disc-retract-layer ${
                    splitLyricsActive ? 'is-retracted' : ''
                  }`}
                >
                  {deckStyle !== 'none' && (
                    <>
                      <div className="deck-plinth-chassis" aria-hidden="true">
                        <span className="deck-screw tl" />
                        <span className="deck-screw tr" />
                        <span className="deck-screw bl" />
                        <span className="deck-screw br" />
                        <span
                          className={`deck-power-led ${isPlaying && !isFlippingSide && !splitLyricsActive ? 'lit' : ''}`}
                        />
                        <span className="deck-speed-plate">33⅓ · HI-FI</span>
                      </div>
                      <div className="deck-platter-well" aria-hidden="true" />
                    </>
                  )}

                  <VinylDisc
                    track={currentTrack}
                    isPlaying={isPlaying && !isFlippingSide && !splitLyricsActive}
                    material={settings.vinylMaterial}
                    palette={palette}
                    sideLabel={activeSideLabel}
                    isFlipping={isFlippingSide}
                    onClickDisc={() => void togglePlayPause()}
                  />
                  <Tonearm
                    isPlaying={isPlaying && !isFlippingSide && !splitLyricsActive}
                    currentTime={currentTime}
                    duration={duration}
                    onTogglePlay={() => void togglePlayPause()}
                    onSeek={seekTo}
                  />
                </div>
              </div>
            )}

            <SplitLyricsPanel
              track={currentTrack}
              lines={lyrics}
              currentTime={currentTime}
              duration={duration}
              isPlaying={isPlaying}
              showTranslation={settings.showLyricTranslation}
              active={splitLyricsActive}
              offsetX={splitLyricsOffsetX}
              fontScale={settings.splitLyricsFontScale ?? 1}
              onOffsetXChange={handleSplitLyricsOffsetXChange}
              onSeek={seekTo}
            />
          </div>
        </div>
      )}

      {hardwareMode === 'cassette' && !splitLyricsActive && (
        <CassetteDeckStage
          track={currentTrack}
          isPlaying={isPlaying}
          currentTime={currentTime}
          duration={duration}
          palette={palette}
          showLinerNotes={showLyrics}
          onTogglePlay={() => void togglePlayPause()}
          onPrev={() => void playPrev()}
          onNext={() => void playNext()}
          onToggleLinerNotes={toggleLyrics}
        />
      )}

      {hardwareMode === 'cd' && !splitLyricsActive && (
        <CdPlayerStage
          track={currentTrack}
          isPlaying={isPlaying}
          currentTime={currentTime}
          duration={duration}
          palette={palette}
          showLinerNotes={showLyrics}
          onTogglePlay={() => void togglePlayPause()}
          onPrev={() => void playPrev()}
          onNext={() => void playNext()}
          onToggleLinerNotes={toggleLyrics}
        />
      )}

      {hardwareMode === 'cinema' && (
        <CinemaLyricsStage
          track={currentTrack}
          lines={lyrics}
          currentTime={currentTime}
          duration={duration}
          isPlaying={isPlaying}
          showTranslation={settings.showLyricTranslation}
          palette={palette}
          showLinerNotes={showLyrics}
          barsHidden={cinemaBarsHidden}
          onToggleLinerNotes={toggleLyrics}
          onSeek={seekTo}
        />
      )}

      {/* Synchronized Pure-White Karaoke Lyrics centered strictly between Hardware Stage and Bottom Player Dock (click to expand Split Lyrics; stays visible even when sleeve is flipped) */}
      {hardwareMode !== 'cinema' && settings.showStageLyrics && lyrics.length > 0 && (
        <div
          className={`stage-lyrics-band ${
            dockHovering || settings.pinPlayerDockExpanded ? 'dock-expanded' : ''
          } ${splitLyricsActive ? 'is-split-hidden' : ''}`}
        >
          <StageLyricsRibbon
            lines={lyrics}
            currentTime={currentTime}
            duration={duration}
            isPlaying={isPlaying}
            showTranslation={settings.showLyricTranslation}
            dockExpanded={false}
            onClick={() => handleSetSplitLyricsOpen(true)}
          />
        </div>
      )}

      {/* Bottom-Left HUD: Audio Output Device Picker + Volume (Honoring MD Vinyl AirPlay position) */}
      <div
        className={`player-hud-bottom-left-v11 ${hudClass}`}
        onPointerDown={(e) => e.stopPropagation()}
      >
        {outputPresence.mounted && (
          <div
            className={`player-unified-popover output-device-popover ${outputPresence.closing ? 'is-closing' : ''}`}
          >
            <div className="player-unified-popover-scroll">
              <div className="player-pop-section">
                <div className="player-pop-label">
                  {volume === 0 ? <VolumeX size={13} /> : <Volume2 size={13} />}
                  <span>主音量</span>
                  <span className="player-pop-badge">{Math.round(volume * 100)}%</span>
                </div>
                <div className="output-vol-row">
                  <button
                    type="button"
                    className="output-mute-btn"
                    onClick={() => setVolume(volume > 0 ? 0 : 0.85)}
                    title={volume > 0 ? '静音' : '恢复音量'}
                  >
                    {volume === 0 ? <VolumeX size={14} /> : <Volume2 size={14} />}
                  </button>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.02}
                    value={volume}
                    onChange={(e) => setVolume(Number(e.target.value))}
                    className="output-vol-slider"
                    aria-label="主音量"
                  />
                </div>
              </div>

              <div className="player-pop-section">
                <div className="player-pop-label">
                  <Headphones size={13} />
                  <span>音频输出设备</span>
                  <button
                    type="button"
                    className="output-refresh-btn"
                    onClick={() => void refreshAudioOutputDevices()}
                    title="刷新系统音频设备列表"
                  >
                    <RefreshCw size={11} />
                  </button>
                </div>
                <div className="output-device-list">
                  {audioOutputDevices.map((dev) => {
                    const active = (dsp.outputDeviceId || 'default') === dev.deviceId
                    return (
                      <button
                        key={dev.deviceId}
                        type="button"
                        className={`output-device-item ${active ? 'active' : ''}`}
                        onClick={() => void setAudioOutputDevice(dev.deviceId)}
                      >
                        <span className="output-device-name">{dev.label}</span>
                        {active && <Check size={13} />}
                      </button>
                    )
                  })}
                </div>
              </div>
            </div>
          </div>
        )}

        <button
          className={`glass-circle-btn ${outputOpen ? 'active' : ''}`}
          onClick={() => {
            const next = !outputOpen
            setOutputOpen(next)
            if (next) {
              setRightPopover(null)
              void refreshAudioOutputDevices()
            }
          }}
          title="音频输出设备与音量"
          style={{
            background: outputOpen ? 'rgba(255,255,255,0.26)' : undefined
          }}
        >
          {volume === 0 ? <VolumeX size={17} /> : <Headphones size={17} />}
        </button>
      </div>

      {/* Bottom-Right HUD: Sleep Countdown Pill + Appearance Popover + Audio Console Popover */}
      <div
        className={`player-hud-bottom-right ${hudClass}`}
        onPointerDown={(e) => e.stopPropagation()}
      >
        {/* 1. Unified Appearance Workshop Popover (Tabbed: Hardware Decks | Bespoke Disc Craft | Optical Backdrop & Clock) */}
        {appearancePresence.mounted && (
          <div
            className={`player-unified-popover appearance-workshop-popover ${appearancePresence.closing ? 'is-closing' : ''}`}
            style={{ width: 316 }}
          >
            <div className="player-unified-popover-scroll">
              <div className="console-tab-bar" role="tablist">
                <div
                  className="console-tab-indicator"
                  style={{
                    transform: `translate3d(${APPEARANCE_TAB_ORDER.indexOf(appearanceTab) * 100}%, 0, 0)`
                  }}
                  aria-hidden="true"
                />
                <button
                  type="button"
                  role="tab"
                  aria-selected={appearanceTab === 'hardware'}
                  className={`console-tab-btn ${appearanceTab === 'hardware' ? 'active' : ''}`}
                  onClick={() => switchAppearanceTab('hardware')}
                >
                  形态
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={appearanceTab === 'craft'}
                  className={`console-tab-btn ${appearanceTab === 'craft' ? 'active' : ''}`}
                  onClick={() => switchAppearanceTab('craft')}
                >
                  工艺
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={appearanceTab === 'atmosphere'}
                  className={`console-tab-btn ${appearanceTab === 'atmosphere' ? 'active' : ''}`}
                  onClick={() => switchAppearanceTab('atmosphere')}
                >
                  光影
                </button>
              </div>

              <SmoothHeightBox>
                <div
                  key={appearanceTab}
                  className={`console-tab-panel ${appearanceTabDir > 0 ? 'from-right' : 'from-left'}`}
                >
              {appearanceTab === 'hardware' && (
                <>
                  <div className="player-pop-section">
                    <div className="player-pop-label">
                      <Layers size={13} />
                      <span>实体播放机形态</span>
                    </div>
                    <div className="player-pop-chips cols-2">
                      {HARDWARE_MODE_OPTIONS.map((mode) => (
                        <button
                          key={mode.id}
                          type="button"
                          className={`player-pop-chip is-hardware-tile ${hardwareMode === mode.id ? 'active' : ''}`}
                          onClick={() => {
                            if (mode.id !== 'cinema' && splitLyricsOpen) {
                              handleSetSplitLyricsOpen(false)
                            }
                            void updateSettings({ playerHardwareMode: mode.id })
                          }}
                        >
                          <strong>{mode.label}</strong>
                          <span>{mode.desc}</span>
                        </button>
                      ))}
                    </div>
                  </div>

                  {splitLyricsActive && (
                    <div className="player-pop-section">
                      <div className="player-pop-label">
                        <Sparkles size={13} />
                        <span>分栏歌词字号</span>
                        <span className="player-pop-badge">
                          {Math.round((settings.splitLyricsFontScale ?? 1) * 100)}%
                        </span>
                      </div>
                      <div className="output-vol-row">
                        <input
                          type="range"
                          min={0.75}
                          max={1.35}
                          step={0.01}
                          value={Math.min(1.35, Math.max(0.75, settings.splitLyricsFontScale ?? 1))}
                          onChange={(e) =>
                            previewSettings({ splitLyricsFontScale: Number(e.target.value) })
                          }
                          onPointerUp={(e) =>
                            void updateSettings({
                              splitLyricsFontScale: Number((e.target as HTMLInputElement).value)
                            })
                          }
                          onKeyUp={(e) =>
                            void updateSettings({
                              splitLyricsFontScale: Number((e.target as HTMLInputElement).value)
                            })
                          }
                          className="output-vol-slider"
                          aria-label="分栏歌词字号大小"
                        />
                        <button
                          type="button"
                          className="player-pop-chip"
                          onClick={() => void updateSettings({ splitLyricsFontScale: 1 })}
                          disabled={Math.abs((settings.splitLyricsFontScale ?? 1) - 1) < 0.01}
                          style={{
                            padding: '4px 10px',
                            flexShrink: 0,
                            opacity: Math.abs((settings.splitLyricsFontScale ?? 1) - 1) < 0.01 ? 0.45 : 1
                          }}
                          title="恢复默认歌词大小"
                        >
                          默认
                        </button>
                      </div>
                    </div>
                  )}

                  {hardwareMode === 'vinyl' && (
                    <div className="player-pop-section">
                      <div className="player-pop-label">
                        <Sparkles size={13} />
                        <span>唱机底座皮肤</span>
                      </div>
                      <div className="player-pop-chips cols-2">
                        {DECK_STYLE_OPTIONS.map((d) => (
                          <button
                            key={d.id}
                            type="button"
                            className={`player-pop-chip ${deckStyle === d.id ? 'active' : ''}`}
                            onClick={() => void setDeckStyle(d.id)}
                          >
                            {d.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {hardwareMode === 'cinema' &&
                    (() => {
                      const cinemaAutoHide = Boolean(settings.cinemaBarsAutoHide)
                      const hideSec = Math.max(
                        1,
                        Math.min(5, Math.round(settings.cinemaBarsHideSec ?? 3))
                      )
                      return (
                        <div className="player-pop-section">
                          <div className="player-pop-label">
                            <Clock size={13} />
                            <span>上下组件自动隐藏</span>
                            <span className="player-pop-badge">
                              {cinemaAutoHide ? `${hideSec} 秒` : '已关闭'}
                            </span>
                          </div>
                          <div className="player-pop-sfx-box">
                            <label className="player-pop-sfx-row">
                              <span>自动隐藏顶部胶囊与底部播放条</span>
                              <input
                                type="checkbox"
                                checked={cinemaAutoHide}
                                onChange={(e) =>
                                  void updateSettings({ cinemaBarsAutoHide: e.target.checked })
                                }
                              />
                            </label>
                            <div
                              className="player-pop-cinema-delay"
                              style={{
                                opacity: cinemaAutoHide ? 1 : 0.42,
                                transition: 'opacity 0.18s ease'
                              }}
                            >
                              <input
                                type="range"
                                min={1}
                                max={5}
                                step={1}
                                disabled={!cinemaAutoHide}
                                value={hideSec}
                                onChange={(e) =>
                                  previewSettings({ cinemaBarsHideSec: Number(e.target.value) })
                                }
                                onPointerUp={(e) =>
                                  void updateSettings({
                                    cinemaBarsHideSec: Number((e.target as HTMLInputElement).value)
                                  })
                                }
                                onKeyUp={(e) =>
                                  void updateSettings({
                                    cinemaBarsHideSec: Number((e.target as HTMLInputElement).value)
                                  })
                                }
                                className="btn-mat-range is-aligned-5"
                                aria-label="宽银幕影院上下组件自动隐藏时间（秒）"
                              />
                              <div className="player-pop-chips cols-5">
                                {[1, 2, 3, 4, 5].map((sec) => (
                                  <button
                                    key={sec}
                                    type="button"
                                    disabled={!cinemaAutoHide}
                                    className={`player-pop-chip is-compact ${
                                      cinemaAutoHide && hideSec === sec ? 'active' : ''
                                    }`}
                                    onClick={() =>
                                      void updateSettings({ cinemaBarsHideSec: sec })
                                    }
                                  >
                                    {sec}s
                                  </button>
                                ))}
                              </div>
                            </div>
                          </div>
                        </div>
                      )
                    })()}
                </>
              )}

              {appearanceTab === 'craft' && (
                <>
                  <div className="player-pop-section">
                    <div className="player-pop-label">
                      <Disc3 size={13} />
                      <span>黑胶高定盘面</span>
                    </div>
                    <div className="player-pop-chips cols-2">
                      {MATERIAL_OPTIONS.map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          className={`player-pop-chip ${settings.vinylMaterial === opt.id ? 'active' : ''}`}
                          onClick={() => void setVinylMaterial(opt.id)}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="player-pop-section">
                    <div className="player-pop-label">
                      <Sparkles size={13} />
                      <span>封套 3D 视差</span>
                    </div>
                    <div className="player-pop-sfx-box">
                      <label className="player-pop-sfx-row">
                        <span>封套鼠标微倾 3D 视差</span>
                        <input
                          type="checkbox"
                          checked={sleeveParallaxEnabled}
                          onChange={(e) =>
                            void updateSettings({ sleeveParallaxEnabled: e.target.checked })
                          }
                        />
                      </label>
                    </div>
                  </div>
                </>
              )}

              {appearanceTab === 'atmosphere' && (
                <>
                  <div className="player-pop-section">
                    <div className="player-pop-label">
                      <Sparkles size={13} />
                      <span>动态光学背景</span>
                    </div>
                    <div className="player-pop-chips cols-2">
                      {BACKDROP_STYLE_OPTIONS.map((bg) => (
                        <button
                          key={bg.id}
                          type="button"
                          className={`player-pop-chip ${backdropStyle === bg.id ? 'active' : ''}`}
                          onClick={() => void updateSettings({ backdropStyle: bg.id })}
                        >
                          {bg.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="player-pop-section">
                    <div className="player-pop-label">
                      <Clock size={13} />
                      <span>景深大时钟待机屏保</span>
                    </div>
                    <div className="player-pop-sfx-box">
                      <button
                        type="button"
                        className="player-pop-chip flip-action-btn"
                        onClick={() => {
                          setRightPopover(null)
                          setClockScreensaverOpen(true)
                        }}
                      >
                        <Clock size={13} />
                        <span>立即进入景深大时钟屏保</span>
                      </button>
                      <div className="player-pop-subnote">
                        可在「设置 → 景深大时钟」配置无操作自动进入时间
                      </div>
                    </div>
                  </div>
                </>
              )}
                </div>
              </SmoothHeightBox>
            </div>
          </div>
        )}

        {/* 2. Audio Console Popover (Track Card + Tabbed Sound / 10-Band EQ & Crossfade / Sleep Timer) */}
        {audioPresence.mounted && (
          <div
            className={`player-unified-popover audio-console-popover ${audioPresence.closing ? 'is-closing' : ''}`}
          >
            <div className="player-unified-popover-scroll">
              {currentTrack && (
                <div className="player-pop-track-card">
                  <button
                    type="button"
                    className="player-pop-track-cover"
                    onClick={openCurrentAlbumDetail}
                    title={`查看专辑《${currentTrack.albumTitle}》`}
                  >
                    <CoverArt
                      src={currentTrack.coverUrl}
                      alt={currentTrack.albumTitle}
                      motionUrl={currentMotionCoverUrl}
                    />
                  </button>

                  <div className="player-pop-track-meta">
                    <div className="player-pop-track-title" title={currentTrack.title}>
                      {currentTrack.title}
                    </div>
                    <div className="player-pop-track-artists">
                      {currentTrack.artist
                        .split(/\s*(?:\/|、)\s*/)
                        .map((s) => s.trim())
                        .filter(Boolean)
                        .map((artistName, idx, arr) => {
                          const singerMap = new Map<string, string>()
                          for (const pair of (currentTrack.extra?.singerMids ?? '').split('|')) {
                            const sep = pair.lastIndexOf(':')
                            if (sep > 0) {
                              singerMap.set(
                                pair.slice(0, sep).trim().toLowerCase(),
                                pair.slice(sep + 1).trim()
                              )
                            }
                          }
                          const hintMid = singerMap.get(artistName.toLowerCase())
                          return (
                            <React.Fragment key={`${artistName}-${idx}`}>
                              <button
                                type="button"
                                className="player-pop-link is-artist"
                                onClick={() => {
                                  setRightPopover(null)
                                  void openArtist(currentTrack.source, artistName, hintMid)
                                }}
                                title={`查看歌手「${artistName}」主页`}
                              >
                                {artistName}
                              </button>
                              {idx < arr.length - 1 && (
                                <span className="player-pop-sep" aria-hidden="true">
                                  /
                                </span>
                              )}
                            </React.Fragment>
                          )
                        })}
                    </div>
                    {currentTrack.albumTitle &&
                      !/^(未知专辑|unknown album)$/i.test(currentTrack.albumTitle) && (
                        <button
                          type="button"
                          className="player-pop-link is-album"
                          onClick={openCurrentAlbumDetail}
                          title={`查看专辑《${currentTrack.albumTitle}》`}
                        >
                          {currentTrack.albumTitle}
                        </button>
                      )}
                  </div>
                </div>
              )}

              {/* Compact 3-Tab Console Switcher with Elastic Sliding Indicator */}
              <div className="console-tab-bar" role="tablist">
                <div
                  className="console-tab-indicator"
                  style={{
                    transform: `translate3d(${AUDIO_TAB_ORDER.indexOf(audioTab) * 100}%, 0, 0)`
                  }}
                  aria-hidden="true"
                />
                <button
                  type="button"
                  role="tab"
                  aria-selected={audioTab === 'sound'}
                  className={`console-tab-btn ${audioTab === 'sound' ? 'active' : ''}`}
                  onClick={() => switchAudioTab('sound')}
                >
                  音质与底噪
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={audioTab === 'eq'}
                  className={`console-tab-btn ${audioTab === 'eq' ? 'active' : ''}`}
                  onClick={() => switchAudioTab('eq')}
                >
                  EQ 与淡变
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={audioTab === 'sleep'}
                  className={`console-tab-btn ${audioTab === 'sleep' ? 'active' : ''}`}
                  onClick={() => switchAudioTab('sleep')}
                >
                  睡眠定时
                </button>
              </div>

              <SmoothHeightBox>
              <div
                key={audioTab}
                className={`console-tab-panel ${audioTabDir > 0 ? 'from-right' : 'from-left'}`}
              >
              {audioTab === 'sound' && (
                <>
                  <div className="player-pop-section">
                    <div className="player-pop-label">
                      <SlidersHorizontal size={13} />
                      <span>在线音质</span>
                      <span className="player-pop-badge">
                        {(actualQuality ?? settings.audioQuality).toUpperCase()}
                      </span>
                    </div>
                    <div className="player-pop-chips cols-2">
                      {QUALITY_OPTIONS.map((q) => (
                        <button
                          key={q.id}
                          className={`player-pop-chip ${settings.audioQuality === q.id ? 'active' : ''}`}
                          onClick={() => void setAudioQuality(q.id)}
                        >
                          {q.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="player-pop-section">
                    <div className="player-pop-label">
                      <Sparkles size={13} />
                      <span>黑胶模拟音效</span>
                    </div>
                    <div className="player-pop-sfx-box">
                      <label className="player-pop-sfx-row">
                        <span>温暖炒豆底噪</span>
                        <input
                          type="checkbox"
                          checked={settings.sfx.crackleEnabled}
                          onChange={(e) =>
                            void updateSettings({
                              sfx: { ...settings.sfx, crackleEnabled: e.target.checked }
                            })
                          }
                        />
                      </label>
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.05}
                        value={settings.sfx.crackleVolume}
                        disabled={!settings.sfx.crackleEnabled}
                        onChange={(e) =>
                          void updateSettings({
                            sfx: { ...settings.sfx, crackleVolume: Number(e.target.value) }
                          })
                        }
                      />
                      <label className="player-pop-sfx-row">
                        <span>落针咔嗒触感</span>
                        <input
                          type="checkbox"
                          checked={settings.sfx.needleDropEnabled}
                          onChange={(e) =>
                            void updateSettings({
                              sfx: { ...settings.sfx, needleDropEnabled: e.target.checked }
                            })
                          }
                        />
                      </label>
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.05}
                        value={settings.sfx.needleDropVolume}
                        disabled={!settings.sfx.needleDropEnabled}
                        onChange={(e) =>
                          void updateSettings({
                            sfx: { ...settings.sfx, needleDropVolume: Number(e.target.value) }
                          })
                        }
                      />
                    </div>
                  </div>
                </>
              )}

              {audioTab === 'eq' && (
                <>
                  {/* 10-Band Graphic Equalizer */}
                  <div className="player-pop-section">
                    <div className="player-pop-label">
                      <AudioWaveform size={13} />
                      <span>10 段发烧均衡器</span>
                      <label className="eq-master-switch">
                        <input
                          type="checkbox"
                          checked={dsp.eqEnabled}
                          onChange={(e) => void updateAudioDsp({ eqEnabled: e.target.checked })}
                        />
                      </label>
                    </div>

                    <div className="player-pop-chips cols-3">
                      {BUILTIN_EQ_PRESETS.map((preset) => (
                        <button
                          key={preset.id}
                          type="button"
                          className={`player-pop-chip ${dsp.eqPresetId === preset.id ? 'active' : ''}`}
                          onClick={() => void selectEqPreset(preset.id)}
                          title={preset.description}
                        >
                          {preset.name}
                        </button>
                      ))}
                    </div>

                    {(dsp.customEqPresets?.length ?? 0) > 0 && (
                      <div className="custom-eq-row">
                        {dsp.customEqPresets.map((cp) => (
                          <div key={cp.id} className="custom-eq-chip-wrap">
                            <button
                              type="button"
                              className={`player-pop-chip ${dsp.eqPresetId === cp.id ? 'active' : ''}`}
                              onClick={() => void selectEqPreset(cp.id)}
                            >
                              {cp.name}
                            </button>
                            <button
                              type="button"
                              className="custom-eq-del"
                              onClick={() => void deleteCustomEqPreset(cp.id)}
                              title="删除自定义预设"
                            >
                              <Trash2 size={10} />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}

                    <div className={`eq-sliders-grid ${!dsp.eqEnabled ? 'is-bypassed' : ''}`}>
                      {EQ_BAND_LABELS.map((freqLabel, idx) => (
                        <div key={freqLabel} className="eq-band-col">
                          <span className="eq-db-val">
                            {eqBands[idx] > 0 ? `+${eqBands[idx]}` : eqBands[idx]}
                          </span>
                          <div className="eq-slider-slot">
                            <input
                              type="range"
                              min={-12}
                              max={12}
                              step={0.5}
                              value={eqBands[idx]}
                              onChange={(e) => void setEqBandGain(idx, Number(e.target.value))}
                              className="eq-range-vertical"
                              aria-label={`${freqLabel}Hz`}
                            />
                          </div>
                          <span className="eq-freq-label">{freqLabel}</span>
                        </div>
                      ))}
                    </div>

                    {savingPreset ? (
                      <form
                        className="eq-save-form"
                        onSubmit={async (e) => {
                          e.preventDefault()
                          if (!customPresetName.trim()) return
                          await saveCustomEqPreset(customPresetName)
                          setCustomPresetName('')
                          setSavingPreset(false)
                        }}
                      >
                        <input
                          autoFocus
                          value={customPresetName}
                          onChange={(e) => setCustomPresetName(e.target.value)}
                          placeholder="输入预设名称..."
                          className="eq-save-input"
                        />
                        <button type="submit" className="player-pop-chip active">
                          保存
                        </button>
                      </form>
                    ) : (
                      <button
                        type="button"
                        className="player-pop-chip eq-add-preset-btn"
                        onClick={() => setSavingPreset(true)}
                      >
                        <Plus size={12} />
                        <span>保存当前曲线为自定义预设</span>
                      </button>
                    )}
                  </div>

                  {/* Loudness Normalization & Smart Crossfade */}
                  <div className="player-pop-section">
                    <div className="player-pop-sfx-box">
                      <label className="player-pop-sfx-row">
                        <span>跨平台智能响度均衡</span>
                        <input
                          type="checkbox"
                          checked={dsp.loudnessNormalization}
                          onChange={(e) =>
                            void updateAudioDsp({ loudnessNormalization: e.target.checked })
                          }
                        />
                      </label>

                      <label className="player-pop-sfx-row">
                        <span>音乐智能过渡 ({dsp.crossfadeDurationSec.toFixed(1)}s)</span>
                        <input
                          type="checkbox"
                          checked={dsp.crossfadeEnabled}
                          onChange={(e) =>
                            void updateAudioDsp({ crossfadeEnabled: e.target.checked })
                          }
                        />
                      </label>

                      <input
                        type="range"
                        min={0.5}
                        max={8}
                        step={0.5}
                        value={dsp.crossfadeDurationSec}
                        disabled={!dsp.crossfadeEnabled}
                        onChange={(e) =>
                          void updateAudioDsp({ crossfadeDurationSec: Number(e.target.value) })
                        }
                      />

                      <label className="player-pop-sfx-row" style={{ opacity: dsp.crossfadeEnabled ? 0.88 : 0.45 }}>
                        <span>顺序播专辑时也启用淡变</span>
                        <input
                          type="checkbox"
                          disabled={!dsp.crossfadeEnabled}
                          checked={dsp.crossfadeAlbums}
                          onChange={(e) =>
                            void updateAudioDsp({ crossfadeAlbums: e.target.checked })
                          }
                        />
                      </label>
                    </div>
                  </div>
                </>
              )}

              {audioTab === 'sleep' && (
                <div className="player-pop-section">
                  <div className="player-pop-label">
                    <Moon size={13} />
                    <span>睡眠定时（最后 15 秒平滑淡出并抬针）</span>
                  </div>

                  <div className="player-pop-chips cols-2">
                    {SLEEP_MINUTE_PRESETS.map((mins) => (
                      <button
                        key={mins}
                        type="button"
                        className={`player-pop-chip ${
                          sleepTimer.mode === 'minutes' && sleepTimer.label === `${mins} 分钟`
                            ? 'active'
                            : ''
                        }`}
                        onClick={() => setSleepTimer('minutes', mins)}
                      >
                        {mins} 分钟后
                      </button>
                    ))}
                    {(
                      [
                        { mode: 'end_of_track', label: '播完本曲后' },
                        { mode: 'end_of_album', label: '播完本张专辑' }
                      ] as Array<{ mode: SleepTimerMode; label: string }>
                    ).map((item) => (
                      <button
                        key={item.mode}
                        type="button"
                        className={`player-pop-chip ${sleepTimer.mode === item.mode ? 'active' : ''}`}
                        onClick={() => setSleepTimer(item.mode)}
                      >
                        {item.label}
                      </button>
                    ))}
                  </div>

                  {sleepTimer.mode !== 'off' && (
                    <div className="sleep-active-box">
                      <span>
                        <Moon size={12} /> {sleepBadgeText}
                      </span>
                      <button
                        type="button"
                        className="player-pop-chip"
                        onClick={cancelSleepTimer}
                        style={{ padding: '4px 10px' }}
                      >
                        取消定时
                      </button>
                    </div>
                  )}
                </div>
              )}
              </div>
              </SmoothHeightBox>
            </div>
          </div>
        )}

        {/* Bottom-Right Trigger Row: Optional Sleep Countdown Pill + Smart Transition + Appearance + Audio Console */}
        <div className="player-br-btn-row">
          {sleepTimer.mode !== 'off' && (
            <button
              type="button"
              className="sleep-timer-pill"
              onClick={() => {
                setOutputOpen(false)
                setRightPopover('audio')
                setAudioTab('sleep')
              }}
              title="点击调整或取消睡眠定时"
            >
              <Moon size={12} />
              <span>{sleepBadgeText}</span>
            </button>
          )}

          <button
            type="button"
            className={`glass-circle-btn ${dsp.crossfadeEnabled ? 'active' : ''}`}
            onClick={() => {
              const next = !dsp.crossfadeEnabled
              void updateAudioDsp({ crossfadeEnabled: next })
              showToast(
                next
                  ? `音乐智能过渡已开启（${dsp.crossfadeDurationSec.toFixed(1)}s 无缝衔接）`
                  : '音乐智能过渡已关闭'
              )
            }}
            title={
              dsp.crossfadeEnabled
                ? `音乐智能过渡已开启（${dsp.crossfadeDurationSec.toFixed(1)}s，点击关闭）`
                : '开启音乐智能过渡（切歌无缝平滑衔接）'
            }
            aria-label="音乐智能过渡"
            aria-pressed={dsp.crossfadeEnabled}
            style={{
              background: dsp.crossfadeEnabled ? 'rgba(255,255,255,0.26)' : undefined
            }}
          >
            <AudioWaveform size={17} />
          </button>

          <button
            className={`glass-circle-btn ${rightPopover === 'appearance' ? 'active' : ''}`}
            onClick={() => {
              setOutputOpen(false)
              setRightPopover((cur) => (cur === 'appearance' ? null : 'appearance'))
            }}
            title="外观工坊（播放机形态 · 高定盘面与封套 · 光学背景 · 景深时钟）"
            style={{
              background: rightPopover === 'appearance' ? 'rgba(255,255,255,0.26)' : undefined
            }}
          >
            <Disc3 size={17} />
          </button>

          <button
            className={`glass-circle-btn ${rightPopover === 'audio' ? 'active' : ''}`}
            onClick={() => {
              setOutputOpen(false)
              setRightPopover((cur) => (cur === 'audio' ? null : 'audio'))
            }}
            title="音频工作台（音质 · 10段EQ · 响度 · 淡变 · 睡眠定时）"
            style={{
              background: rightPopover === 'audio' ? 'rgba(255,255,255,0.26)' : undefined
            }}
          >
            <SlidersHorizontal size={17} />
          </button>
        </div>
      </div>
      {/* iOS Lock-Screen / StandBy Depth-Layered Gallery Clock Screensaver */}
      <ClockScreensaver
        open={clockScreensaverOpen}
        track={currentTrack}
        motionCoverUrl={currentMotionCoverUrl}
        isPlaying={isPlaying}
        currentTime={currentTime}
        duration={duration}
        lines={lyrics}
        showTranslation={settings.showLyricTranslation}
        palette={palette}
        vinylMaterial={settings.vinylMaterial}
        backdropStyle={backdropStyle}
        clockStyle={clockStyle}
        clockScale={clockScale}
        fontScale={clockFontScale}
        vinylMode={clockVinylMode}
        showLyrics={clockShowLyrics}
        onChangeClockStyle={(nextStyle) => void updateSettings({ clockScreensaverStyle: nextStyle })}
        onChangeClockScale={(nextScale, commit) => {
          previewSettings({ clockScreensaverScale: nextScale })
          if (commit) void updateSettings({ clockScreensaverScale: nextScale })
        }}
        onChangeFontScale={(nextScale, commit) => {
          previewSettings({ clockScreensaverFontScale: nextScale })
          if (commit) void updateSettings({ clockScreensaverFontScale: nextScale })
        }}
        onChangeVinylMode={(nextMode) =>
          void updateSettings({ clockScreensaverVinylMode: nextMode })
        }
        onChangeShowLyrics={(nextShow) =>
          void updateSettings({ clockScreensaverShowLyrics: nextShow })
        }
        onChangeBackdropStyle={(nextBg) => void updateSettings({ backdropStyle: nextBg })}
        onClose={() => setClockScreensaverOpen(false)}
      />
    </section>
  )
}
