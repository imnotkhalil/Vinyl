import { create } from 'zustand'
import {
  clampEqGain,
  getBuiltinPresetGains,
  normalizeEqBands,
  resolveCrossfadeDurationSec
} from '../../../shared/audioDsp'
import {
  ALL_ONLINE_SOURCES,
  DEFAULT_APP_SETTINGS,
  DEFAULT_AUDIO_DSP,
  DEFAULT_DESKTOP_LYRICS,
  DEFAULT_PALETTE,
  type Album,
  type AlbumShelfResult,
  type AppSettings,
  type ArtistDetail,
  type AudioDspSettings,
  type AudioQuality,
  type AuthStatus,
  type CreatePlaylistResult,
  type DesktopLyricsSettings,
  type ExploreFeed,
  type LastPlaybackSession,
  type LocalFolderInfo,
  type LyricLine,
  type MusicSource,
  type OnlineSource,
  type PaletteTheme,
  type Playlist,
  type PlaylistMutationResult,
  type RepeatMode,
  type ScanProgressEvent,
  type SearchResult,
  type ShelfTab,
  type UpdateCheckResult,
  type SleepTimerMode,
  type SleepTimerState,
  type Track,
  type TurntableDeckStyle,
  type VinylMaterial
} from '../../../shared/types'
import {
  computeSleepFadeFactor,
  computeVinylSideInfo,
  isSideAToSideBTransition,
  isUniformAlbumQueue
} from '../../../shared/vinylSide'
import {
  VinylAudioEngine,
  type AudioOutputDeviceInfo,
  type AudioReactiveLevels
} from '../audio/audioEngine'
import { extractPaletteFromUrl } from '../utils/colorExtractor'

export type ActiveView =
  | 'shelf'
  | 'albumDetail'
  | 'playlistDetail'
  | 'artistDetail'
  | 'player'
  | 'search'
  | 'collage'
  | 'calendar'

export interface ShelfReturnOrigin {
  itemId: string
  rect: TransitionRect
  palette: PaletteTheme
}

interface SourceSpaceState {
  shelfTab: ShelfTab
  shelf: AlbumShelfResult | null
  expandedHiddenAlbums: boolean
  playlists: Playlist[]
  exploreFeed: ExploreFeed | null
  exploreLoading: boolean
  exploreSeed: number
  loading: boolean
  loaded: boolean
  scrollLeft: number
}

const EXPLORE_CACHE_KEY_PREFIX = 'vinyl_explore_cache_v1:'

function readCachedExploreFeed(source: MusicSource): ExploreFeed | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null
    const raw = window.localStorage.getItem(`${EXPLORE_CACHE_KEY_PREFIX}${source}`)
    if (!raw) return null
    const parsed = JSON.parse(raw) as ExploreFeed
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.guessYouLike)) {
      return null
    }
    return parsed
  } catch {
    return null
  }
}

function writeCachedExploreFeed(source: MusicSource, feed: ExploreFeed): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return
    window.localStorage.setItem(`${EXPLORE_CACHE_KEY_PREFIX}${source}`, JSON.stringify(feed))
  } catch {
    // ignore storage quota errors
  }
}

const exploreWarmedThisSession = new Set<MusicSource>()

const createEmptySpace = (source: MusicSource): SourceSpaceState => ({
  shelfTab: 'albums',
  shelf: null,
  expandedHiddenAlbums: false,
  playlists: [],
  exploreFeed: readCachedExploreFeed(source),
  exploreLoading: false,
  exploreSeed: 0,
  loading: false,
  loaded: false,
  scrollLeft: 0
})

export interface TransitionRect {
  left: number
  top: number
  width: number
  height: number
  /** 'shelf' rotates from 3D tilted sleeve; 'flat' glides between flat sleeves; 'collage' blooms from collage wall */
  mode?: 'shelf' | 'flat' | 'collage'
}

export interface OpenDetailOrigin {
  rect?: TransitionRect
  palette?: PaletteTheme
}

interface AppState {
  // Navigation & Space Isolation
  activeSource: MusicSource
  activeView: ActiveView
  previousView: ActiveView
  viewStack: ActiveView[]
  instantUpperReveal: boolean
  spaces: Record<MusicSource, SourceSpaceState>
  authStatuses: Record<OnlineSource, AuthStatus>
  localFolders: LocalFolderInfo[]
  scanProgress: ScanProgressEvent | null

  // Selected detail context
  selectedAlbum: Album | null
  selectedAlbumLoading: boolean
  selectedPlaylist: Playlist | null
  selectedPlaylistTracks: Track[]
  selectedPlaylistLoading: boolean
  selectedArtist: ArtistDetail | null
  selectedArtistLoading: boolean
  artistPalette: PaletteTheme
  detailPalette: PaletteTheme
  detailTransitionOrigin: TransitionRect | null
  playerTransitionOrigin: TransitionRect | null
  shelfReturnOrigin: ShelfReturnOrigin | null
  shelfFocusTargetId: string | null
  shelfFocusNonce: number
  shelfReturnFirstNonce: number

  // Search (scoped strictly to activeSource)
  searchKeyword: string
  searchResult: SearchResult | null
  searchLoading: boolean

  // Playback
  queue: Track[]
  queueIndex: number
  currentTrack: Track | null
  playbackOriginTab: ShelfTab
  isPlaying: boolean
  currentTime: number
  duration: number
  volume: number
  shuffle: boolean
  repeatMode: RepeatMode
  crossAlbumHop: boolean
  crossAlbumVisitedIds: string[]
  guessRadioMode: boolean
  guessRadioSource: MusicSource | null
  guessMoreLoading: boolean
  actualQuality: AudioQuality | null
  streamNotice: string | null
  streamOffsetSec: number
  lyricOffsetSec: number
  lyrics: LyricLine[]
  showLyrics: boolean
  showQueueDrawer: boolean
  playerPalette: PaletteTheme
  currentMotionCoverUrl: string | null
  currentMotionCoverAlbumKey: string | null
  toastMessage: string | null

  // Modals & Window State
  settings: AppSettings
  showSettings: boolean
  settingsFocusVersionSeq: number
  availableUpdate: UpdateCheckResult | null
  updateBannerDismissed: boolean
  showSourceHub: boolean
  playlistPickerTrack: Track | null
  isFirstRunLogin: boolean
  sourceHubTab: MusicSource
  authModalSource: OnlineSource | null
  isMaximized: boolean
  isFullscreen: boolean
  isFullscreenTransitioning: boolean
  isMiniOpen: boolean
  isDynamicIslandOpen: boolean
  isDesktopLyricsOpen: boolean
  isDesktopLyricsLocked: boolean
  sleepTimer: SleepTimerState
  isFlippingSide: boolean
  flipTargetSide: 'A' | 'B' | null
  audioOutputDevices: AudioOutputDeviceInfo[]

  // Actions
  bootstrap: () => Promise<void>
  setActiveSource: (source: MusicSource) => Promise<void>
  setShelfTab: (tab: ShelfTab) => void
  toggleExpandHiddenAlbums: () => void
  loadExploreFeed: (
    source?: MusicSource,
    forceRefresh?: boolean,
    options?: { silent?: boolean }
  ) => Promise<void>
  loadMoreGuessYouLike: (appendToQueue?: boolean) => Promise<Track[]>
  startGuessYouLikeRadio: (startIndex?: number) => Promise<void>
  refreshSource: (source: MusicSource) => Promise<void>
  refreshAuthStatuses: () => Promise<void>
  refreshLocalFolders: () => Promise<void>
  pickAndAddLocalFolder: () => Promise<boolean>
  removeLocalFolder: (path: string) => Promise<void>
  rescanLocalFolders: () => Promise<void>
  createLocalPlaylist: (title: string) => Promise<void>

  // Navigation
  openAlbum: (album: Album, origin?: OpenDetailOrigin) => Promise<void>
  openPlaylist: (playlist: Playlist, origin?: OpenDetailOrigin) => Promise<void>
  openArtist: (
    source: MusicSource,
    artistName: string,
    hintId?: string,
    initialPalette?: PaletteTheme
  ) => Promise<void>
  clearDetailTransitionOrigin: () => void
  clearPlayerTransitionOrigin: () => void
  clearShelfReturnOrigin: () => void
  setShelfScrollLeft: (scrollLeft: number) => void
  openPlayerView: () => void
  openSearchView: (initialKeyword?: string) => void
  openCollageView: () => void
  openCalendarView: () => void
  goBack: () => void
  goToShelf: () => void
  focusFirstAlbumOnShelf: () => void
  focusPlayingAlbumOnShelf: () => void

  // Search
  runSearch: (keyword: string) => Promise<void>

  // Playback Controls
  playTrackList: (
    tracks: Track[],
    startIndex?: number,
    openPlayer?: boolean,
    preserveCrossAlbumHop?: boolean,
    transitionOpts?: { crossfadeSec?: number; suppressNeedleSfx?: boolean }
  ) => Promise<void>
  playInsertedTrack: (track: Track) => Promise<void>
  playTrackNext: (track: Track) => void
  addTrackToQueue: (track: Track) => void
  removeQueueIndex: (idx: number) => void
  clearQueue: () => void
  startCrossAlbumHop: (album: Album, tracks?: Track[], openPlayer?: boolean) => Promise<void>
  playNextRandomAlbumTrack: (openPlayer?: boolean, direction?: 'next' | 'prev') => Promise<void>
  togglePlayPause: () => Promise<void>
  playNext: (isManualSkip?: boolean) => Promise<void>
  playPrev: () => Promise<void>
  seekTo: (timeSec: number) => void
  setVolume: (vol: number) => void
  toggleShuffle: () => void
  cycleRepeatMode: () => void
  adjustLyricOffset: (deltaSec: number) => void
  resetLyricOffset: () => void
  cyclePlaybackMode: () => void
  toggleLikeTrack: (track: Track) => Promise<void>
  toggleFavoriteTrack: (track: Track) => Promise<void>
  toggleCollectAlbum: (album: Album) => Promise<void>
  openPlaylistPicker: (track: Track) => void
  closePlaylistPicker: () => void
  addTrackToPlaylist: (playlist: Playlist, track: Track) => Promise<PlaylistMutationResult>
  createPlaylistForSource: (
    source: MusicSource,
    title: string,
    trackToAdd?: Track | null
  ) => Promise<CreatePlaylistResult>
  setVinylMaterial: (material: VinylMaterial) => Promise<void>
  setDeckStyle: (deckStyle: TurntableDeckStyle) => Promise<void>
  setAbSideFlipEnabled: (enabled: boolean) => Promise<void>
  triggerManualSideFlip: () => Promise<void>
  setAudioQuality: (quality: AudioQuality) => Promise<void>
  updateAudioDsp: (partial: Partial<AudioDspSettings>) => Promise<void>
  selectEqPreset: (presetId: string) => Promise<void>
  setEqBandGain: (bandIndex: number, db: number) => Promise<void>
  saveCustomEqPreset: (name: string) => Promise<void>
  deleteCustomEqPreset: (id: string) => Promise<void>
  refreshAudioOutputDevices: () => Promise<void>
  setAudioOutputDevice: (deviceId: string) => Promise<void>
  setSleepTimer: (mode: SleepTimerMode, minutes?: number) => void
  cancelSleepTimer: () => void
  toggleDesktopLyrics: () => Promise<void>
  setDesktopLyricsLocked: (locked: boolean) => Promise<void>
  updateDesktopLyricsSettings: (partial: Partial<DesktopLyricsSettings>) => Promise<void>
  previewSettings: (partial: Partial<AppSettings>) => void
  updateSettings: (partial: Partial<AppSettings>) => Promise<void>
  toggleLyrics: () => void
  toggleLyricTranslation: () => Promise<void>
  setShowQueueDrawer: (open: boolean) => void

  // Modals
  setShowSettings: (open: boolean) => void
  openSettingsAtVersion: () => void
  setAvailableUpdate: (check: UpdateCheckResult | null) => void
  dismissUpdateBanner: () => void
  openSourceHub: (tab?: MusicSource) => void
  closeSourceHub: () => void
  setSourceHubTab: (tab: MusicSource) => void
  setAuthModalSource: (source: OnlineSource | null) => void
  toggleFullscreen: () => Promise<void>
  showToast: (msg: string) => void
}

let audioEngine: VinylAudioEngine | null = null
let toastTimer: ReturnType<typeof setTimeout> | null = null
let autoSkipTimer: ReturnType<typeof setTimeout> | null = null
let sleepTimerInterval: ReturnType<typeof setInterval> | null = null
let sideFlipTimer: ReturnType<typeof setTimeout> | null = null
let listeningInterval: ReturnType<typeof setInterval> | null = null
let lastPlaybackPersistTs = 0
let restoredAudioPending = false
let consecutiveAutoSkips = 0
let guessAutoAppendPlayCount = 0
let guessRadioAdvanceCount = 0
let lastSkipDirection: 1 | -1 = 1
let lastLyricsSnapshotSync = 0

function formatLocalDateKey(date = new Date()): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

const listeningAcc: {
  track: Track | null
  dateKey: string
  pendingSec: number
  lastTickMs: number
} = {
  track: null,
  dateKey: '',
  pendingSec: 0,
  lastTickMs: 0
}

function flushListeningAccumulator(incrementPlayEvent = false): void {
  const wholeSec = Math.floor(listeningAcc.pendingSec)
  if (!listeningAcc.track || (wholeSec <= 0 && !incrementPlayEvent)) return
  const payloadTrack = listeningAcc.track
  const dateKey = listeningAcc.dateKey || formatLocalDateKey(new Date())
  if (wholeSec > 0) {
    listeningAcc.pendingSec = Math.max(0, listeningAcc.pendingSec - wholeSec)
  }
  void window.vinylAPI
    ?.recordListening({
      track: payloadTrack,
      deltaSec: wholeSec,
      dateKey,
      incrementPlayEvent
    })
    .catch(() => {})
}

