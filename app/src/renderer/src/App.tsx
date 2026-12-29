import React, { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react'
import { ChevronLeft, LayoutGrid, Library } from 'lucide-react'
import { AddToPlaylistModal } from './components/AddToPlaylistModal'
import { AlbumDetail } from './components/AlbumDetail'
import { ArtistDetail } from './components/ArtistDetail'
import { AuthModal } from './components/AuthModal'
import { FloatingDock } from './components/FloatingDock'
import { LaunchSplash } from './components/LaunchSplash'
import { LiquidGlassEngine } from './components/LiquidGlassEngine'
import { QueueDrawer } from './components/QueueDrawer'
import { RecordShelf } from './components/RecordShelf'
import { SourceSwitcherBar } from './components/SourceSwitcherBar'
import { TitleBar } from './components/TitleBar'
import { VinylPlayer } from './components/VinylPlayer'

import { AlbumCollageView } from './components/AlbumCollageView'
import { ListeningCalendarView } from './components/ListeningCalendarView'
import { SearchOverlay } from './components/SearchOverlay'
const SettingsDrawer = lazy(() =>
  import('./components/SettingsDrawer').then((m) => ({ default: m.SettingsDrawer }))
)
import { useAppStore, type ActiveView } from './store/useAppStore'
import {
  computeButtonMaterialVars,
  parseHexToRgbTuple,
  resolveButtonMaterialLevel,
  resolveButtonMaterialTier
} from './utils/buttonMaterial'
import {
  isWindowBackgrounded,
  isWindowExplicitlyHidden,
  subscribeExplicitWindowHidden,
  subscribeWindowVisibility
} from './utils/windowVisibility'

type OverlayView = Exclude<ActiveView, 'shelf'>

export const App: React.FC = () => {
  const activeView = useAppStore((s) => s.activeView)
  const previousView = useAppStore((s) => s.previousView)
  const viewStack = useAppStore((s) => s.viewStack)
  const instantUpperReveal = useAppStore((s) => s.instantUpperReveal)
  const isFullscreen = useAppStore((s) => s.isFullscreen)
  const isFullscreenTransitioning = useAppStore((s) => s.isFullscreenTransitioning)
  const showSourceHub = useAppStore((s) => s.showSourceHub)
  const showSettings = useAppStore((s) => s.showSettings)
  const showQueueDrawer = useAppStore((s) => s.showQueueDrawer)
  const playlistPickerTrack = useAppStore((s) => s.playlistPickerTrack)
  const isDynamicIslandOpen = useAppStore((s) => s.isDynamicIslandOpen)
  const lyrics = useAppStore((s) => s.lyrics)
  const showLyricTranslation = useAppStore((s) => s.settings.showLyricTranslation)
  const lyricOffsetSec = useAppStore((s) => s.lyricOffsetSec)
  const buttonMaterial = useAppStore((s) => s.settings.buttonMaterial ?? 'matte')
  const buttonMaterialLevel = useAppStore((s) => s.settings.buttonMaterialLevel)
  const themeMode = useAppStore((s) => s.settings.themeMode ?? 'dark')
  const glassColorMode = useAppStore((s) => s.settings.glassColorMode ?? 'ambient')
  const glassTintColor = useAppStore((s) => s.settings.glassTintColor ?? '#4f9cf9')
  const lyricFontWeight = useAppStore((s) => s.settings.lyricFontWeight ?? 600)
  const currentTrack = useAppStore((s) => s.currentTrack)
  const playerPaletteAccent = useAppStore((s) => s.playerPalette?.accent)

  const [systemPrefersLight, setSystemPrefersLight] = useState<boolean>(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-color-scheme: light)').matches
      : false
  )

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    const mq = window.matchMedia('(prefers-color-scheme: light)')
    const onChange = (e: MediaQueryListEvent) => setSystemPrefersLight(e.matches)
    setSystemPrefersLight(mq.matches)
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])

  const resolvedTheme: 'dark' | 'light' =
    themeMode === 'system' ? (systemPrefersLight ? 'light' : 'dark') : themeMode

  useEffect(() => {
    document.documentElement.dataset.theme = resolvedTheme
    document.documentElement.style.colorScheme = resolvedTheme
  }, [resolvedTheme])

  const effectiveMaterialLevel = resolveButtonMaterialLevel({
    buttonMaterial,
    buttonMaterialLevel
  })
  const effectiveMaterialTier = resolveButtonMaterialTier(effectiveMaterialLevel).id
  const buttonMaterialVars = useMemo(
    () =>
      computeButtonMaterialVars(effectiveMaterialLevel, {
        colorMode: glassColorMode,
        tintColor: glassTintColor,
        resolvedTheme
      }),
    [effectiveMaterialLevel, glassColorMode, glassTintColor, resolvedTheme]
  )
  const crystalAccentVars = useMemo(() => {
    if (!currentTrack || !playerPaletteAccent) {
      return resolvedTheme === 'light'
        ? { '--crystal-accent': '#1e293b', '--crystal-accent-rgb': '30, 41, 59' }
        : { '--crystal-accent': '#e2e8f0', '--crystal-accent-rgb': '226, 232, 240' }
    }
    const [r, g, b] = parseHexToRgbTuple(playerPaletteAccent)
    if (resolvedTheme === 'light') {
      // Deepen gently toward cool slate so light-mode accents stay crisp and refined
      const lr = Math.round(r * 0.54 + 24 * 0.46)
      const lg = Math.round(g * 0.54 + 34 * 0.46)
      const lb = Math.round(b * 0.54 + 52 * 0.46)
      const hex = `#${[lr, lg, lb].map((v) => v.toString(16).padStart(2, '0')).join('')}`
      return { '--crystal-accent': hex, '--crystal-accent-rgb': `${lr}, ${lg}, ${lb}` }
    }
    // Lift & soften toward silver-white crystal luminance for effortless dark-mode legibility
    const dr = Math.round(r * 0.52 + 236 * 0.48)
    const dg = Math.round(g * 0.52 + 241 * 0.48)
    const db = Math.round(b * 0.52 + 248 * 0.48)
    const hex = `#${[dr, dg, db].map((v) => v.toString(16).padStart(2, '0')).join('')}`
    return { '--crystal-accent': hex, '--crystal-accent-rgb': `${dr}, ${dg}, ${db}` }
  }, [currentTrack, playerPaletteAccent, resolvedTheme])
  const toastMessage = useAppStore((s) => s.toastMessage)
  const bootstrap = useAppStore((s) => s.bootstrap)
  const togglePlayPause = useAppStore((s) => s.togglePlayPause)
  const openSearchView = useAppStore((s) => s.openSearchView)
  const openCollageView = useAppStore((s) => s.openCollageView)
  const goBack = useAppStore((s) => s.goBack)
  const goToShelf = useAppStore((s) => s.goToShelf)
  const closeSourceHub = useAppStore((s) => s.closeSourceHub)
  const closePlaylistPicker = useAppStore((s) => s.closePlaylistPicker)
  const setShowSettings = useAppStore((s) => s.setShowSettings)
  const setShowQueueDrawer = useAppStore((s) => s.setShowQueueDrawer)
  const toggleFullscreen = useAppStore((s) => s.toggleFullscreen)

  const [zenHidden, setZenHidden] = useState(false)
  const [cinemaBarsHidden, setCinemaBarsHidden] = useState(false)
  const [dockHovering, setDockHovering] = useState(false)
  const [showLaunchSplash, setShowLaunchSplash] = useState(true)
  const [windowBackgrounded, setWindowBackgrounded] = useState<boolean>(() => isWindowBackgrounded())
  const [explicitlyHidden, setExplicitlyHidden] = useState<boolean>(() => isWindowExplicitlyHidden())
  const [deepBackground, setDeepBackground] = useState(false)

  useEffect(() => {
    setWindowBackgrounded(isWindowBackgrounded())
    return subscribeWindowVisibility(setWindowBackgrounded)
  }, [])

  useEffect(() => {
    setExplicitlyHidden(isWindowExplicitlyHidden())
    const unsub = subscribeExplicitWindowHidden(setExplicitlyHidden)
    const onForceWake = () => {
      setExplicitlyHidden(false)
      setDeepBackground(false)
    }
    window.addEventListener('vinyl:force-wake', onForceWake)
    return () => {
      unsub()
      window.removeEventListener('vinyl:force-wake', onForceWake)
    }
  }, [])

  // Deep Background Hibernation: ONLY when explicitly minimized or hidden to tray for >=2.2s (never on Alt-Tab!)
  useEffect(() => {
    if (!explicitlyHidden) {
      setDeepBackground(false)
      return
    }
    const timer = window.setTimeout(() => {
      setDeepBackground(true)
      window.setTimeout(() => {
        window.vinylAPI?.trimMemory?.()
      }, 80)
    }, 2200)
    return () => window.clearTimeout(timer)
  }, [explicitlyHidden])

  const hibernated = explicitlyHidden && deepBackground

  const upperSlotOf = (v: ActiveView | null): 'detail' | 'player' | 'artist' | null => {
    if (v === 'albumDetail' || v === 'playlistDetail') return 'detail'
    if (v === 'player') return 'player'
    if (v === 'artistDetail') return 'artist'
    return null
  }

  // Synchronously track outgoing overlay during render so it NEVER unmounts for 1 frame (zero flash!)
  const [transitionState, setTransitionState] = useState<{
    lastView: ActiveView
    exitingToShelf: OverlayView | null
    exitingToCollage: OverlayView | null
    exitingToSearch: OverlayView | null
    exitingToCalendar: OverlayView | null
    enteringFromShelf: boolean
    collageSuppressEnter: boolean
    searchSuppressEnter: boolean
    calendarSuppressEnter: boolean
    outgoingUpperSlot: 'detail' | 'player' | 'artist' | null
    outgoingUpperRole: 'under' | 'exiting' | null
    noEnterSlot: 'detail' | 'player' | 'artist' | null
    artistEnterGen: number
  }>({
    lastView: activeView,
    exitingToShelf: null,
    exitingToCollage: null,
    exitingToSearch: null,
    exitingToCalendar: null,
    enteringFromShelf: false,
    collageSuppressEnter: false,
    searchSuppressEnter: false,
    calendarSuppressEnter: false,
    outgoingUpperSlot: null,
    outgoingUpperRole: null,
    noEnterSlot: null,
    artistEnterGen: 0
  })

  if (transitionState.lastView !== activeView) {
    const prev = transitionState.lastView
    const prevSlot = upperSlotOf(prev)
    const nextSlot = upperSlotOf(activeView)
    if (instantUpperReveal) {
      // Dynamic Island direct jump: instantly replace any previous overlay without ghosting or exit animations
      setTransitionState({
        lastView: activeView,
        exitingToShelf: null,
        exitingToCollage: null,
        exitingToSearch: null,
        exitingToCalendar: null,
        enteringFromShelf: false,
        collageSuppressEnter: activeView === 'collage',
        searchSuppressEnter: activeView === 'search',
        calendarSuppressEnter: activeView === 'calendar',
        outgoingUpperSlot: null,
        outgoingUpperRole: null,
        noEnterSlot: nextSlot,
        artistEnterGen: transitionState.artistEnterGen
      })
    } else {
      const nextExitShelf = prev !== 'shelf' && activeView === 'shelf' ? prev : null
      const nextEnteringFromShelf = prev === 'shelf' && activeView !== 'shelf'
      const nextExitCollage =
        (prev === 'albumDetail' ||
          prev === 'playlistDetail' ||
          prev === 'artistDetail' ||
          prev === 'player') &&
        activeView === 'collage'
          ? prev
          : null
      const nextExitSearch =
        (prev === 'albumDetail' ||
          prev === 'playlistDetail' ||
          prev === 'artistDetail' ||
          prev === 'player') &&
        activeView === 'search'
          ? prev
          : null
      const nextExitCalendar =
        (prev === 'albumDetail' ||
          prev === 'playlistDetail' ||
          prev === 'artistDetail' ||
          prev === 'player') &&
        activeView === 'calendar'
          ? prev
          : null
      // Keep enter animation permanently suppressed for Collage / Search / Calendar when returning from an upper overlay
      // so clearing `exitingTo*` at timer end NEVER re-triggers fadeIn from opacity 0!
      const nextCollageSuppressEnter =
        activeView === 'shelf'
          ? false
          : nextExitCollage !== null
            ? true
            : prev === 'shelf' && activeView === 'collage'
              ? false
              : transitionState.collageSuppressEnter
      const nextSearchSuppressEnter =
        activeView === 'shelf'
          ? false
          : nextExitSearch !== null
            ? true
            : prev === 'shelf' && activeView === 'search'
              ? false
              : transitionState.searchSuppressEnter
      const nextCalendarSuppressEnter =
        activeView === 'shelf'
          ? false
          : nextExitCalendar !== null
            ? true
            : prev === 'shelf' && activeView === 'calendar'
              ? false
              : transitionState.calendarSuppressEnter
      const crossUpper = prevSlot !== null && nextSlot !== null && prevSlot !== nextSlot
      const nextOutgoingUpperSlot = crossUpper ? prevSlot : null
      const nextOutgoingUpperRole = crossUpper
        ? viewStack.includes(prev)
          ? 'under'
          : 'exiting'
        : null
      const nextNoEnterSlot =
        crossUpper && nextOutgoingUpperRole === 'exiting'
          ? nextSlot
          : nextSlot !== null && nextSlot === transitionState.noEnterSlot
            ? transitionState.noEnterSlot
            : null
      const nextArtistEnterGen =
        activeView === 'artistDetail' && prev !== 'artistDetail' && nextNoEnterSlot !== 'artist'
          ? transitionState.artistEnterGen + 1
          : transitionState.artistEnterGen
      setTransitionState({
        lastView: activeView,
        exitingToShelf: nextExitShelf,
        exitingToCollage: nextExitCollage,
        exitingToSearch: nextExitSearch,
        exitingToCalendar: nextExitCalendar,
        enteringFromShelf: nextEnteringFromShelf,
        collageSuppressEnter: nextCollageSuppressEnter,
        searchSuppressEnter: nextSearchSuppressEnter,
        calendarSuppressEnter: nextCalendarSuppressEnter,
        outgoingUpperSlot: nextOutgoingUpperSlot,
        outgoingUpperRole: nextOutgoingUpperRole,
        noEnterSlot: nextNoEnterSlot,
        artistEnterGen: nextArtistEnterGen
      })
    }
  }

  const {
    exitingToShelf,
    exitingToCollage,
    exitingToSearch,
    exitingToCalendar,
    enteringFromShelf,
    collageSuppressEnter,
    searchSuppressEnter,
    calendarSuppressEnter,
    outgoingUpperSlot,
    outgoingUpperRole,
    noEnterSlot,
    artistEnterGen
  } = transitionState
  const exitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    if (exitTimerRef.current) {
      clearTimeout(exitTimerRef.current)
      exitTimerRef.current = null
    }
    if (
      !exitingToShelf &&
      !exitingToCollage &&
      !exitingToSearch &&
      !exitingToCalendar &&
      !outgoingUpperSlot &&
      !enteringFromShelf
    ) {
      return
    }
    const durationMs =
      exitingToCollage === 'player'
        ? 460
        : outgoingUpperSlot
          ? 400
          : exitingToSearch === 'player' || exitingToCalendar === 'player'
            ? 360
            : enteringFromShelf
              ? 420
              : 340
    exitTimerRef.current = setTimeout(() => {
      setTransitionState((cur) => ({
        ...cur,
        exitingToShelf: null,
        exitingToCollage: null,
        exitingToSearch: null,
        exitingToCalendar: null,
        enteringFromShelf: false,
        outgoingUpperSlot: null,
        outgoingUpperRole: null
      }))
      exitTimerRef.current = null
    }, durationMs)

    return () => {
      if (exitTimerRef.current) clearTimeout(exitTimerRef.current)
    }
  }, [
    exitingToShelf,
    exitingToCollage,
    exitingToSearch,
    exitingToCalendar,
    outgoingUpperSlot,
    enteringFromShelf
  ])

  useEffect(() => {
    void bootstrap()
  }, [bootstrap])

  useEffect(() => {
    if (!window.vinylAPI?.isMac) return
    return window.vinylAPI.onLibraryMenu(async (action) => {
      const state = useAppStore.getState()
      if (action === 'import' && !(await state.pickAndAddLocalFolder())) return
      setShowLaunchSplash(false)
      if (state.showSourceHub) state.closeSourceHub()
      state.setShowSettings(action === 'settings')
      if (action === 'search') state.openSearchView()
      if (action === 'import') await state.setActiveSource('local')
    })
  }, [])

  // Keep Dynamic Island live lyrics & translation synchronized whenever active
  useEffect(() => {
    if (!isDynamicIslandOpen) return
    window.vinylAPI?.syncIslandLyrics({
      lines: lyrics,
      showTranslation: showLyricTranslation,
      lyricOffsetSec
    })
  }, [isDynamicIslandOpen, lyrics, showLyricTranslation, lyricOffsetSec])

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      const isTyping =
        target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)

      if (e.key === 'F11') {
        e.preventDefault()
        void toggleFullscreen()
        return
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        openSearchView()
        return
      }
      if (e.key === 'Escape') {
        if (playlistPickerTrack) {
          closePlaylistPicker()
          return
        }
        if (showSourceHub) {
          closeSourceHub()
          return
        }
        if (showSettings) {
          setShowSettings(false)
          return
        }
        if (showQueueDrawer) {
          setShowQueueDrawer(false)
          return
        }
        if (activeView !== 'shelf') {
          goBack()
          return
        }
        if (isFullscreen) {
          void toggleFullscreen()
        }
        return
      }
      if (!isTyping && !showLaunchSplash && e.code === 'Space') {
        e.preventDefault()
        void togglePlayPause()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [
    activeView,
    closePlaylistPicker,
    closeSourceHub,
    goBack,
    isFullscreen,
    openSearchView,
    playlistPickerTrack,
    setShowQueueDrawer,
    setShowSettings,
    showLaunchSplash,
    showQueueDrawer,
    showSettings,
    showSourceHub,
    toggleFullscreen,
    togglePlayPause
  ])

  const collageAlive =
    activeView === 'collage' ||
    exitingToShelf === 'collage' ||
    exitingToCollage !== null ||
    ((activeView === 'albumDetail' ||
      activeView === 'playlistDetail' ||
      activeView === 'artistDetail' ||
      activeView === 'player') &&
      (previousView === 'collage' || viewStack.includes('collage')))

  const searchAlive =
    activeView === 'search' ||
    exitingToShelf === 'search' ||
    exitingToSearch !== null ||
    ((activeView === 'albumDetail' ||
      activeView === 'playlistDetail' ||
      activeView === 'artistDetail' ||
      activeView === 'player') &&
      (previousView === 'search' || viewStack.includes('search')))

  const calendarAlive =
    activeView === 'calendar' ||
    exitingToShelf === 'calendar' ||
    exitingToCalendar !== null ||
    ((activeView === 'albumDetail' ||
      activeView === 'playlistDetail' ||
      activeView === 'artistDetail' ||
      activeView === 'player') &&
      (previousView === 'calendar' || viewStack.includes('calendar')))

  const collageUnderDetail =
    collageAlive &&
    (activeView === 'albumDetail' ||
      activeView === 'playlistDetail' ||
      activeView === 'artistDetail') &&
    exitingToShelf !== 'collage'

  const collageUnderPlayer =
    collageAlive && activeView === 'player' && exitingToShelf !== 'collage'

  const searchUnderOverlay =
    searchAlive && activeView !== 'search' && exitingToShelf !== 'search'

  const calendarUnderOverlay =
    calendarAlive && activeView !== 'calendar' && exitingToShelf !== 'calendar'

  const activeUpperSlot = upperSlotOf(activeView)
  const exitingTargetView: OverlayView | null =
    exitingToShelf &&
    exitingToShelf !== 'collage' &&
    exitingToShelf !== 'search' &&
    exitingToShelf !== 'calendar'
      ? exitingToShelf
      : exitingToCollage
        ? exitingToCollage
        : exitingToSearch
          ? exitingToSearch
          : exitingToCalendar
  const exitingTargetSlot = upperSlotOf(exitingTargetView)

  const upperExitingMode =
    activeView === 'shelf' &&
    exitingToShelf &&
    exitingToShelf !== 'collage' &&
    exitingToShelf !== 'search' &&
    exitingToShelf !== 'calendar'
      ? 'is-exiting'
      : activeView === 'collage' && exitingToCollage === 'player'
        ? 'is-player-to-collage'
        : activeView === 'collage' && exitingToCollage
          ? 'is-exiting-to-collage'
          : (activeView === 'search' && exitingToSearch) ||
              (activeView === 'calendar' && exitingToCalendar)
            ? 'is-exiting-to-search'
            : ''

  const resolveUpperSlotState = (slot: 'detail' | 'player' | 'artist') => {
    const isActive = activeUpperSlot === slot
    const isExitingToBase = exitingTargetSlot === slot && Boolean(upperExitingMode)
    const isCrossOutgoing = outgoingUpperSlot === slot && Boolean(outgoingUpperRole)
    if (!isActive && !isExitingToBase && !isCrossOutgoing) return null

    const noEnter = isActive && (noEnterSlot === slot || instantUpperReveal)
    const classes = ['view-layer-overlay', 'is-upper']
    if (noEnter) {
      classes.push('is-no-enter')
    }
    if (isExitingToBase) {
      classes.push(upperExitingMode)
    } else if (isCrossOutgoing && outgoingUpperRole === 'under') {
      classes.push('is-upper-under')
    } else if (isCrossOutgoing && outgoingUpperRole === 'exiting') {
      classes.push('is-exiting-upper')
    } else if (isActive && outgoingUpperRole === 'under') {
      classes.push('is-upper-front')
    } else if (isActive && outgoingUpperRole === 'exiting') {
      classes.push('is-revealed-under')
    }

    return {
      className: classes.join(' '),
      hidden: !isActive,
      noEnter
    }
  }

  const detailSlotState = resolveUpperSlotState('detail')
  const playerSlotState = resolveUpperSlotState('player')
  const artistSlotState = resolveUpperSlotState('artist')

  return (
    <div
      className={`app-shell-root ${isFullscreenTransitioning ? 'is-fs-transitioning' : ''} ${
        activeView === 'collage' ? 'is-collage-active' : ''
      } ${windowBackgrounded ? 'is-window-backgrounded' : ''}`}
      data-theme={resolvedTheme}
      data-btn-material={effectiveMaterialTier}
      data-glass-color={glassColorMode}
      style={
        {
          width: '100%',
          height: '100%',
          position: 'relative',
          '--lyric-font-weight': String(lyricFontWeight),
          ...crystalAccentVars,
          ...buttonMaterialVars
        } as React.CSSProperties
      }
    >
      {/* Apple iOS 26 120fps Liquid Glass Pointer Illumination & Jelly Spring Physics */}
      {!hibernated && <LiquidGlassEngine />}

      {/* Auto-Hiding Seamless Titlebar */}
      {!hibernated && <TitleBar />}

      {/* Main View Stage: Shelf stays mounted in foreground for zero-flash returns; hibernates cleanly when minimized/tray-hidden */}
      {!hibernated && (
        <main className="app-stage">
          <div
            className={`view-layer-shelf ${activeView === 'shelf' ? 'is-front' : 'is-under'} ${
              activeView !== 'shelf' && !exitingToShelf && !enteringFromShelf ? 'is-occluded' : ''
            }`}
            aria-hidden={activeView !== 'shelf'}
          >
            <RecordShelf isVisible={activeView === 'shelf'} />
          </div>

          {collageAlive && (
            <div
              key="persistent-collage"
              className={`view-layer-overlay is-collage ${exitingToShelf === 'collage' ? 'is-exiting' : ''} ${
                collageUnderDetail ? 'is-under-detail' : ''
              } ${collageUnderPlayer ? 'is-under-player' : ''} ${
                collageSuppressEnter ? 'is-returning-from-upper' : ''
              }`}
              aria-hidden={activeView !== 'collage'}
            >
              <AlbumCollageView isVisible={activeView === 'collage'} />
            </div>
          )}

          {searchAlive && (
            <div
              key="persistent-search"
              className={`view-layer-overlay is-search ${exitingToShelf === 'search' ? 'is-exiting' : ''} ${
                searchUnderOverlay ? 'is-under-overlay' : ''
              } ${searchSuppressEnter ? 'is-returning-from-upper' : ''}`}
              aria-hidden={activeView !== 'search'}
            >
              <SearchOverlay />
            </div>
          )}

          {calendarAlive && (
            <div
              key="persistent-calendar"
              className={`view-layer-overlay is-search is-calendar ${exitingToShelf === 'calendar' ? 'is-exiting' : ''} ${
                calendarUnderOverlay ? 'is-under-overlay' : ''
              } ${calendarSuppressEnter ? 'is-returning-from-upper' : ''}`}
              aria-hidden={activeView !== 'calendar'}
            >
              <ListeningCalendarView isVisible={activeView === 'calendar'} />
            </div>
          )}

          {detailSlotState && (
            <div
              key="upper-slot-detail"
              className={detailSlotState.className}
              aria-hidden={detailSlotState.hidden}
            >
              <AlbumDetail skipReveal={detailSlotState.noEnter} />
            </div>
          )}

          {playerSlotState && (
            <div
              key="upper-slot-player"
              className={playerSlotState.className}
              aria-hidden={playerSlotState.hidden}
            >
              <VinylPlayer
                onZenChange={setZenHidden}
                onCinemaBarsHiddenChange={setCinemaBarsHidden}
                dockHovering={dockHovering}
              />
            </div>
          )}

          {artistSlotState && (
            <div
              key="upper-slot-artist"
              className={artistSlotState.className}
              aria-hidden={artistSlotState.hidden}
            >
              <ArtistDetail key={`artist-enter-${artistEnterGen}`} />
            </div>
          )}
        </main>
      )}

      {/* Floating Circular Frosted-Glass Back & Collage Shortcut Buttons (top-left of canvas) */}
      {!hibernated && activeView !== 'shelf' && (
        <div
          className={`floating-top-left-cluster ${activeView === 'player' && zenHidden ? 'zen-hidden' : ''}`}
        >
          <button
            className="floating-back-btn"
            onClick={goBack}
            title="返回 (Esc)"
            aria-label="返回"
          >
            <ChevronLeft size={21} strokeWidth={2} />
          </button>

          {activeView === 'player' && (
            <>
              <button
                className="floating-back-btn"
                onClick={openCollageView}
                title="返回专辑墙"
                aria-label="返回专辑墙"
              >
                <LayoutGrid size={17} strokeWidth={2} />
              </button>
              <button
                className="floating-back-btn"
                onClick={goToShelf}
                title="返回唱片架"
                aria-label="返回唱片架"
              >
                <Library size={17} strokeWidth={2} />
              </button>
            </>
          )}
        </div>
      )}

      {/* Bottom Center Floating Capsule (auto-hides in Cinema mode when enabled; hidden on Collage) */}
      {!hibernated && (
        <FloatingDock
          onHoverChange={setDockHovering}
          cinemaHidden={activeView === 'player' && cinemaBarsHidden}
        />
      )}

      {/* Bottom-Left Hi-Fi Smoked-Glass Platform Pill (hidden on Player, Collage & Album/Playlist Detail) */}
      {!hibernated &&
        activeView !== 'player' &&
        activeView !== 'collage' &&
        activeView !== 'albumDetail' &&
        activeView !== 'playlistDetail' && <SourceSwitcherBar />}

      {/* Drawers & Modals */}
      {!hibernated && (
        <>
          <QueueDrawer />
          <Suspense fallback={null}>
            <SettingsDrawer />
          </Suspense>
          <AuthModal />
          <AddToPlaylistModal />
        </>
      )}

      {/* Global Toast */}
      {toastMessage && <div className="toast-banner">{toastMessage}</div>}

      {/* Luxury Launch Ceremony Overlay (requires clicking "点击进入" to reveal main stage) */}
      {showLaunchSplash && <LaunchSplash onEntered={() => setShowLaunchSplash(false)} />}
    </div>
  )
}

export default App