function tickListeningAccumulator(isPlaying: boolean, track: Track | null): void {
  const now = Date.now()
  if (!isPlaying || !track) {
    if (listeningAcc.pendingSec >= 1) {
      flushListeningAccumulator(false)
    }
    listeningAcc.lastTickMs = 0
    return
  }

  const todayKey = formatLocalDateKey(new Date(now))
  const trackChanged =
    listeningAcc.track !== null &&
    (listeningAcc.track.id !== track.id || listeningAcc.track.source !== track.source)
  const dayChanged = Boolean(listeningAcc.dateKey && listeningAcc.dateKey !== todayKey)

  if (trackChanged || dayChanged) {
    flushListeningAccumulator(false)
    listeningAcc.pendingSec = 0
    listeningAcc.lastTickMs = now
  }

  listeningAcc.track = track
  listeningAcc.dateKey = todayKey

  if (listeningAcc.lastTickMs > 0) {
    const dtSec = (now - listeningAcc.lastTickMs) / 1000
    // Cap per-tick delta at 5s so OS sleep/hibernate never inflates listening duration
    if (dtSec > 0 && dtSec <= 5) {
      listeningAcc.pendingSec += dtSec
    }
  }
  listeningAcc.lastTickMs = now

  if (listeningAcc.pendingSec >= 10) {
    flushListeningAccumulator(false)
  }
}

const LAST_PLAYBACK_STORAGE_KEY = 'vinyl_last_playback_v1'
const MAX_LYRICS_MEM_CACHE = 24
const rendererLyricsCache = new Map<string, LyricLine[]>()

function lyricsCacheKey(track: Track): string {
  return `${track.source}::${track.id}`
}

function putLyricsCache(track: Track, lines: LyricLine[]): void {
  const key = lyricsCacheKey(track)
  if (rendererLyricsCache.size >= MAX_LYRICS_MEM_CACHE && !rendererLyricsCache.has(key)) {
    const oldest = rendererLyricsCache.keys().next().value
    if (oldest) rendererLyricsCache.delete(oldest)
  }
  rendererLyricsCache.set(key, lines)
}

function prefetchNeighborLyrics(queue: Track[], currentIdx: number): void {
  if (!window.vinylAPI || queue.length <= 1) return
  const neighbors: Track[] = []
  if (currentIdx + 1 < queue.length) neighbors.push(queue[currentIdx + 1])
  if (currentIdx - 1 >= 0) neighbors.push(queue[currentIdx - 1])
  for (const nb of neighbors) {
    if (!nb || rendererLyricsCache.has(lyricsCacheKey(nb))) continue
    void window.vinylAPI
      .getLyrics(nb, false)
      .then((res) => {
        if (res?.lines && res.lines.length > 0) {
          putLyricsCache(nb, res.lines)
        }
      })
      .catch(() => {})
  }
}

function pushViewStack(stack: ActiveView[], from: ActiveView, to: ActiveView): ActiveView[] {
  if (from === to) return stack
  if (to === 'collage') return ['shelf']
  return [...stack, from]
}

function buildPersistablePlayback(state: AppState): LastPlaybackSession | null {
  if (!state.currentTrack || state.queue.length === 0) return null
  const MAX_SAVED_QUEUE = 80
  let savedQueue = state.queue
  let savedIdx = Math.max(0, Math.min(state.queue.length - 1, state.queueIndex))
  if (state.queue.length > MAX_SAVED_QUEUE) {
    const start = Math.max(
      0,
      Math.min(state.queue.length - MAX_SAVED_QUEUE, savedIdx - Math.floor(MAX_SAVED_QUEUE / 2))
    )
    savedQueue = state.queue.slice(start, start + MAX_SAVED_QUEUE)
    savedIdx = savedIdx - start
  }
  return {
    queue: savedQueue,
    queueIndex: savedIdx,
    currentTime: Math.max(0, Math.floor(state.currentTime)),
    volume: state.volume,
    shuffle: state.shuffle,
    repeatMode: state.repeatMode,
    playbackOriginTab: state.playbackOriginTab,
    crossAlbumHop: state.crossAlbumHop
  }
}

let lastLocalPlaybackPersistTs = 0

function persistPlaybackSession(state: AppState, immediate = false): void {
  const payload = buildPersistablePlayback(state)
  if (!payload) return
  const now = performance.now()
  if (immediate || now - lastLocalPlaybackPersistTs >= 5000) {
    lastLocalPlaybackPersistTs = now
    try {
      localStorage.setItem(LAST_PLAYBACK_STORAGE_KEY, JSON.stringify(payload))
    } catch {
      // ignore storage quota errors
    }
  }
  // Avoid flushing full SQLite DB to disk every 4s during background playback
  if (!immediate && now - lastPlaybackPersistTs < 20000) return
  lastPlaybackPersistTs = now
  if (window.vinylAPI) {
    void window.vinylAPI.saveSettings({ lastPlayback: payload })
  }
}

function cleanErrorMessage(raw: string): string {
  return raw.replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/i, '').trim()
}

const LYRIC_OFFSET_STORAGE_KEY = 'vinyl-lyric-offsets-v1'

function loadTrackLyricOffset(track: Track | null): number {
  if (!track) return 0
  try {
    const raw = localStorage.getItem(LYRIC_OFFSET_STORAGE_KEY)
    if (!raw) return 0
    const map = JSON.parse(raw) as Record<string, number>
    const val = map[`${track.source}:${track.id}`]
    return typeof val === 'number' && Number.isFinite(val) ? Math.max(-15, Math.min(15, val)) : 0
  } catch {
    return 0
  }
}

function saveTrackLyricOffset(track: Track | null, offsetSec: number): void {
  if (!track) return
  try {
    const raw = localStorage.getItem(LYRIC_OFFSET_STORAGE_KEY)
    const map: Record<string, number> = raw ? (JSON.parse(raw) as Record<string, number>) : {}
    const key = `${track.source}:${track.id}`
    if (Math.abs(offsetSec) < 0.005) {
      delete map[key]
    } else {
      map[key] = Math.round(offsetSec * 100) / 100
    }
    localStorage.setItem(LYRIC_OFFSET_STORAGE_KEY, JSON.stringify(map))
  } catch {
    // ignore quota errors
  }
}

export function getAudioReactiveLevels(now: number): AudioReactiveLevels {
  if (!audioEngine) {
    return { bass: 0, mid: 0, treble: 0, beat: 0, energy: 0, active: false }
  }
  return audioEngine.getReactiveLevels(now)
}

/** Reads hardware-locked playback timestamp directly from HTMLAudioElement + preview/user lyric offset */
export function getExactLyricClock(fallbackTime: number): {
  time: number
  paused: boolean
  buffering: boolean
  live: boolean
} {
  const state = useAppStore.getState()
  const totalOffset = (state.streamOffsetSec || 0) + (state.lyricOffsetSec || 0)
  if (!audioEngine || restoredAudioPending) {
    return {
      time: Math.max(0, fallbackTime + totalOffset),
      paused: !state.isPlaying,
      buffering: false,
      live: false
    }
  }
  const clk = audioEngine.getPreciseClock()
  if (clk.switching) {
    return {
      time: Math.max(0, totalOffset),
      paused: true,
      buffering: true,
      live: true
    }
  }
  return {
    time: Math.max(0, clk.time + totalOffset),
    paused: clk.paused,
    buffering: clk.buffering,
    live: true
  }
}
let lastSnapshotSync = 0

function syncMiniSnapshot(state: AppState, force = false): void {
  const now = Date.now()
  const minInterval = state.isMiniOpen || state.isDynamicIslandOpen ? 500 : 5000
  if (force || now - lastSnapshotSync >= minInterval) {
    lastSnapshotSync = now
    window.vinylAPI?.syncPlayerSnapshot({
      track: state.currentTrack,
      isPlaying: state.isPlaying,
      currentTime: state.currentTime,
      duration: state.duration,
      vinylMaterial: state.settings.vinylMaterial,
      palette: state.playerPalette
    })
  }
}

function syncDesktopLyricsSnapshot(state: AppState, force = false): void {
  if (!state.isDesktopLyricsOpen && !force) return
  const now = Date.now()
  if (!force && now - lastLyricsSnapshotSync < 360) return
  lastLyricsSnapshotSync = now
  window.vinylAPI?.syncDesktopLyricsSnapshot({
    track: state.currentTrack,
    isPlaying: state.isPlaying,
    currentTime: state.currentTime,
    duration: state.duration,
    syncedAt: now,
    lines: state.lyrics,
    lyricOffsetSec: state.lyricOffsetSec,
    streamOffsetSec: state.streamOffsetSec,
    palette: state.playerPalette,
    settings: state.settings.desktopLyrics ?? DEFAULT_DESKTOP_LYRICS
  })
}

export const useAppStore = create<AppState>((set, get) => ({
  activeSource: 'local',
  activeView: 'shelf',
  previousView: 'shelf',
  viewStack: [],
  instantUpperReveal: false,
  spaces: {
    local: createEmptySpace('local'),
    netease: createEmptySpace('netease'),
    qq: createEmptySpace('qq'),
    kugou: createEmptySpace('kugou'),
    kugou_lite: createEmptySpace('kugou_lite'),
    spotify: createEmptySpace('spotify'),
    qishui: createEmptySpace('qishui'),
    bodian: createEmptySpace('bodian'),
    apple: createEmptySpace('apple'),
    custom: createEmptySpace('custom')
  },
  authStatuses: {
    netease: { source: 'netease', loggedIn: false },
    qq: { source: 'qq', loggedIn: false },
    kugou: { source: 'kugou', loggedIn: false },
    kugou_lite: { source: 'kugou_lite', loggedIn: false },
    spotify: { source: 'spotify', loggedIn: false },
    qishui: { source: 'qishui', loggedIn: false },
    bodian: { source: 'bodian', loggedIn: false },
    apple: { source: 'apple', loggedIn: false },
    custom: { source: 'custom', loggedIn: false }
  },
  localFolders: [],
  scanProgress: null,

  selectedAlbum: null,
  selectedAlbumLoading: false,
  selectedPlaylist: null,
  selectedPlaylistTracks: [],
  selectedPlaylistLoading: false,
  selectedArtist: null,
  selectedArtistLoading: false,
  artistPalette: DEFAULT_PALETTE,
  detailPalette: DEFAULT_PALETTE,
  detailTransitionOrigin: null,
  playerTransitionOrigin: null,
  shelfReturnOrigin: null,
  shelfFocusTargetId: null,
  shelfFocusNonce: 0,
  shelfReturnFirstNonce: 0,

  searchKeyword: '',
  searchResult: null,
  searchLoading: false,

  queue: [],
  queueIndex: -1,
  currentTrack: null,
  playbackOriginTab: 'albums',
  isPlaying: false,
  currentTime: 0,
  duration: 0,
  volume: 0.85,
  shuffle: false,
  repeatMode: 'all',
  crossAlbumHop: false,
  crossAlbumVisitedIds: [],
  guessRadioMode: false,
  guessRadioSource: null,
  guessMoreLoading: false,
  actualQuality: null,
  streamNotice: null,
  streamOffsetSec: 0,
  lyricOffsetSec: 0,
  lyrics: [],
  showLyrics: false,
  showQueueDrawer: false,
  playerPalette: DEFAULT_PALETTE,
  currentMotionCoverUrl: null,
  currentMotionCoverAlbumKey: null,
  toastMessage: null,

  settings: DEFAULT_APP_SETTINGS,
  showSettings: false,
  settingsFocusVersionSeq: 0,
  availableUpdate: null,
  updateBannerDismissed: false,
  showSourceHub: false,
  playlistPickerTrack: null,
  isFirstRunLogin: false,
  sourceHubTab: 'qq',
  authModalSource: null,
  isMaximized: false,
  isFullscreen: false,
  isFullscreenTransitioning: false,
  isMiniOpen: false,
  isDynamicIslandOpen: false,
  isDesktopLyricsOpen: false,
  isDesktopLyricsLocked: false,
  sleepTimer: { mode: 'off', endsAt: null, remainingSec: 0, label: '' },
  isFlippingSide: false,
  flipTargetSide: null,
  audioOutputDevices: [{ deviceId: 'default', label: '系统默认音频输出' }],

  showToast: (msg: string) => {
    if (toastTimer) clearTimeout(toastTimer)
    set({ toastMessage: msg })
    toastTimer = setTimeout(() => set({ toastMessage: null }), 3200)
  },

  bootstrap: async () => {
    if (!audioEngine) {
      audioEngine = new VinylAudioEngine({
        onTimeUpdate: (currentTime, duration) => {
          set({ currentTime, duration })
          const st = get()
          syncMiniSnapshot(st, false)
          persistPlaybackSession(st, false)
        },
        onEnded: () => {
          const st = get()
          if (st.sleepTimer.mode === 'end_of_track') {
            audioEngine?.pause()
            st.cancelSleepTimer()
            st.showToast('本曲播放完毕，睡眠定时已自动轻抬唱臂暂停')
            return
          }
          if (
            st.sleepTimer.mode === 'end_of_album' &&
            (st.queue.length === 0 || st.queueIndex >= st.queue.length - 1)
          ) {
            audioEngine?.pause()
            st.cancelSleepTimer()
            st.showToast('本张专辑已播完，睡眠定时已为你收针暂停')
            return
          }
          if (st.repeatMode === 'one' && st.currentTrack) {
            audioEngine?.seek(0)
            void audioEngine?.play()
          } else {
            void st.playNext(false)
          }
        },
        onCrossfadeApproach: () => {
          const st = get()
          if (
            st.repeatMode === 'one' ||
            st.sleepTimer.mode === 'end_of_track' ||
            st.isFlippingSide
          ) {
            return
          }
          const dsp = st.settings.audioDsp ?? DEFAULT_AUDIO_DSP
          const isSeqAlbum =
            isUniformAlbumQueue(st.queue) && !st.shuffle && !st.crossAlbumHop && !st.guessRadioMode
          const fadeSec = resolveCrossfadeDurationSec({
            dsp,
            isSequentialAlbum: isSeqAlbum,
            isManualSkip: false
          })
          if (fadeSec <= 0) return

          // Never crossfade across Side A -> Side B flip boundary when ceremony is enabled
          const nextIdx = st.queueIndex + 1
          if (
            st.settings.abSideFlipEnabled !== false &&
            isSideAToSideBTransition(
              st.queue,
              st.queueIndex,
              nextIdx,
              st.playbackOriginTab,
              st.shuffle
            )
          ) {
            return
          }
          if (st.sleepTimer.mode === 'end_of_album' && nextIdx >= st.queue.length) {
            return
          }
          void st.playNext(false)
        },
        onPlayStateChange: (isPlaying) => {
          set({ isPlaying })
          const st = get()
          tickListeningAccumulator(isPlaying, st.currentTrack)
          if (!isPlaying) {
            flushListeningAccumulator(false)
          }
          syncMiniSnapshot(st, true)
          if (!isPlaying) persistPlaybackSession(st, true)
        },
        onError: (msg) => {
          get().showToast(msg)
        },
        onRemotePlay: () => {
          const st = get()
          if (!st.isPlaying) {
            void st.togglePlayPause()
          }
        },
        onRemotePause: () => {
          const st = get()
          if (st.isPlaying) {
            audioEngine?.pause()
          }
        },
        onRemotePrev: () => {
          void get().playPrev()
        },
        onRemoteNext: () => {
          void get().playNext()
        },
        onPlayThresholdReached: (track) => {
          void window.vinylAPI?.recordPlay(track.source, track.id)
          void window.vinylAPI
            ?.recordListening({
              track,
              deltaSec: 0,
              dateKey: formatLocalDateKey(new Date()),
              incrementPlayEvent: true
            })
            .catch(() => {})
          const st = get()
          if (st.settings.cloudPlayHistorySync !== false) {
            const reportSec = Math.max(
              15,
              Math.round(track.duration || Math.max(30, st.currentTime))
            )
            const sourceId = st.selectedPlaylist?.id || track.albumId
            void window.vinylAPI?.scrobblePlay(track, reportSec, sourceId)
          }
          const targetSource = st.guessRadioMode && st.guessRadioSource ? st.guessRadioSource : st.activeSource
          const curFeed = st.spaces[targetSource]?.exploreFeed
          if (!curFeed || curFeed.guessYouLike.length >= 150) return
          guessAutoAppendPlayCount += 1
          const triggerEvery = st.guessRadioMode ? 2 : 3
          if (guessAutoAppendPlayCount >= triggerEvery) {
            guessAutoAppendPlayCount = 0
            void get().loadMoreGuessYouLike(st.guessRadioMode)
          }
        }
      })
    }

    if (!listeningInterval) {
      listeningInterval = setInterval(() => {
        const st = get()
        tickListeningAccumulator(st.isPlaying, st.currentTrack)
      }, 1000)
      window.addEventListener('beforeunload', () => {
        const st = get()
        tickListeningAccumulator(st.isPlaying, st.currentTrack)
        flushListeningAccumulator(false)
      })
    }

    if (!window.vinylAPI) return

    const [
      settings,
      isMaximized,
      isFullscreen,
      isMiniOpen,
      isDynamicIslandOpen,
      isDesktopLyricsOpen,
      isDesktopLyricsLocked
    ] = await Promise.all([
      window.vinylAPI.getSettings(),
      window.vinylAPI.isWindowMaximized(),
      window.vinylAPI.isWindowFullscreen(),
      window.vinylAPI.isMiniWidgetOpen(),
      window.vinylAPI.isDynamicIslandOpen(),
      window.vinylAPI.isDesktopLyricsOpen(),
      window.vinylAPI.isDesktopLyricsLocked()
    ])
    audioEngine.updateSfxSettings(settings.sfx)
    audioEngine.updateDspSettings(settings.audioDsp ?? DEFAULT_AUDIO_DSP)
    set({
      settings,
      isMaximized,
      isFullscreen,
      isMiniOpen,
      isDynamicIslandOpen,
      isDesktopLyricsOpen,
      isDesktopLyricsLocked
    })
    void get().refreshAudioOutputDevices()
    if (navigator.mediaDevices?.addEventListener) {
      navigator.mediaDevices.addEventListener('devicechange', () => {
        void get().refreshAudioOutputDevices()
      })
    }


    // Persist playback position cleanly right before window closes
    window.addEventListener('beforeunload', () => {
      persistPlaybackSession(get(), true)
    })

    // Restore last playback session (track, queue, position, volume, modes, palette & lyrics)
    let savedSession: LastPlaybackSession | null = settings.lastPlayback ?? null
    if (!savedSession) {
      try {
        const raw = localStorage.getItem(LAST_PLAYBACK_STORAGE_KEY)
        if (raw) savedSession = JSON.parse(raw) as LastPlaybackSession
      } catch {
        savedSession = null
      }
    }
    if (savedSession && Array.isArray(savedSession.queue) && savedSession.queue.length > 0) {
      const safeIdx = Math.max(0, Math.min(savedSession.queue.length - 1, savedSession.queueIndex || 0))
      const restoredTrack = savedSession.queue[safeIdx]
      const restoredVol =
        typeof savedSession.volume === 'number'
          ? Math.max(0, Math.min(1, savedSession.volume))
          : 0.85
      const restoredTime = Math.max(
        0,
        Math.min(restoredTrack.duration || 9999, savedSession.currentTime || 0)
      )
      audioEngine.setVolume(restoredVol)
      restoredAudioPending = true
      set({
        queue: savedSession.queue,
        queueIndex: safeIdx,
        currentTrack: restoredTrack,
        currentTime: restoredTime,
        duration: restoredTrack.duration || 0,
        volume: restoredVol,
        shuffle: Boolean(savedSession.shuffle),
        repeatMode: savedSession.repeatMode ?? 'all',
        playbackOriginTab: savedSession.playbackOriginTab ?? 'albums',
        crossAlbumHop: Boolean(savedSession.crossAlbumHop),
        crossAlbumVisitedIds: savedSession.crossAlbumHop ? [restoredTrack.albumId] : [],
        isPlaying: false
      })
      void extractPaletteFromUrl(restoredTrack.coverUrl).then((palette) => {
        if (get().currentTrack?.id === restoredTrack.id) {
          set({ playerPalette: palette })
          syncMiniSnapshot(get(), true)
        }
      })
      void window.vinylAPI.getLyrics(restoredTrack).then((res) => {
        if (get().currentTrack?.id === restoredTrack.id) {
          set({ lyrics: res.lines })
        }
      })
      const restoredAlbumKey = `${restoredTrack.source}::${restoredTrack.albumId}`
      set({ currentMotionCoverAlbumKey: restoredAlbumKey, currentMotionCoverUrl: null })
      if (restoredTrack.albumTitle) {
        void window.vinylAPI
          .getMotionCover(restoredTrack.albumTitle, restoredTrack.artist, {
            source: restoredTrack.source,
            albumId: restoredTrack.albumId,
            trackId: restoredTrack.id,
            trackTitle: restoredTrack.title,
            coverUrl: restoredTrack.coverUrl
          })
          .then((motionUrl) => {
            const cur = get().currentTrack
            if (cur && `${cur.source}::${cur.albumId}` === restoredAlbumKey) {
              set({ currentMotionCoverUrl: motionUrl })
            }
          })
          .catch(() => {})
      }
    }

    window.vinylAPI.onMaximizedChanged((val) => set({ isMaximized: val }))
    window.vinylAPI.onFullscreenChanged((val) => set({ isFullscreen: val }))
    window.vinylAPI.onMiniVisibilityChanged((val) => set({ isMiniOpen: val }))
    window.vinylAPI.onDynamicIslandVisibilityChanged((val) => {
      set({ isDynamicIslandOpen: val })
      if (val) syncMiniSnapshot(get(), true)
    })
    window.vinylAPI.onRemoteSeek((sec) => {
      get().seekTo(sec)
    })
    window.vinylAPI.onDesktopLyricsVisibilityChanged((val) => {
      set({ isDesktopLyricsOpen: val })
      if (val) syncDesktopLyricsSnapshot(get(), true)
    })
    window.vinylAPI.onDesktopLyricsLockChanged((locked) => {
      set((s) => ({
        isDesktopLyricsLocked: locked,
        settings: {
          ...s.settings,
          desktopLyrics: {
            ...(s.settings.desktopLyrics ?? DEFAULT_DESKTOP_LYRICS),
            locked
          }
        }
      }))
    })
    window.vinylAPI.onDesktopLyricsSettingsUpdated((dlSettings) => {
      set((s) => ({
        isDesktopLyricsLocked: Boolean(dlSettings.locked),
        settings: {
          ...s.settings,
          desktopLyrics: dlSettings
        }
      }))
    })
    window.vinylAPI.onScanProgress((ev) => {
      set({ scanProgress: ev.done ? null : ev })
    })
    window.vinylAPI.onLibraryChanged((source) => {
      if (source === 'local') {
        void get().refreshLocalFolders()
      }
      void get().refreshAuthStatuses()
      void get().refreshSource(source)
    })
    window.vinylAPI.onRemoteCommand((cmd, navSeq) => {
      const ackAfterPaint = () => {
        if (typeof navSeq === 'number' && navSeq > 0) {
          // Wait 2 animation frames so React commit + layout + GPU paint are guaranteed on-screen before main reveals window
          requestAnimationFrame(() => {
            requestAnimationFrame(() => {
              window.vinylAPI?.notifyRemoteNavReady?.(navSeq)
              setTimeout(() => set({ instantUpperReveal: false }), 160)
            })
          })
        } else {
          setTimeout(() => set({ instantUpperReveal: false }), 220)
        }
      }

      if (cmd === 'toggle') void get().togglePlayPause()
      else if (cmd === 'play') {
        if (!get().isPlaying) void get().togglePlayPause()
      } else if (cmd === 'pause') {
        if (get().isPlaying) audioEngine?.pause()
      } else if (cmd === 'next') void get().playNext()
      else if (cmd === 'prev') void get().playPrev()
      else if (cmd === 'toggleLike') {
        const cur = get().currentTrack
        if (cur) void get().toggleLikeTrack(cur)
      } else if (cmd === 'openPlayer') {
        window.dispatchEvent(new CustomEvent('vinyl:force-wake'))
        if (get().currentTrack) {
          set({
            instantUpperReveal: true,
            showSettings: false,
            showQueueDrawer: false,
            showSourceHub: false,
            playlistPickerTrack: null
          })
          get().openPlayerView()
        }
        ackAfterPaint()
      } else if (cmd === 'openAlbum') {
        window.dispatchEvent(new CustomEvent('vinyl:force-wake'))
        const cur = get().currentTrack
        if (cur) {
          set({
            instantUpperReveal: true,
            showSettings: false,
            showQueueDrawer: false,
            showSourceHub: false,
            playlistPickerTrack: null
          })
          const sp = get().spaces[cur.source]
          const existing = [
            ...(sp?.shelf?.visibleAlbums ?? []),
            ...(sp?.shelf?.hiddenAlbums ?? [])
          ].find((a) => a.id === cur.albumId)
          void get().openAlbum(
            existing ?? {
              id: cur.albumId,
              source: cur.source,
              title: cur.albumTitle,
              artist: cur.artist,
              coverUrl: cur.coverUrl,
              year: cur.year,
              trackCount: 0,
              totalPlayCount: 0,
              collectedTrackCount: 0
            }
          )
        }
        ackAfterPaint()
      } else if (cmd === 'openArtist') {
        window.dispatchEvent(new CustomEvent('vinyl:force-wake'))
        const cur = get().currentTrack
        if (cur) {
          set({
            instantUpperReveal: true,
            showSettings: false,
            showQueueDrawer: false,
            showSourceHub: false,
            playlistPickerTrack: null
          })
          const primaryArtist = cur.artist.split(/\s*(?:\/|&|,|、)\s*/)[0]?.trim() || cur.artist
          let hintMid: string | undefined = cur.extra?.artistId || undefined
          for (const pair of (cur.extra?.singerMids ?? '').split('|')) {
            const sep = pair.lastIndexOf(':')
            if (sep > 0) {
              const name = pair.slice(0, sep).trim().toLowerCase()
              if (name === primaryArtist.toLowerCase()) {
                hintMid = pair.slice(sep + 1).trim()
                break
              }
            }
          }
          void get().openArtist(cur.source, primaryArtist, hintMid, get().playerPalette)
        }
        ackAfterPaint()
      }
    })

    await Promise.all([get().refreshLocalFolders(), get().refreshAuthStatuses()])

    // Restore last used source (or first logged-in online source if local has no folders yet)
    const { localFolders, authStatuses } = get()
    const hasAnyConnectedSource =
      localFolders.length > 0 ||
      ALL_ONLINE_SOURCES.some((src) => Boolean(authStatuses[src]?.loggedIn))

    let initialSource: MusicSource = settings.lastSource ?? 'local'
    if (!settings.lastSource && localFolders.length === 0) {
      const firstLoggedIn = ALL_ONLINE_SOURCES.find((src) => authStatuses[src]?.loggedIn)
      if (firstLoggedIn) {
        initialSource = firstLoggedIn
      }
    }

    // First-time launch: present the Audio Source Login Hub immediately when no source is connected yet
    if (!settings.hasCompletedOnboarding && !hasAnyConnectedSource && !window.vinylAPI.isMac) {
      set({
        activeSource: 'qq',
        showSourceHub: true,
        sourceHubTab: 'qq',
        isFirstRunLogin: true
      })
      await get().refreshSource('qq')
      return
    }

    if (!settings.hasCompletedOnboarding && (hasAnyConnectedSource || window.vinylAPI.isMac)) {
      void get().updateSettings({ hasCompletedOnboarding: true })
    }

    set({ activeSource: initialSource })
    await get().refreshSource(initialSource)
  },

  refreshLocalFolders: async () => {
    if (!window.vinylAPI) return
    const folders = await window.vinylAPI.getLocalFolders()
    set({ localFolders: folders })
  },

  refreshAuthStatuses: async () => {
    if (!window.vinylAPI) return
    const results = await Promise.all(
      ALL_ONLINE_SOURCES.map((src) => window.vinylAPI.getAuthStatus(src))
    )
    const nextStatuses = {} as Record<OnlineSource, AuthStatus>
    ALL_ONLINE_SOURCES.forEach((src, i) => {
      nextStatuses[src] = results[i] ?? { source: src, loggedIn: false }
    })
    set({ authStatuses: nextStatuses })
  },

  refreshSource: async (source: MusicSource) => {
    if (!window.vinylAPI) return
    set((s) => ({
      spaces: {
        ...s.spaces,
        [source]: { ...s.spaces[source], loading: true }
      }
    }))
    try {
      const [shelf, playlists] = await Promise.all([
        window.vinylAPI.getAlbumShelf(source),
        window.vinylAPI.getPlaylists(source)
      ])
      set((s) => ({
        spaces: {
          ...s.spaces,
          [source]: {
            ...s.spaces[source],
            shelf,
            playlists,
            exploreFeed: s.spaces[source].exploreFeed ?? readCachedExploreFeed(source),
            loading: false,
            loaded: true
          }
        }
      }))
      // If the user currently has a playlist open from this source (e.g. Apple Music 「资料库」),
      // silently refresh its tracks too so newly synced songs appear live without re-entering!
      const openPl = get().selectedPlaylist
      if (openPl && openPl.source === source && get().activeView === 'playlistDetail') {
        void window.vinylAPI
          .getPlaylistTracks(source, openPl.id)
          .then((freshTracks) => {
            if (get().selectedPlaylist?.id === openPl.id) {
              set({ selectedPlaylistTracks: freshTracks })
            }
          })
          .catch(() => {})
      }

      // Silently pre-warm Explore feed in the background so switching to 探索 is 0ms instant!
      if (!exploreWarmedThisSession.has(source)) {
        exploreWarmedThisSession.add(source)
        void get().loadExploreFeed(source, true, { silent: true })
      } else if (get().spaces[source].shelfTab === 'explore' && !get().spaces[source].exploreFeed) {
        void get().loadExploreFeed(source, false)
      }
    } catch (err) {
      set((s) => ({
        spaces: {
          ...s.spaces,
          [source]: { ...s.spaces[source], loading: false, loaded: true }
        }
      }))
      get().showToast(`加载音源失败：${err instanceof Error ? err.message : '网络异常'}`)
    }
  },

  setActiveSource: async (source: MusicSource) => {
    const prev = get().activeSource
    if (prev === source && get().activeView === 'shelf') return
    set({
      activeSource: source,
      activeView: 'shelf',
      selectedAlbum: null,
      selectedPlaylist: null,
      searchResult: null,
      searchKeyword: ''
    })
    void get().updateSettings({ lastSource: source })
    const space = get().spaces[source]
    if (!space.loaded) {
      await get().refreshSource(source)
    }
  },

  setShelfTab: (tab: ShelfTab) => {
    const src = get().activeSource
    set((s) => ({
      spaces: {
        ...s.spaces,
        [src]: { ...s.spaces[src], shelfTab: tab }
      }
    }))
    if (tab === 'explore') {
      const sp = get().spaces[src]
      if (!sp.exploreFeed && !sp.exploreLoading) {
        void get().loadExploreFeed(src, false)
      }
    }
  },

  loadExploreFeed: async (
    targetSource?: MusicSource,
    forceRefresh = false,
    options?: { silent?: boolean }
  ) => {
    if (!window.vinylAPI) return
    const src = targetSource ?? get().activeSource
    const curSpace = get().spaces[src]
    const silent = Boolean(options?.silent)
    if (curSpace.exploreLoading) return

    const cachedFeed = curSpace.exploreFeed ?? readCachedExploreFeed(src)
    if (!curSpace.exploreFeed && cachedFeed) {
      set((s) => ({
        spaces: {
          ...s.spaces,
          [src]: { ...s.spaces[src], exploreFeed: cachedFeed }
        }
      }))
    }

    if (!forceRefresh && cachedFeed && exploreWarmedThisSession.has(src)) return
    const nextSeed = forceRefresh && !silent ? curSpace.exploreSeed + 1 : curSpace.exploreSeed

    // Never show full-screen loading spinner when we already have cached recommendations to display!
    const showSpinner = !silent && !cachedFeed
    set((s) => ({
      spaces: {
        ...s.spaces,
        [src]: {
          ...s.spaces[src],
          exploreLoading: showSpinner,
          exploreSeed: nextSeed
        }
      }
    }))
    try {
      const feed = await window.vinylAPI.getExploreFeed(src, nextSeed)
      exploreWarmedThisSession.add(src)
      writeCachedExploreFeed(src, feed)
      set((s) => ({
        spaces: {
          ...s.spaces,
          [src]: {
            ...s.spaces[src],
            exploreFeed: feed,
            exploreLoading: false
          }
        }
      }))
    } catch {
      set((s) => ({
        spaces: {
          ...s.spaces,
          [src]: { ...s.spaces[src], exploreLoading: false }
        }
      }))
      if (!silent && !cachedFeed) {
        get().showToast('加载个性化探索推荐失败，请稍后重试')
      }
    }
  },

  loadMoreGuessYouLike: async (appendToQueue = false) => {
    if (!window.vinylAPI) return []
    const st = get()
    if (st.guessMoreLoading) return []
    const src = (appendToQueue && st.guessRadioSource) ? st.guessRadioSource : st.activeSource
    const curFeed = st.spaces[src]?.exploreFeed
    const existingTracks = curFeed?.guessYouLike ?? []
    const excludeIds = Array.from(
      new Set([
        ...existingTracks.flatMap((t) => [t.id, t.extra?.songId].filter((x): x is string => Boolean(x))),
        ...(appendToQueue
          ? st.queue.flatMap((t) => [t.id, t.extra?.songId].filter((x): x is string => Boolean(x)))
          : [])
      ])
    )
    set({ guessMoreLoading: true })
    try {
      const fresh = await window.vinylAPI.getGuessYouLikeBatch(src, excludeIds)
      if (fresh.length === 0) {
        set({ guessMoreLoading: false })
        return []
      }
      set((s) => {
        const sp = s.spaces[src]
        const prevGuess = sp?.exploreFeed?.guessYouLike ?? []
        const seen = new Set(prevGuess.map((t) => t.id))
        const uniqueForFeed = fresh.filter((t) => !seen.has(t.id))
        const nextFeed = sp?.exploreFeed
          ? {
              ...sp.exploreFeed,
              guessYouLike: [...prevGuess, ...uniqueForFeed]
            }
          : null
        if (nextFeed) {
          writeCachedExploreFeed(src, nextFeed)
        }
        const nextSpaces = nextFeed
          ? {
              ...s.spaces,
              [src]: {
                ...sp,
                exploreFeed: nextFeed
              }
            }
          : s.spaces

        let nextQueue = s.queue
        if (appendToQueue && s.guessRadioMode && s.guessRadioSource === src) {
          const qSeen = new Set(s.queue.map((t) => t.id))
          const uniqueForQ = fresh.filter((t) => !qSeen.has(t.id))
          if (uniqueForQ.length > 0) {
            nextQueue = [...s.queue, ...uniqueForQ]
          }
        }
        return {
          spaces: nextSpaces,
          queue: nextQueue,
          guessMoreLoading: false
        }
      })
      return fresh
    } catch {
      set({ guessMoreLoading: false })
      return []
    }
  },

  startGuessYouLikeRadio: async (startIndex = 0) => {
    const st = get()
    const src = st.activeSource
    const tracks = st.spaces[src]?.exploreFeed?.guessYouLike ?? []
    if (tracks.length === 0) return
    const safeIdx = Math.max(0, Math.min(tracks.length - 1, startIndex))
    guessAutoAppendPlayCount = 0
    guessRadioAdvanceCount = 0
    set({ guessRadioMode: true, guessRadioSource: src })
    await get().playTrackList(tracks, safeIdx, false, false)
    set({ guessRadioMode: true, guessRadioSource: src })
    if (safeIdx >= tracks.length - 3) {
      void get().loadMoreGuessYouLike(true)
    }
  },

  toggleExpandHiddenAlbums: () => {
    const src = get().activeSource
    set((s) => ({
      spaces: {
        ...s.spaces,
        [src]: {
          ...s.spaces[src],
          expandedHiddenAlbums: !s.spaces[src].expandedHiddenAlbums
        }
      }
    }))
  },

  pickAndAddLocalFolder: async () => {
    if (!window.vinylAPI) return false
    try {
      const folders = await window.vinylAPI.pickAndAddLocalFolder()
      if (!folders) return false
      set({ localFolders: folders })
      await get().refreshSource('local')
      return true
    } catch (error) {
      get().showToast(error instanceof Error ? error.message : '添加音乐文件夹失败')
      return false
    }
  },

  removeLocalFolder: async (folderPath: string) => {
    if (!window.vinylAPI) return
    const folders = await window.vinylAPI.removeLocalFolder(folderPath)
    set({ localFolders: folders })
    await get().refreshSource('local')
  },

  rescanLocalFolders: async () => {
    if (!window.vinylAPI) return
    get().showToast('正在增量扫描本地音乐文件夹...')
    const folders = await window.vinylAPI.rescanLocalFolders()
    set({ localFolders: folders })
    await get().refreshSource('local')
    get().showToast('本地曲库扫描完成')
  },

  createLocalPlaylist: async (title: string) => {
    if (!window.vinylAPI) return
    await window.vinylAPI.createLocalPlaylist(title)
    await get().refreshSource('local')
  },

  clearDetailTransitionOrigin: () => set({ detailTransitionOrigin: null }),
  clearPlayerTransitionOrigin: () => set({ playerTransitionOrigin: null }),
  clearShelfReturnOrigin: () => set({ shelfReturnOrigin: null }),
  setShelfScrollLeft: (scrollLeft: number) => {
    const src = get().activeSource
    set((s) => ({
      spaces: {
        ...s.spaces,
        [src]: { ...s.spaces[src], scrollLeft }
      }
    }))
  },

  openAlbum: async (album: Album, origin?: OpenDetailOrigin) => {
    set((s) => {
      const nextStack = pushViewStack(s.viewStack, s.activeView, 'albumDetail')
      return {
        viewStack: nextStack,
        previousView: nextStack[nextStack.length - 1] ?? 'shelf',
        activeView: 'albumDetail',
        selectedAlbum: album,
        selectedAlbumLoading: !album.tracks || album.tracks.length === 0,
        detailPalette: origin?.palette ?? s.detailPalette,
        detailTransitionOrigin: origin?.rect ?? null
      }
    })

    if (!origin?.palette) {
      void extractPaletteFromUrl(album.coverUrl).then((palette) => {
        set({ detailPalette: palette })
      })
    }


    if (window.vinylAPI) {
      // Silently pre-warm Apple Music 1:1 motion cover on SSD so clicking Play starts instantaneously
      if (album.title && album.artist) {
        void window.vinylAPI
          .getMotionCover(album.title, album.artist, {
            source: album.source,
            albumId: album.id,
            coverUrl: album.coverUrl
          })
          .catch(() => {})
      }
      const full = await window.vinylAPI.getAlbumDetail(album.source, album.id, album)
      if (full) {
        set({ selectedAlbum: full, selectedAlbumLoading: false })
        void extractPaletteFromUrl(full.coverUrl).then((palette) => {
          set({ detailPalette: palette })
        })
      } else {
        set({ selectedAlbumLoading: false })
      }
    }
  },

  openPlaylist: async (playlist: Playlist, origin?: OpenDetailOrigin) => {
    set((s) => {
      const nextStack = pushViewStack(s.viewStack, s.activeView, 'playlistDetail')
      return {
        viewStack: nextStack,
        previousView: nextStack[nextStack.length - 1] ?? 'shelf',
        activeView: 'playlistDetail',
        selectedPlaylist: playlist,
        selectedPlaylistTracks: playlist.tracks ?? [],
        selectedPlaylistLoading: !playlist.tracks,
        detailPalette: origin?.palette ?? s.detailPalette,
        detailTransitionOrigin: origin?.rect ?? null
      }
    })

    if (!origin?.palette) {
      void extractPaletteFromUrl(playlist.coverUrl).then((palette) => {
        set({ detailPalette: palette })
      })
    }


    if (window.vinylAPI) {
      const tracks = await window.vinylAPI.getPlaylistTracks(playlist.source, playlist.id)
      set({ selectedPlaylistTracks: tracks, selectedPlaylistLoading: false })
    }
  },

  openArtist: async (
    source: MusicSource,
    artistName: string,
    hintId?: string,
    initialPalette?: PaletteTheme
  ) => {
    const cleanName = artistName.trim()
    if (!cleanName) return
    set((s) => {
      const nextStack = pushViewStack(s.viewStack, s.activeView, 'artistDetail')
      const reuseSameArtist =
        s.selectedArtist &&
        s.selectedArtist.source === source &&
        s.selectedArtist.name === cleanName &&
        (s.selectedArtist.hotTracks.length > 0 || s.selectedArtist.albums.length > 0)
      return {
        viewStack: nextStack,
        previousView: nextStack[nextStack.length - 1] ?? 'shelf',
        activeView: 'artistDetail',
        showLyrics: false,
        selectedArtist: reuseSameArtist
          ? s.selectedArtist
          : {
              id: hintId || `loading-${cleanName}`,
              source,
              name: cleanName,
              bio: '',
              hotTracks: [],
              albums: []
            },
        selectedArtistLoading: !reuseSameArtist,
        artistPalette: reuseSameArtist ? s.artistPalette : (initialPalette ?? s.playerPalette)
      }
    })

    if (!window.vinylAPI) {
      set({ selectedArtistLoading: false })
      return
    }

    try {
      const detail = await window.vinylAPI.getArtistDetail(source, cleanName, hintId)
      if (get().activeView === 'artistDetail' && get().selectedArtist?.name === cleanName) {
        if (detail) {
          set({ selectedArtist: detail, selectedArtistLoading: false })
          if (detail.avatarUrl) {
            void extractPaletteFromUrl(detail.avatarUrl).then((palette) => {
              if (get().selectedArtist?.id === detail.id) {
                set({ artistPalette: palette })
              }
            })
          }
        } else {
          set({ selectedArtistLoading: false })
        }
      }
    } catch {
      set({ selectedArtistLoading: false })
    }
  },

  openPlayerView: () => {
    const currentTrack = get().currentTrack
    if (!currentTrack) {
      get().showToast('先选择一张唱片或曲目开始播放')
      return
    }
    const { activeView, selectedAlbum, detailPalette } = get()
    const detailEl =
      activeView === 'albumDetail' || activeView === 'playlistDetail'
        ? document.querySelector('.detail-sleeve')
        : null
    const rect = detailEl?.getBoundingClientRect()
    const sameAlbumAsPlaying =
      activeView === 'albumDetail' && selectedAlbum?.id === currentTrack.albumId
    set((s) => {
      const nextStack = pushViewStack(s.viewStack, s.activeView, 'player')
      return {
        viewStack: nextStack,
        previousView: nextStack[nextStack.length - 1] ?? 'shelf',
        activeView: 'player',
        // Only reuse detailPalette when viewing the SAME album as the currently playing track!
        playerPalette: sameAlbumAsPlaying && detailEl ? detailPalette : s.playerPalette,
        playerTransitionOrigin:
          sameAlbumAsPlaying && rect
            ? { left: rect.left, top: rect.top, width: rect.width, height: rect.height, mode: 'flat' }
            : activeView === 'shelf' || activeView === 'collage'
              ? { left: 0, top: 0, width: 0, height: 0, mode: 'shelf' }
              : null
      }
    })
  },

  openSearchView: (initialKeyword?: string) => {
    set((s) => {
      const nextStack = pushViewStack(s.viewStack, s.activeView, 'search')
      return {
        viewStack: nextStack,
        previousView: nextStack[nextStack.length - 1] ?? 'shelf',
        activeView: 'search',
        ...(typeof initialKeyword === 'string' ? { searchKeyword: initialKeyword } : {})
      }
    })
    if (typeof initialKeyword === 'string' && initialKeyword.trim()) {
      void get().runSearch(initialKeyword.trim())
    }
  },

  openCollageView: () => {
    set((s) => {
      const nextStack = pushViewStack(s.viewStack, s.activeView, 'collage')
      return {
        viewStack: nextStack,
        previousView: nextStack[nextStack.length - 1] ?? 'shelf',
        activeView: 'collage'
      }
    })
  },

  openCalendarView: () => {
    const st = get()
    tickListeningAccumulator(st.isPlaying, st.currentTrack)
    flushListeningAccumulator(false)
    set((s) => {
      const nextStack = pushViewStack(s.viewStack, s.activeView, 'calendar')
      return {
        viewStack: nextStack,
        previousView: nextStack[nextStack.length - 1] ?? 'shelf',
        activeView: 'calendar'
      }
    })
  },

  goBack: () => {
    const {
      activeView,
      viewStack,
      activeSource,
      selectedAlbum,
      selectedPlaylist,
      currentTrack,
      playbackOriginTab,
      detailPalette,
      playerPalette
    } = get()
    const targetFromStack: ActiveView =
      viewStack.length > 0 ? viewStack[viewStack.length - 1] : 'shelf'
    const nextStack = viewStack.slice(0, -1)
    const nextPrev: ActiveView =
      nextStack.length > 0 ? nextStack[nextStack.length - 1] : 'shelf'

    if (activeView === 'player') {
      const targetView = targetFromStack === 'player' ? 'shelf' : targetFromStack
      const playerSleeve = document.querySelector('.sleeve-flip-scene')
      const rect = playerSleeve?.getBoundingClientRect()
      if (targetView === 'albumDetail' || targetView === 'playlistDetail') {
        const sameAlbum =
          targetView === 'albumDetail' && selectedAlbum?.id === currentTrack?.albumId
        set({
          activeView: targetView,
          viewStack: nextStack,
          previousView: nextPrev,
          showLyrics: false,
          // Only sync detailPalette when returning to the SAME album that is playing!
          ...(sameAlbum ? { detailPalette: playerPalette } : {}),
          detailTransitionOrigin:
            sameAlbum && rect
              ? { left: rect.left, top: rect.top, width: rect.width, height: rect.height, mode: 'flat' }
              : null
        })
      } else if (
        targetView === 'collage' ||
        targetView === 'artistDetail' ||
        targetView === 'search' ||
        targetView === 'calendar'
      ) {
        set({ activeView: targetView, viewStack: nextStack, previousView: nextPrev, showLyrics: false })
      } else {
        // Returning from Player to Home: preserve exact pre-player shelf position, source, and tab!
        set({
          activeView: 'shelf',
          viewStack: [],
          previousView: 'shelf',
          showLyrics: false,
          shelfReturnOrigin: rect
            ? {
                itemId: '',
                rect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
                palette: playerPalette
              }
            : null
        })
      }
    } else if (activeView === 'albumDetail' || activeView === 'playlistDetail') {
      if (
        targetFromStack === 'collage' ||
        targetFromStack === 'search' ||
        targetFromStack === 'calendar' ||
        targetFromStack === 'artistDetail' ||
        targetFromStack === 'player'
      ) {
        set({ activeView: targetFromStack, viewStack: nextStack, previousView: nextPrev })
        return
      }
      const isPl = activeView === 'playlistDetail'
      const itemId = isPl ? selectedPlaylist?.id : selectedAlbum?.id
      const el = document.querySelector('.detail-sleeve')
      const rect = el?.getBoundingClientRect()
      set((s) => {
        const curTab = s.spaces[activeSource].shelfTab
        // Preserve 'explore' / 'colorwheel' so returning from detail lands right back on the originating tab!
        const nextTab: ShelfTab =
          curTab === 'explore' || curTab === 'colorwheel'
            ? curTab
            : isPl
              ? 'playlists'
              : 'albums'
        return {
          activeView: 'shelf',
          viewStack: [],
          previousView: 'shelf',
          spaces: {
            ...s.spaces,
            [activeSource]: {
              ...s.spaces[activeSource],
              shelfTab: nextTab
            }
          },
          shelfReturnOrigin:
            nextTab !== 'explore' &&
            nextTab !== 'colorwheel' &&
            itemId &&
            rect
              ? {
                  itemId,
                  rect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
                  palette: detailPalette
                }
              : null
        }
      })
    }
 else if (activeView === 'artistDetail') {
      const targetView = targetFromStack === 'artistDetail' ? 'shelf' : targetFromStack
      set({
        activeView: targetView,
        viewStack: nextStack,
        previousView: nextPrev
      })
    } else if (activeView === 'search' || activeView === 'collage' || activeView === 'calendar') {
      set({ activeView: 'shelf', viewStack: [], previousView: 'shelf' })
    }
  },

  goToShelf: () => {
    const {
      activeView,
      activeSource,
      selectedAlbum,
      selectedPlaylist,
      detailPalette,
      playerPalette
    } = get()
    if (activeView === 'player') {
      // Returning from Player to Home: keep the exact shelf scroll position & tab from before entering Player!
      const playerSleeve = document.querySelector('.sleeve-flip-scene')
      const rect = playerSleeve?.getBoundingClientRect()
      set({
        activeView: 'shelf',
        previousView: 'shelf',
        viewStack: [],
        showLyrics: false,
        shelfReturnOrigin: rect
          ? {
              itemId: '',
              rect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
              palette: playerPalette
            }
          : null
      })
      return
    }
    if (activeView === 'albumDetail' || activeView === 'playlistDetail') {
      const isPl = activeView === 'playlistDetail'
      const itemId = isPl ? selectedPlaylist?.id : selectedAlbum?.id
      const el = document.querySelector('.detail-sleeve')
      const rect = el?.getBoundingClientRect()
      set((s) => {
        const curTab = s.spaces[activeSource].shelfTab
        const nextTab: ShelfTab =
          curTab === 'explore' || curTab === 'colorwheel'
            ? curTab
            : isPl
              ? 'playlists'
              : 'albums'
        return {
          activeView: 'shelf',
          previousView: 'shelf',
          viewStack: [],
          showLyrics: false,
          spaces: {
            ...s.spaces,
            [activeSource]: {
              ...s.spaces[activeSource],
              shelfTab: nextTab
            }
          },
          shelfReturnOrigin:
            nextTab !== 'explore' &&
            nextTab !== 'colorwheel' &&
            itemId &&
            rect
              ? {
                  itemId,
                  rect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
                  palette: detailPalette
                }
              : null
        }
      })
      return
    }
    set({ activeView: 'shelf', previousView: 'shelf', viewStack: [], showLyrics: false })
  },

  focusFirstAlbumOnShelf: () => {
    set((s) => {
      const curSource = s.activeSource
      return {
        activeView: 'shelf' as ActiveView,
        previousView: 'shelf' as ActiveView,
        viewStack: [],
        showLyrics: false,
        shelfFocusTargetId: null,
        shelfReturnFirstNonce: s.shelfReturnFirstNonce + 1,
        spaces: {
          ...s.spaces,
          [curSource]: {
            ...s.spaces[curSource],
            shelfTab: 'albums' as ShelfTab,
            scrollLeft: 0
          }
        }
      }
    })
  },

  focusPlayingAlbumOnShelf: () => {
    const { currentTrack } = get()
    if (!currentTrack) {
      get().showToast('当前没有正在播放的专辑')
      return
    }
    set((s) => {
      const targetSource = currentTrack.source
      const targetSpace = s.spaces[targetSource]
      const allSpaceAlbums = targetSpace?.shelf
        ? [...targetSpace.shelf.visibleAlbums, ...targetSpace.shelf.hiddenAlbums]
        : []
      const normKey = (str?: string) =>
        (str ?? '')
          .toLowerCase()
          .replace(/[\s\-_·・()（）[\]【】'’"`~!@#$%^&*+=,.;:?/\\|]+/g, '')
      const matchedAlbum =
        allSpaceAlbums.find((a) => a.id === currentTrack.albumId) ??
        allSpaceAlbums.find(
          (a) => normKey(a.title) && normKey(a.title) === normKey(currentTrack.albumTitle)
        ) ??
        null
      const matchedIdx = matchedAlbum
        ? allSpaceAlbums.findIndex((a) => a.id === matchedAlbum.id)
        : -1
      const maxDef = targetSpace?.shelf?.maxDefaultCount ?? 30
      const needsExpand = matchedIdx >= maxDef
      const targetId = matchedAlbum?.id ?? currentTrack.albumId

      return {
        activeSource: targetSource,
        activeView: 'shelf' as ActiveView,
        previousView: 'shelf' as ActiveView,
        viewStack: [],
        showLyrics: false,
        shelfFocusTargetId: targetId,
        shelfFocusNonce: s.shelfFocusNonce + 1,
        spaces: {
          ...s.spaces,
          [targetSource]: {
            ...targetSpace,
            shelfTab: 'albums' as ShelfTab,
            expandedHiddenAlbums: needsExpand ? true : targetSpace.expandedHiddenAlbums,
            scrollLeft: matchedIdx >= 0 ? matchedIdx : targetSpace.scrollLeft
          }
        }
      }
    })
  },

  runSearch: async (keyword: string) => {
    const q = keyword.trim()
    set({ searchKeyword: keyword })
    if (!q || !window.vinylAPI) {
      set({ searchResult: null, searchLoading: false })
      return
    }
    set({ searchLoading: true })
    try {
      const res = await window.vinylAPI.search(get().activeSource, q)
      set({ searchResult: res, searchLoading: false })
    } catch {
      set({ searchLoading: false })
      get().showToast('搜索失败，请稍后重试')
    }
  },

  playInsertedTrack: async (track: Track) => {
    const { queue, queueIndex, playTrackList } = get()
    if (queue.length === 0) {
      await playTrackList([track], 0, false, true)
      return
    }
    const existingIdx = queue.findIndex((t) => t.id === track.id && t.source === track.source)
    if (existingIdx >= 0) {
      await playTrackList(queue, existingIdx, false, true)
      return
    }
    const insertAt = Math.min(queue.length, Math.max(0, queueIndex + 1))
    const nextQueue = [...queue.slice(0, insertAt), track, ...queue.slice(insertAt)]
    await playTrackList(nextQueue, insertAt, false, true)
  },

  playTrackNext: (track: Track) => {
    const { queue, queueIndex, currentTrack, playTrackList, showToast } = get()
    if (queue.length === 0 || !currentTrack) {
      void playTrackList([track], 0, false)
      showToast(`开始播放「${track.title}」`)
      return
    }
    if (currentTrack.id === track.id && currentTrack.source === track.source) {
      showToast(`正在播放「${track.title}」`)
      return
    }
    const existingIdx = queue.findIndex((t) => t.id === track.id && t.source === track.source)
    let nextQueue = [...queue]
    let nextCurrentIdx = queueIndex
    if (existingIdx >= 0) {
      nextQueue.splice(existingIdx, 1)
      if (existingIdx < nextCurrentIdx) {
        nextCurrentIdx = Math.max(0, nextCurrentIdx - 1)
      }
    }
    const insertAt = Math.min(nextQueue.length, Math.max(0, nextCurrentIdx + 1))
    nextQueue.splice(insertAt, 0, track)
    set({ queue: nextQueue, queueIndex: nextCurrentIdx })
    persistPlaybackSession(get(), false)
    showToast(`已设为下一首播放：「${track.title}」`)
  },

  addTrackToQueue: (track: Track) => {
    const { queue, currentTrack, playTrackList, showToast } = get()
    if (queue.length === 0 || !currentTrack) {
      void playTrackList([track], 0, false)
      showToast(`已添加到播放队列并开始播放：「${track.title}」`)
      return
    }
    const exists = queue.some((t) => t.id === track.id && t.source === track.source)
    if (exists) {
      showToast(`「${track.title}」已在播放队列中`)
      return
    }
    const nextQueue = [...queue, track]
    set({ queue: nextQueue })
    persistPlaybackSession(get(), false)
    showToast(`已添加到播放队列：「${track.title}」`)
  },

  removeQueueIndex: (idx: number) => {
    const { queue, queueIndex, isPlaying, playTrackList, showToast } = get()
    if (idx < 0 || idx >= queue.length) return
    const removed = queue[idx]
    const nextQueue = queue.filter((_, i) => i !== idx)
    if (nextQueue.length === 0) {
      audioEngine?.pause()
      set({ queue: [], queueIndex: -1, isPlaying: false })
      persistPlaybackSession(get(), false)
      showToast(`已移出队列：「${removed.title}」`)
      return
    }
    if (idx === queueIndex) {
      const nextIdx = Math.min(idx, nextQueue.length - 1)
      if (isPlaying) {
        void playTrackList(nextQueue, nextIdx, false)
      } else {
        set({ queue: nextQueue, queueIndex: nextIdx, currentTrack: nextQueue[nextIdx] })
        persistPlaybackSession(get(), false)
      }
      showToast(`已移出队列：「${removed.title}」`)
      return
    }
    const nextCurrentIdx = idx < queueIndex ? Math.max(0, queueIndex - 1) : queueIndex
    set({ queue: nextQueue, queueIndex: nextCurrentIdx })
    persistPlaybackSession(get(), false)
    showToast(`已移出队列：「${removed.title}」`)
  },

  clearQueue: () => {
    const { queue, showToast } = get()
    if (queue.length === 0) return
    audioEngine?.pause()
    set({ queue: [], queueIndex: -1, isPlaying: false })
    persistPlaybackSession(get(), false)
    showToast('已清空播放队列')
  },

  playTrackList: async (
    tracks: Track[],
    startIndex = 0,
    openPlayer = true,
    preserveCrossAlbumHop = false,
    transitionOpts?: { crossfadeSec?: number; suppressNeedleSfx?: boolean }
  ) => {
    if (tracks.length === 0) return
    if (autoSkipTimer) {
      clearTimeout(autoSkipTimer)
      autoSkipTimer = null
    }
    restoredAudioPending = false
    const idx = Math.max(0, Math.min(tracks.length - 1, startIndex))
    const track = tracks[idx]

    const curView = get().activeView
    const fromDetail = openPlayer && (curView === 'albumDetail' || curView === 'playlistDetail')
    const detailEl = fromDetail ? document.querySelector('.detail-sleeve') : null
    const detailRect = detailEl?.getBoundingClientRect()

    const nextOriginTab: ShelfTab | null =
      curView === 'playlistDetail'
        ? 'playlists'
        : curView === 'albumDetail' || curView === 'collage'
          ? 'albums'
          : null

    const cachedLyrics = rendererLyricsCache.get(lyricsCacheKey(track))
    const savedLyricOffset = loadTrackLyricOffset(track)
    const crossfadeSec = transitionOpts?.crossfadeSec ?? 0
    // Halt outgoing audio immediately unless we are keeping it alive for overlapping crossfade
    audioEngine?.stopForTrackSwitch(crossfadeSec > 0.15)

    set((s) => {
      const nextStack = openPlayer
        ? pushViewStack(s.viewStack, s.activeView, 'player')
        : s.viewStack
      return {
        queue: tracks,
        queueIndex: idx,
        currentTrack: track,
        crossAlbumHop: preserveCrossAlbumHop ? s.crossAlbumHop : false,
        crossAlbumVisitedIds: preserveCrossAlbumHop ? s.crossAlbumVisitedIds : [],
        guessRadioMode: preserveCrossAlbumHop ? s.guessRadioMode : false,
        guessRadioSource: preserveCrossAlbumHop ? s.guessRadioSource : null,
        playbackOriginTab: nextOriginTab ?? s.playbackOriginTab,
        currentTime: 0,
        duration: track.duration || 0,
        streamOffsetSec: 0,
        lyricOffsetSec: savedLyricOffset,
        lyrics: cachedLyrics ?? [],
        streamNotice: null,
        showLyrics: false,
        playerPalette: fromDetail ? s.detailPalette : s.playerPalette,
        playerTransitionOrigin: detailRect
          ? {
              left: detailRect.left,
              top: detailRect.top,
              width: detailRect.width,
              height: detailRect.height,
              mode: 'flat'
            }
          : null,
        viewStack: nextStack,
        previousView: nextStack[nextStack.length - 1] ?? 'shelf',
        activeView: openPlayer ? 'player' : s.activeView
      }
    })

    if (get().settings.lastSource !== track.source) {
      void get().updateSettings({ lastSource: track.source })
    }

    // Extract dynamic palette for turntable backdrop + tinted vinyl
    void extractPaletteFromUrl(track.coverUrl).then((palette) => {
      set({ playerPalette: palette })
      syncMiniSnapshot(get(), true)
    })

    // Resolve native Apple Music 1:1 animated cover STRICTLY for the currently playing album (fallback: static)
    const nextAlbumKey = `${track.source}::${track.albumId}`
    if (get().currentMotionCoverAlbumKey !== nextAlbumKey) {
      set({ currentMotionCoverAlbumKey: nextAlbumKey, currentMotionCoverUrl: null })
      if (window.vinylAPI && track.albumTitle) {
        void window.vinylAPI
          .getMotionCover(track.albumTitle, track.artist, {
            source: track.source,
            albumId: track.albumId,
            trackId: track.id,
            trackTitle: track.title,
            coverUrl: track.coverUrl
          })
          .then((motionUrl) => {
            const cur = get().currentTrack
            if (cur && `${cur.source}::${cur.albumId}` === nextAlbumKey) {
              set({ currentMotionCoverUrl: motionUrl })
            }
          })
          .catch(() => {})

        // Silently pre-warm the next track's album (if different) so track-to-track transitions start in <30ms
        const q = get().queue
        const qIdx = get().queueIndex
        const nextTrack = q[qIdx + 1]
        if (
          nextTrack &&
          nextTrack.albumTitle &&
          `${nextTrack.source}::${nextTrack.albumId}` !== nextAlbumKey
        ) {
          void window.vinylAPI
            .getMotionCover(nextTrack.albumTitle, nextTrack.artist, {
              source: nextTrack.source,
              albumId: nextTrack.albumId,
              trackId: nextTrack.id,
              trackTitle: nextTrack.title,
              coverUrl: nextTrack.coverUrl
            })
            .catch(() => {})
        }
      }
    }

    // 2-stage instant lyrics: show base/cached lyrics immediately, enrich online translation in background, & prefetch neighbors!
    if (window.vinylAPI) {
      if (!cachedLyrics) {
        void window.vinylAPI.getLyrics(track, true).then((fastRes) => {
          if (fastRes?.lines && fastRes.lines.length > 0) {
            putLyricsCache(track, fastRes.lines)
            if (get().currentTrack?.id === track.id) {
              set({ lyrics: fastRes.lines })
              syncDesktopLyricsSnapshot(get(), true)
            }
            const hasTranslations = fastRes.lines.some((l) => Boolean(l.translation?.trim()))
            if (!hasTranslations) {
              void window.vinylAPI.getLyrics(track, false).then((fullRes) => {
                if (fullRes?.lines && fullRes.lines.length > 0) {
                  putLyricsCache(track, fullRes.lines)
                  if (get().currentTrack?.id === track.id) {
                    set({ lyrics: fullRes.lines })
                    syncDesktopLyricsSnapshot(get(), true)
                  }
                }
              })
            }
          }
        })
      }
      prefetchNeighborLyrics(tracks, idx)
    }

    try {
      const quality = get().settings.audioQuality
      const resolution = await window.vinylAPI.resolveStream(track, quality)
      if (get().currentTrack?.id !== track.id) return
      set({
        actualQuality: resolution.actualQuality,
        streamNotice: resolution.notice ?? null,
        streamOffsetSec: resolution.previewStartSec ?? 0
      })
      if (resolution.notice) {
        get().showToast(resolution.notice)
      }
      try {
        await audioEngine?.loadAndPlay(track, resolution.url, transitionOpts)
      } catch {
        // If Apple MusicKit DRM playback failed (e.g. no active subscription / offline CDM), fall back smoothly
        if (resolution.url === 'apple-musickit://play') {
          const fallback = await window.vinylAPI.resolveStream(track, quality, true)
          if (get().currentTrack?.id !== track.id) return
          set({
            actualQuality: fallback.actualQuality,
            streamNotice: fallback.notice ?? null,
            streamOffsetSec: fallback.previewStartSec ?? 0
          })
          if (fallback.notice) {
            get().showToast(fallback.notice)
          }
          if (!fallback.url) {
            throw new Error(fallback.notice || 'Apple Music 播放失败，请确认订阅有效')
          }
          await audioEngine?.loadAndPlay(track, fallback.url, transitionOpts)
        } else if (resolution.actualQuality !== 'standard' && track.source !== 'local') {
          // If higher-tier codec fails to decode in Chromium, retry once on standard quality
          const fallback = await window.vinylAPI.resolveStream(track, 'standard')
          if (get().currentTrack?.id !== track.id) return
          set({
            actualQuality: fallback.actualQuality,
            streamNotice: fallback.notice ?? null,
            streamOffsetSec: fallback.previewStartSec ?? 0
          })
          await audioEngine?.loadAndPlay(track, fallback.url, transitionOpts)
        } else {
          throw new Error('该曲目音频流暂无法播放或受版权/VIP权限限制')
        }
      }
      // Playback succeeded — reset auto-skip guard & persist session immediately
      consecutiveAutoSkips = 0
      lastSkipDirection = 1
      syncMiniSnapshot(get(), true)
      persistPlaybackSession(get(), true)
    } catch (err) {
      if (get().currentTrack?.id !== track.id) return
      set({ isPlaying: false })
      const rawMsg = cleanErrorMessage(err instanceof Error ? err.message : '播放失败')
      const state = get()
      const maxSkips = Math.min(state.queue.length - 1, 8)

      if (state.crossAlbumHop && consecutiveAutoSkips < 8) {
        consecutiveAutoSkips += 1
        get().showToast(`「${track.title}」暂无法播放，自动切换下一张随机专辑`)
        autoSkipTimer = setTimeout(() => {
          autoSkipTimer = null
          const latest = get()
          if (latest.currentTrack?.id === track.id && latest.crossAlbumHop) {
            void latest.playNextRandomAlbumTrack(false)
          }
        }, 280)
      } else if (state.queue.length > 1 && consecutiveAutoSkips < maxSkips) {
        consecutiveAutoSkips += 1
        get().showToast(`「${track.title}」暂无法播放，已自动跳过`)
        const dir = lastSkipDirection
        let nextIdx: number
        if (state.shuffle) {
          do {
            nextIdx = Math.floor(Math.random() * state.queue.length)
          } while (nextIdx === idx)
        } else {
          nextIdx = (idx + dir + state.queue.length) % state.queue.length
        }
        autoSkipTimer = setTimeout(() => {
          autoSkipTimer = null
          const latest = get()
          if (latest.currentTrack?.id === track.id && latest.queue.length > 1) {
            void latest.playTrackList(latest.queue, nextIdx, false)
          }
        }, 260)
      } else {
        consecutiveAutoSkips = 0
        const friendly = rawMsg.includes('no supported source')
          ? '该曲目音频流暂不可用或受平台权限限制'
          : state.queue.length > 1
            ? '队列中连续多首歌曲暂无可播放音源，已停止跳过'
            : rawMsg
        get().showToast(friendly)
      }
    }
  },

  togglePlayPause: async () => {
    const { currentTrack, isPlaying, currentTime, queue, queueIndex, crossAlbumHop } = get()
    if (!currentTrack) return
    if (isPlaying) {
      audioEngine?.pause()
      persistPlaybackSession(get(), true)
    } else if (restoredAudioPending) {
      const resumeAt = currentTime
      restoredAudioPending = false
      await get().playTrackList(queue, queueIndex, false, crossAlbumHop)
      if (resumeAt > 1 && get().currentTrack?.id === currentTrack.id) {
        audioEngine?.seek(resumeAt)
        set({ currentTime: resumeAt })
      }
    } else {
      try {
        await audioEngine?.play()
      } catch {
        const resumeAt = currentTime
        await get().playTrackList(queue, queueIndex, false, crossAlbumHop)
        if (resumeAt > 1 && get().currentTrack?.id === currentTrack.id) {
          audioEngine?.seek(resumeAt)
          set({ currentTime: resumeAt })
        }
      }
    }
  },

  startCrossAlbumHop: async (album: Album, providedTracks?: Track[], openPlayer?: boolean) => {
    let albumTracks = providedTracks && providedTracks.length > 0 ? providedTracks : album.tracks ?? []
    if (albumTracks.length === 0 && window.vinylAPI) {
      const full = await window.vinylAPI.getAlbumDetail(album.source, album.id, album)
      albumTracks = full?.tracks ?? []
    }
    if (albumTracks.length === 0) {
      get().showToast('该专辑暂无可播放曲目')
      return
    }
    const chosen = albumTracks[Math.floor(Math.random() * albumTracks.length)]
    set({
      crossAlbumHop: true,
      crossAlbumVisitedIds: [album.id],
      shuffle: false
    })
    get().showToast('已开启跨专辑随机漫游：每张专辑播 1 首后自动换碟')
    const shouldOpenPlayer = openPlayer ?? (get().settings.detailPlayAutoOpenPlayer !== false)
    await get().playTrackList([chosen], 0, shouldOpenPlayer, true)
  },

  playNextRandomAlbumTrack: async (openPlayer = false, direction: 'next' | 'prev' = 'next') => {
    const state = get()
    const shelf = state.spaces[state.activeSource]?.shelf
    const allAlbums = shelf ? [...shelf.visibleAlbums, ...shelf.hiddenAlbums] : []
    if (allAlbums.length === 0) {
      set({ crossAlbumHop: false })
      return
    }

    const currentAlbumId = state.currentTrack?.albumId
    let visited = new Set(state.crossAlbumVisitedIds)
    let candidates = allAlbums.filter((a) => !visited.has(a.id))
    if (candidates.length === 0) {
      visited = new Set(currentAlbumId ? [currentAlbumId] : [])
      candidates = allAlbums.filter((a) => !visited.has(a.id))
      if (candidates.length === 0) candidates = allAlbums
    }

    const tried = new Set<string>()
    const maxAttempts = Math.min(8, candidates.length)
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const remaining = candidates.filter((a) => !tried.has(a.id))
      if (remaining.length === 0) break
      const nextAlbum = remaining[Math.floor(Math.random() * remaining.length)]
      tried.add(nextAlbum.id)

      let albumTracks = nextAlbum.tracks ?? []
      if (albumTracks.length === 0 && window.vinylAPI) {
        try {
          const full = await window.vinylAPI.getAlbumDetail(nextAlbum.source, nextAlbum.id, nextAlbum)
          albumTracks = full?.tracks ?? []
        } catch {
          albumTracks = []
        }
      }
      if (albumTracks.length === 0) continue

      const chosen = albumTracks[Math.floor(Math.random() * albumTracks.length)]
      visited.add(nextAlbum.id)
      set({ crossAlbumVisitedIds: Array.from(visited) })

      // Preserve cross-album playback history inside `queue` so users can freely skip
      // backward (`playPrev`) and forward (`playNext`) across hopped albums!
      const curQueue = get().queue
      if (direction === 'prev') {
        const nextQueue = [chosen, ...curQueue].slice(0, 100)
        await get().playTrackList(nextQueue, 0, openPlayer, true)
      } else {
        const rawQueue = [...curQueue, chosen]
        const nextQueue = rawQueue.length > 100 ? rawQueue.slice(rawQueue.length - 100) : rawQueue
        await get().playTrackList(nextQueue, nextQueue.length - 1, openPlayer, true)
      }
      return
    }

    get().showToast(
      direction === 'prev' ? '暂未找到上一张可播放的随机专辑' : '暂未找到下一张可播放的随机专辑'
    )
  },

  playNext: async (isManualSkip = true) => {
    const {
      queue,
      queueIndex,
      shuffle,
      repeatMode,
      crossAlbumHop,
      guessRadioMode,
      playbackOriginTab,
      settings
    } = get()
    if (crossAlbumHop && repeatMode !== 'one') {
      lastSkipDirection = 1
      // If user previously stepped backward via playPrev, advance forward through existing hop history first
      if (queueIndex >= 0 && queueIndex + 1 < queue.length) {
        await get().playTrackList(queue, queueIndex + 1, false, true)
        return
      }
      await get().playNextRandomAlbumTrack(false, 'next')
      return
    }
    if (queue.length === 0) return
    let activeQueue = queue
    let nextIdx: number
    if (shuffle && activeQueue.length > 1) {
      do {
        nextIdx = Math.floor(Math.random() * activeQueue.length)
      } while (nextIdx === queueIndex)
    } else {
      nextIdx = queueIndex + 1
      if (nextIdx >= activeQueue.length) {
        if (guessRadioMode) {
          await get().loadMoreGuessYouLike(true)
          activeQueue = get().queue
        }
        if (nextIdx >= activeQueue.length) {
          if (repeatMode === 'all') nextIdx = 0
          else {
            audioEngine?.pause()
            return
          }
        }
      }
    }
    lastSkipDirection = 1

    // Side A -> Side B Vinyl Flip Ceremony when advancing naturally or manually across midpoint of an LP
    if (
      settings.abSideFlipEnabled !== false &&
      isSideAToSideBTransition(activeQueue, queueIndex, nextIdx, playbackOriginTab, shuffle)
    ) {
      if (sideFlipTimer) clearTimeout(sideFlipTimer)
      audioEngine?.pause()
      audioEngine?.playVinylFlipSfx()
      set({ isFlippingSide: true, flipTargetSide: 'B' })
      get().showToast('Side A 播放完毕 · 正在翻转黑胶至 Side B')
      await new Promise<void>((resolve) => {
        sideFlipTimer = setTimeout(() => {
          sideFlipTimer = null
          resolve()
        }, 900)
      })
      set({ isFlippingSide: false, flipTargetSide: null })
      await get().playTrackList(activeQueue, nextIdx, false, guessRadioMode, {
        crossfadeSec: 0
      })
      return
    }

    const dsp = settings.audioDsp ?? DEFAULT_AUDIO_DSP
    const isSeqAlbum =
      isUniformAlbumQueue(activeQueue) && !shuffle && !crossAlbumHop && !guessRadioMode
    const crossfadeSec = resolveCrossfadeDurationSec({
      dsp,
      isSequentialAlbum: isSeqAlbum,
      isManualSkip
    })

    await get().playTrackList(activeQueue, nextIdx, false, guessRadioMode, {
      crossfadeSec
    })
    if (guessRadioMode) {
      guessRadioAdvanceCount += 1
      if (guessRadioAdvanceCount >= 3 || nextIdx >= activeQueue.length - 4) {
        guessRadioAdvanceCount = 0
        void get().loadMoreGuessYouLike(true)
      }
    }
  },

  playPrev: async () => {
    const { queue, queueIndex, currentTime, guessRadioMode, crossAlbumHop } = get()
    if (queue.length === 0) return
    if (currentTime > 4) {
      get().seekTo(0)
      return
    }
    lastSkipDirection = -1
    if (crossAlbumHop) {
      if (queueIndex > 0) {
        await get().playTrackList(queue, queueIndex - 1, false, true)
      } else {
        await get().playNextRandomAlbumTrack(false, 'prev')
      }
      return
    }
    const prevIdx = (queueIndex - 1 + queue.length) % queue.length
    await get().playTrackList(queue, prevIdx, false, guessRadioMode)
  },

  seekTo: (timeSec: number) => {
    if (!restoredAudioPending) {
      audioEngine?.seek(timeSec)
    }
    set({ currentTime: timeSec })
    const st = get()
    syncMiniSnapshot(st, true)
    persistPlaybackSession(st, true)
  },

  setVolume: (vol: number) => {
    const clamped = Math.max(0, Math.min(1, vol))
    audioEngine?.setVolume(clamped)
    set({ volume: clamped })
    persistPlaybackSession(get(), true)
  },

  toggleShuffle: () => {
    set((s) => ({ shuffle: !s.shuffle }))
    persistPlaybackSession(get(), true)
  },

  cycleRepeatMode: () => {
    const order: RepeatMode[] = ['all', 'one', 'off']
    set((s) => ({ repeatMode: order[(order.indexOf(s.repeatMode) + 1) % order.length] }))
    persistPlaybackSession(get(), true)
  },

  adjustLyricOffset: (deltaSec: number) => {
    const { currentTrack, lyricOffsetSec } = get()
    const next = Math.max(-15, Math.min(15, Math.round((lyricOffsetSec + deltaSec) * 100) / 100))
    set({ lyricOffsetSec: next })
    saveTrackLyricOffset(currentTrack, next)
    syncDesktopLyricsSnapshot(get(), true)
  },

  resetLyricOffset: () => {
    const { currentTrack } = get()
    set({ lyricOffsetSec: 0 })
    saveTrackLyricOffset(currentTrack, 0)
    syncDesktopLyricsSnapshot(get(), true)
  },

  cyclePlaybackMode: () => {
    set((s) => {
      if (s.shuffle) {
        return { shuffle: false, repeatMode: 'all' }
      }
      if (s.repeatMode === 'all') {
        return { shuffle: false, repeatMode: 'one' }
      }
      if (s.repeatMode === 'one') {
        return { shuffle: true, repeatMode: 'all' }
      }
      return { shuffle: false, repeatMode: 'all' }
    })
    persistPlaybackSession(get(), true)
  },

  toggleLikeTrack: async (track: Track) => {
    if (!window.vinylAPI) return
    const prevLiked = Boolean(track.liked)
    const targetLiked = !prevLiked

    const applyLikedState = (likedVal: boolean) => {
      set((s) => ({
        selectedAlbum: s.selectedAlbum
          ? {
              ...s.selectedAlbum,
              tracks: s.selectedAlbum.tracks?.map((t) =>
                t.id === track.id && t.source === track.source ? { ...t, liked: likedVal } : t
              )
            }
          : null,
        selectedPlaylistTracks: s.selectedPlaylistTracks.map((t) =>
          t.id === track.id && t.source === track.source ? { ...t, liked: likedVal } : t
        ),
        selectedArtist: s.selectedArtist
          ? {
              ...s.selectedArtist,
              hotTracks: s.selectedArtist.hotTracks.map((t) =>
                t.id === track.id && t.source === track.source ? { ...t, liked: likedVal } : t
              )
            }
          : null,
        queue: s.queue.map((t) =>
          t.id === track.id && t.source === track.source ? { ...t, liked: likedVal } : t
        ),
        currentTrack:
          s.currentTrack?.id === track.id && s.currentTrack?.source === track.source
            ? { ...s.currentTrack, liked: likedVal }
            : s.currentTrack,
        searchResult: s.searchResult
          ? {
              ...s.searchResult,
              tracks: s.searchResult.tracks.map((t) =>
                t.id === track.id && t.source === track.source ? { ...t, liked: likedVal } : t
              )
            }
          : null,
        spaces: (() => {
          const sp = s.spaces[track.source]
          if (!sp?.exploreFeed) return s.spaces
          const patchList = (list: Track[]) =>
            list.map((t) =>
              t.id === track.id && t.source === track.source ? { ...t, liked: likedVal } : t
            )
          return {
            ...s.spaces,
            [track.source]: {
              ...sp,
              exploreFeed: {
                ...sp.exploreFeed,
                guessYouLike: patchList(sp.exploreFeed.guessYouLike),
                daily30: patchList(sp.exploreFeed.daily30),
                top30Days: patchList(sp.exploreFeed.top30Days),
                similarTracks: patchList(sp.exploreFeed.similarTracks)
              }
            }
          }
        })()
      }))
    }

    // Optimistic UI update for snappy feedback
    applyLikedState(targetLiked)

    try {
      const res = await window.vinylAPI.toggleLikeTrack(track, targetLiked)
      if (!res.ok) {
        applyLikedState(prevLiked)
        get().showToast(res.message || '同步收藏失败，请检查账号登录状态')
        return
      }
      applyLikedState(res.liked)
      if (res.message) get().showToast(res.message)
    } catch {
      applyLikedState(prevLiked)
      get().showToast('同步收藏失败，请稍后重试')
    }
  },

  toggleFavoriteTrack: async (track: Track) => {
    if (!window.vinylAPI) return
    const prevFav = Boolean(track.favorited)
    const targetFav = !prevFav

    const applyFavState = (favVal: boolean) => {
      const patch = (t: Track) =>
        t.id === track.id && t.source === track.source ? { ...t, favorited: favVal } : t
      set((s) => ({
        selectedAlbum: s.selectedAlbum
          ? { ...s.selectedAlbum, tracks: s.selectedAlbum.tracks?.map(patch) }
          : null,
        selectedPlaylistTracks: s.selectedPlaylistTracks.map(patch),
        selectedArtist: s.selectedArtist
          ? { ...s.selectedArtist, hotTracks: s.selectedArtist.hotTracks.map(patch) }
          : null,
        queue: s.queue.map(patch),
        currentTrack:
          s.currentTrack?.id === track.id && s.currentTrack?.source === track.source
            ? { ...s.currentTrack, favorited: favVal }
            : s.currentTrack,
        searchResult: s.searchResult
          ? { ...s.searchResult, tracks: s.searchResult.tracks.map(patch) }
          : null,
        spaces: (() => {
          const sp = s.spaces[track.source]
          if (!sp?.exploreFeed) return s.spaces
          return {
            ...s.spaces,
            [track.source]: {
              ...sp,
              exploreFeed: {
                ...sp.exploreFeed,
                guessYouLike: sp.exploreFeed.guessYouLike.map(patch),
                daily30: sp.exploreFeed.daily30.map(patch),
                top30Days: sp.exploreFeed.top30Days.map(patch),
                similarTracks: sp.exploreFeed.similarTracks.map(patch)
              }
            }
          }
        })()
      }))
    }

    applyFavState(targetFav)
    try {
      const res = await window.vinylAPI.toggleFavoriteTrack(track, targetFav)
      if (!res.ok) {
        applyFavState(prevFav)
        get().showToast(res.message || '同步喜爱失败，请检查账号登录状态')
        return
      }
      applyFavState(res.favorited)
      if (res.message) get().showToast(res.message)
    } catch {
      applyFavState(prevFav)
      get().showToast('同步喜爱失败，请稍后重试')
    }
  },

  toggleCollectAlbum: async (album: Album) => {
    if (!window.vinylAPI) return
    const prevCollected = Boolean(album.isExplicitlyCollected)
    const targetCollected = !prevCollected

    const applyCollected = (val: boolean) => {
      set((s) => ({
        selectedAlbum:
          s.selectedAlbum && s.selectedAlbum.id === album.id && s.selectedAlbum.source === album.source
            ? { ...s.selectedAlbum, isExplicitlyCollected: val }
            : s.selectedAlbum
      }))
    }

    applyCollected(targetCollected)
    try {
      const res = await window.vinylAPI.toggleCollectAlbum(album, targetCollected)
      if (!res.ok) {
        applyCollected(prevCollected)
        get().showToast(res.message || '收藏专辑同步失败')
        return
      }
      applyCollected(res.collected)
      if (res.message) get().showToast(res.message)
    } catch {
      applyCollected(prevCollected)
      get().showToast('收藏专辑同步失败，请稍后重试')
    }
  },

  openPlaylistPicker: (track: Track) => {
    set({ playlistPickerTrack: track })
    if (!window.vinylAPI) return
    const sp = get().spaces[track.source]
    // Ensure playlists for the track's source are fresh & populated
    if (!sp || sp.playlists.length === 0) {
      void window.vinylAPI
        .getPlaylists(track.source)
        .then((playlists) => {
          set((s) => ({
            spaces: {
              ...s.spaces,
              [track.source]: {
                ...s.spaces[track.source],
                playlists
              }
            }
          }))
        })
        .catch(() => {})
    }
  },

  closePlaylistPicker: () => {
    set({ playlistPickerTrack: null })
  },

  addTrackToPlaylist: async (playlist: Playlist, track: Track): Promise<PlaylistMutationResult> => {
    if (!window.vinylAPI) {
      return { ok: false, synced: false, message: '接口未就绪' }
    }
    try {
      const res = await window.vinylAPI.addTrackToPlaylist(playlist, track)
      if (!res.ok) {
        get().showToast(res.message || '添加到歌单失败')
        return res
      }
      // Update playlist count locally when newly added
      if (!res.alreadyExists) {
        set((s) => {
          const sp = s.spaces[playlist.source]
          if (!sp) return {}
          return {
            spaces: {
              ...s.spaces,
              [playlist.source]: {
                ...sp,
                playlists: sp.playlists.map((p) =>
                  p.id === playlist.id ? { ...p, trackCount: p.trackCount + 1 } : p
                )
              }
            }
          }
        })
      }
      // If added to the "Liked" playlist, also reflect liked state immediately on UI
      if (playlist.isLikedPlaylist) {
        set((s) => ({
          currentTrack:
            s.currentTrack?.id === track.id && s.currentTrack?.source === track.source
              ? { ...s.currentTrack, liked: true }
              : s.currentTrack,
          queue: s.queue.map((t) =>
            t.id === track.id && t.source === track.source ? { ...t, liked: true } : t
          )
        }))
      }
      if (res.message) get().showToast(res.message)
      return res
    } catch {
      const errRes: PlaylistMutationResult = {
        ok: false,
        synced: false,
        message: '添加到歌单失败，请稍后重试'
      }
      get().showToast(errRes.message!)
      return errRes
    }
  },

  createPlaylistForSource: async (
    source: MusicSource,
    title: string,
    trackToAdd?: Track | null
  ): Promise<CreatePlaylistResult> => {
    if (!window.vinylAPI) {
      return { ok: false, message: '接口未就绪' }
    }
    try {
      const res = await window.vinylAPI.createPlaylist(source, title)
      if (!res.ok) {
        get().showToast(res.message || '创建歌单失败')
        return res
      }
      let created = res.playlist
      // Refresh source playlists so new playlist is persisted in store
      const refreshed = await window.vinylAPI.getPlaylists(source).catch(() => null)
      if (refreshed && refreshed.length > 0) {
        set((s) => ({
          spaces: {
            ...s.spaces,
            [source]: {
              ...s.spaces[source],
              playlists: refreshed
            }
          }
        }))
        if (!created) {
          created = refreshed.find((p) => p.title === title.trim() && !p.isLikedPlaylist)
        }
      } else if (created) {
        set((s) => {
          const sp = s.spaces[source]
          return {
            spaces: {
              ...s.spaces,
              [source]: {
                ...sp,
                playlists: [created!, ...sp.playlists.filter((p) => p.id !== created!.id)]
              }
            }
          }
        })
      }

      if (trackToAdd && created) {
        const addRes = await get().addTrackToPlaylist(created, trackToAdd)
        if (addRes.ok) {
          return {
            ok: true,
            playlist: created,
            message: `已创建歌单「${created.title}」并加入歌曲`
          }
        }
      } else if (res.message) {
        get().showToast(res.message)
      }
      return { ok: true, playlist: created, message: res.message }
    } catch {
      const errRes: CreatePlaylistResult = { ok: false, message: '创建歌单失败，请稍后重试' }
      get().showToast(errRes.message!)
      return errRes
    }
  },

  setVinylMaterial: async (vinylMaterial: VinylMaterial) => {
    await get().updateSettings({ vinylMaterial })
    syncMiniSnapshot(get(), true)
  },

  setDeckStyle: async (deckStyle: TurntableDeckStyle) => {
    await get().updateSettings({ deckStyle })
  },

  setAbSideFlipEnabled: async (abSideFlipEnabled: boolean) => {
    await get().updateSettings({ abSideFlipEnabled })
  },

  triggerManualSideFlip: async () => {
    const { queue, queueIndex, playbackOriginTab, shuffle, isFlippingSide } = get()
    if (isFlippingSide) return
    const sideInfo = computeVinylSideInfo(queue, queueIndex, playbackOriginTab, shuffle)
    if (!sideInfo.eligible) {
      get().showToast('当前队列需为 6 首以上的顺序专辑才支持 A/B 面翻面')
      return
    }
    const targetSide: 'A' | 'B' = sideInfo.side === 'A' ? 'B' : 'A'
    const targetIdx = targetSide === 'B' ? sideInfo.splitIndex : 0
    if (sideFlipTimer) clearTimeout(sideFlipTimer)
    audioEngine?.pause()
    audioEngine?.playVinylFlipSfx()
    set({ isFlippingSide: true, flipTargetSide: targetSide })
    get().showToast(`正在翻转黑胶唱片至 Side ${targetSide}`)
    await new Promise<void>((resolve) => {
      sideFlipTimer = setTimeout(() => {
        sideFlipTimer = null
        resolve()
      }, 900)
    })
    set({ isFlippingSide: false, flipTargetSide: null })
    await get().playTrackList(queue, targetIdx, false, false, { crossfadeSec: 0 })
  },

  updateAudioDsp: async (partial: Partial<AudioDspSettings>) => {
    const current = get().settings.audioDsp ?? DEFAULT_AUDIO_DSP
    const next: AudioDspSettings = {
      ...current,
      ...partial,
      eqBands: partial.eqBands ? normalizeEqBands(partial.eqBands) : normalizeEqBands(current.eqBands),
      customEqPresets: partial.customEqPresets ?? current.customEqPresets ?? []
    }
    audioEngine?.updateDspSettings(next)
    await get().updateSettings({ audioDsp: next })
  },

  selectEqPreset: async (presetId: string) => {
    const current = get().settings.audioDsp ?? DEFAULT_AUDIO_DSP
    const builtin = getBuiltinPresetGains(presetId)
    const custom = (current.customEqPresets ?? []).find((p) => p.id === presetId)
    const gains = builtin ?? custom?.gains ?? current.eqBands
    await get().updateAudioDsp({
      eqEnabled: presetId !== 'flat' ? true : current.eqEnabled,
      eqPresetId: presetId,
      eqBands: normalizeEqBands(gains)
    })
  },

  setEqBandGain: async (bandIndex: number, db: number) => {
    const current = get().settings.audioDsp ?? DEFAULT_AUDIO_DSP
    const nextBands = normalizeEqBands(current.eqBands)
    if (bandIndex < 0 || bandIndex >= nextBands.length) return
    nextBands[bandIndex] = clampEqGain(db)
    await get().updateAudioDsp({
      eqEnabled: true,
      eqPresetId: 'custom',
      eqBands: nextBands
    })
  },

  saveCustomEqPreset: async (name: string) => {
    const trimmed = name.trim()
    if (!trimmed) return
    const current = get().settings.audioDsp ?? DEFAULT_AUDIO_DSP
    const id = `custom_${Date.now()}`
    const nextPresets = [
      ...(current.customEqPresets ?? []),
      { id, name: trimmed, gains: normalizeEqBands(current.eqBands) }
    ]
    await get().updateAudioDsp({
      customEqPresets: nextPresets,
      eqPresetId: id
    })
    get().showToast(`已保存自定义均衡器预设「${trimmed}」`)
  },

  deleteCustomEqPreset: async (id: string) => {
    const current = get().settings.audioDsp ?? DEFAULT_AUDIO_DSP
    const nextPresets = (current.customEqPresets ?? []).filter((p) => p.id !== id)
    await get().updateAudioDsp({
      customEqPresets: nextPresets,
      eqPresetId: current.eqPresetId === id ? 'custom' : current.eqPresetId
    })
  },

  refreshAudioOutputDevices: async () => {
    const devices = await VinylAudioEngine.listOutputDevices()
    set({ audioOutputDevices: devices })
  },

  setAudioOutputDevice: async (deviceId: string) => {
    const ok = await audioEngine?.setOutputDevice(deviceId)
    await get().updateAudioDsp({ outputDeviceId: deviceId })
    const label =
      get().audioOutputDevices.find((d) => d.deviceId === deviceId)?.label || '系统默认音频输出'
    get().showToast(ok === false ? '切换输出设备失败，已保留系统默认' : `已切换输出设备：${label}`)
  },

  setSleepTimer: (mode: SleepTimerMode, minutes = 30) => {
    if (sleepTimerInterval) {
      clearInterval(sleepTimerInterval)
      sleepTimerInterval = null
    }
    audioEngine?.setSleepFadeMultiplier(1)

    if (mode === 'off') {
      set({ sleepTimer: { mode: 'off', endsAt: null, remainingSec: 0, label: '' } })
      return
    }
    if (mode === 'end_of_track') {
      set({
        sleepTimer: { mode: 'end_of_track', endsAt: null, remainingSec: 0, label: '播完本曲停止' }
      })
      get().showToast('睡眠定时已设：当前曲目播完后自动抬针暂停')
      return
    }
    if (mode === 'end_of_album') {
      set({
        sleepTimer: { mode: 'end_of_album', endsAt: null, remainingSec: 0, label: '播完本专停止' }
      })
      get().showToast('睡眠定时已设：本张专辑播完后自动抬针暂停')
      return
    }

    const totalSec = Math.max(60, Math.round(minutes * 60))
    const endsAt = Date.now() + totalSec * 1000
    set({
      sleepTimer: {
        mode: 'minutes',
        endsAt,
        remainingSec: totalSec,
        label: `${minutes} 分钟`
      }
    })
    get().showToast(`睡眠定时已启动：${minutes} 分钟后平滑淡出并抬针暂停`)

    sleepTimerInterval = setInterval(() => {
      const st = get()
      if (st.sleepTimer.mode !== 'minutes' || !st.sleepTimer.endsAt) {
        if (sleepTimerInterval) clearInterval(sleepTimerInterval)
        sleepTimerInterval = null
        return
      }
      const rem = Math.max(0, Math.ceil((st.sleepTimer.endsAt - Date.now()) / 1000))
      const factor = computeSleepFadeFactor(rem, 15)
      audioEngine?.setSleepFadeMultiplier(factor)

      if (rem <= 0) {
        if (sleepTimerInterval) clearInterval(sleepTimerInterval)
        sleepTimerInterval = null
        audioEngine?.pause()
        audioEngine?.setSleepFadeMultiplier(1)
        set({ sleepTimer: { mode: 'off', endsAt: null, remainingSec: 0, label: '' } })
        get().showToast('睡眠定时结束，已为你轻抬唱臂暂停')
        return
      }

      set({
        sleepTimer: {
          ...st.sleepTimer,
          remainingSec: rem
        }
      })
    }
, 1000)
  },

  cancelSleepTimer: () => {
    if (sleepTimerInterval) {
      clearInterval(sleepTimerInterval)
      sleepTimerInterval = null
    }
    audioEngine?.setSleepFadeMultiplier(1)
    set({ sleepTimer: { mode: 'off', endsAt: null, remainingSec: 0, label: '' } })
  },

  toggleDesktopLyrics: async () => {
    if (!window.vinylAPI) return
    const open = await window.vinylAPI.toggleDesktopLyrics()
    set({ isDesktopLyricsOpen: open })
    if (open) {
      syncDesktopLyricsSnapshot(get(), true)
    }
  },

  setDesktopLyricsLocked: async (locked: boolean) => {
    if (!window.vinylAPI) return
    const next = await window.vinylAPI.setDesktopLyricsLocked(locked)
    set({ isDesktopLyricsLocked: next })
    get().showToast(
      next
        ? window.vinylAPI.isMac
          ? '已锁定桌面歌词，可从菜单栏解锁'
          : '桌面歌词已锁定鼠标穿透（可从顶栏或托盘解锁）'
        : '已解锁桌面歌词'
    )
  },

  updateDesktopLyricsSettings: async (partial: Partial<DesktopLyricsSettings>) => {
    if (!window.vinylAPI) return
    const saved = await window.vinylAPI.updateDesktopLyricsSettings(partial)
    set((s) => ({
      isDesktopLyricsLocked: Boolean(saved.locked),
      settings: {
        ...s.settings,
        desktopLyrics: saved
      }
    }))
    syncDesktopLyricsSnapshot(get(), true)
  },

  setAudioQuality: async (audioQuality: AudioQuality) => {
    await get().updateSettings({ audioQuality })
    const labels: Record<AudioQuality, string> = {
      standard: '标准音质 (128k)',
      high: '极高音质 (320k)',
      lossless: '无损音质 (FLAC)',
      hires: 'Hi-Res 高解析'
    }
    get().showToast(`已切换偏好音质：${labels[audioQuality]}`)
  },

  previewSettings: (partial: Partial<AppSettings>) => {
    set((s) => ({
      settings: {
        ...s.settings,
        ...partial,
        sfx: { ...s.settings.sfx, ...(partial.sfx ?? {}) },
        hotkeys: { ...s.settings.hotkeys, ...(partial.hotkeys ?? {}) }
      }
    }))
  },

  updateSettings: async (partial: Partial<AppSettings>) => {
    const merged: AppSettings = {
      ...get().settings,
      ...partial,
      sfx: { ...get().settings.sfx, ...(partial.sfx ?? {}) },
      audioDsp: {
        ...(get().settings.audioDsp ?? DEFAULT_AUDIO_DSP),
        ...(partial.audioDsp ?? {})
      },
      desktopLyrics: {
        ...(get().settings.desktopLyrics ?? DEFAULT_DESKTOP_LYRICS),
        ...(partial.desktopLyrics ?? {})
      },
      hotkeys: { ...get().settings.hotkeys, ...(partial.hotkeys ?? {}) }
    }
    audioEngine?.updateSfxSettings(merged.sfx)
    if (merged.audioDsp) {
      audioEngine?.updateDspSettings(merged.audioDsp)
    }
    set({ settings: merged })
    if (!window.vinylAPI) return
    const saved = await window.vinylAPI.saveSettings(partial)
    audioEngine?.updateSfxSettings(saved.sfx)
    if (saved.audioDsp) {
      audioEngine?.updateDspSettings(saved.audioDsp)
    }
    set((s) => ({
      settings: {
        ...saved,
        // Preserve any newer in-flight live slider/color value so async disk write never snaps UI backwards
        buttonMaterialLevel: s.settings.buttonMaterialLevel ?? saved.buttonMaterialLevel,
        buttonMaterial: s.settings.buttonMaterial ?? saved.buttonMaterial,
        glassColorMode: s.settings.glassColorMode ?? saved.glassColorMode,
        glassTintColor: s.settings.glassTintColor ?? saved.glassTintColor,
        themeMode: s.settings.themeMode ?? saved.themeMode
      }
    }))
  },

  toggleLyrics: () => set((s) => ({ showLyrics: !s.showLyrics })),
  toggleLyricTranslation: async () => {
    const next = !get().settings.showLyricTranslation
    await get().updateSettings({ showLyricTranslation: next })
  },
  setShowQueueDrawer: (open: boolean) => set({ showQueueDrawer: open }),
  setShowSettings: (open: boolean) => set({ showSettings: open }),
  openSettingsAtVersion: () =>
    set((s) => ({
      showSettings: true,
      settingsFocusVersionSeq: s.settingsFocusVersionSeq + 1
    })),
  setAvailableUpdate: (check: UpdateCheckResult | null) =>
    set((s) => ({
      availableUpdate: check?.status === 'available' ? check : null,
      updateBannerDismissed:
        check?.status === 'available' &&
        s.availableUpdate?.latestVersion === check.latestVersion
          ? s.updateBannerDismissed
          : false
    })),
  dismissUpdateBanner: () => set({ updateBannerDismissed: true }),
  openSourceHub: (tab?: MusicSource) =>
    set((s) => ({ showSourceHub: true, sourceHubTab: tab ?? s.activeSource })),
  closeSourceHub: () => {
    const wasFirstRun = get().isFirstRunLogin || !get().settings.hasCompletedOnboarding
    set({ showSourceHub: false, authModalSource: null, isFirstRunLogin: false })
    if (wasFirstRun) {
      void get().updateSettings({ hasCompletedOnboarding: true })
    }
  },
  setSourceHubTab: (tab: MusicSource) => set({ sourceHubTab: tab }),
  setAuthModalSource: (source: OnlineSource | null) =>
    set(
      source
        ? { authModalSource: source, showSourceHub: true, sourceHubTab: source }
        : { authModalSource: null, showSourceHub: false }
    ),
  toggleFullscreen: async () => {
    if (!window.vinylAPI || get().isFullscreenTransitioning) return
    set({ isFullscreenTransitioning: true })
    await new Promise((r) => setTimeout(r, 130))
    const next = await window.vinylAPI.toggleFullscreen()
    set({ isFullscreen: next })
    await new Promise((r) => setTimeout(r, 75))
    set({ isFullscreenTransitioning: false })
  }
}))
