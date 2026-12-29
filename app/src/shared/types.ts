export type MusicSource =
  | 'local'
  | 'netease'
  | 'qq'
  | 'kugou'
  | 'kugou_lite'
  | 'spotify'
  | 'qishui'
  | 'bodian'
  | 'apple'
  | 'custom'

export type OnlineSource = Exclude<MusicSource, 'local'>

export const ALL_ONLINE_SOURCES: OnlineSource[] = [
  'qq',
  'netease',
  'kugou',
  'kugou_lite',
  'spotify',
  'qishui',
  'bodian',
  'apple',
  'custom'
]

export type CustomSourceProtocol = 'subsonic' | 'custom-json'

export interface CustomSourceConfig {
  name: string
  protocol: CustomSourceProtocol
  baseUrl: string
  username?: string
  password?: string
  apiKey?: string
  headersJson?: string
}

export type ClockScreensaverVinylMode = 'both' | 'cover' | 'hidden'

export type AudioQuality = 'standard' | 'high' | 'lossless' | 'hires'

export type VinylMaterial =
  | 'tinted'
  | 'splatter'
  | 'classic'
  | 'frosted'
  | 'picture'
  | 'holographic'

export type TurntableDeckStyle = 'none' | 'walnut' | 'aluminum' | 'acrylic'

export type PlayerHardwareMode = 'vinyl' | 'cassette' | 'cd' | 'cinema'

export type SleeveFinish = 'original' | 'foil' | 'vintage' | 'glossy'

export type BackdropStyle =
  | 'liquid'
  | 'prism'
  | 'ripple'
  | 'bokeh'
  | 'obsidian_magma'
  | 'ink_smoke'
  | 'ink_gold'
  | 'caustics'
  | 'aurora_veil'
  | 'eclipse_halo'

export type ClockScreensaverStyle =
  | 'frosted'
  | 'hollow'
  | 'double-hollow'
  | 'editorial'
  | 'neon'
  | 'monolith'
  | 'liquid-chrome'
  | 'brushed-gold'
  | 'aurora-prism'
  | 'frosted-crystal'
  | 'porcelain'
  | 'dot-matrix'

export type DynamicIslandSkin = 'classic' | 'vinyl-peek' | 'ribbon'

export type EqPresetId = 'flat' | 'vinyl_warm' | 'tube' | 'late_night' | 'vocal' | 'live' | 'custom'

export interface CustomEqPreset {
  id: string
  name: string
  gains: number[]
}

export interface AudioDspSettings {
  eqEnabled: boolean
  eqPresetId: string
  eqBands: number[]
  customEqPresets: CustomEqPreset[]
  loudnessNormalization: boolean
  crossfadeEnabled: boolean
  crossfadeDurationSec: number
  crossfadeAlbums: boolean
  outputDeviceId: string
}

export type DesktopLyricsTheme = 'ambient' | 'contrast' | 'warm_gold'

export interface DesktopLyricsSettings {
  fontSize: number
  theme: DesktopLyricsTheme
  showTranslation: boolean
  locked: boolean
}

export type SleepTimerMode = 'off' | 'minutes' | 'end_of_track' | 'end_of_album'

export interface SleepTimerState {
  mode: SleepTimerMode
  endsAt: number | null
  remainingSec: number
  label: string
}

export type ButtonMaterial = 'solid' | 'ceramic' | 'matte' | 'frosted' | 'liquid'
export type ThemeMode = 'dark' | 'light' | 'system'
export type GlassColorMode = 'clear' | 'ambient' | 'tinted'
export type CollageDriftDirection = 'horizontal' | 'vertical'

export type ShelfTab = 'albums' | 'playlists' | 'colorwheel' | 'explore'

export type TrackNoteColor = 'parchment' | 'amber' | 'sky' | 'rose'

export interface TrackNote {
  id: string
  source: MusicSource
  trackId: string
  content: string
  /** Optional playback timestamp in seconds; null means a general whole-track note */
  timestampSec: number | null
  color: TrackNoteColor
  createdAt: number
}

export interface ExploreTasteProfile {
  topArtists: string[]
  topGenres: string[]
  similarArtists: string[]
  summary: string
}

export interface ExploreFeed {
  source: MusicSource
  generatedAt: number
  dateLabel: string
  /** 猜你喜欢 */
  guessYouLike: Track[]
  /** 每日推荐 30 首歌曲 */
  daily30: Track[]
  /** 近 30 天听得最多的歌曲 */
  top30Days: Track[]
  /** 根据听歌类型智能推荐的相近风格/歌手歌曲 */
  similarTracks: Track[]
  /** 根据听歌类型智能推荐的相近风格/歌手歌单 */
  similarPlaylists: Playlist[]
  /** 账号听歌画像 */
  tasteProfile: ExploreTasteProfile
}

export type RepeatMode = 'off' | 'all' | 'one'

export interface Track {
  id: string
  source: MusicSource
  title: string
  artist: string
  albumId: string
  albumTitle: string
  duration: number // seconds
  trackNo?: number
  year?: number
  genre?: string
  language?: string
  coverUrl?: string
  filePath?: string
  lrcPath?: string
  liked?: boolean
  /** Apple Music star Favorite (syncs into "喜爱的歌曲" playlist, distinct from Heart -> Library) */
  favorited?: boolean
  playCount?: number
  availableQualities?: AudioQuality[]
  /** Platform-specific extra metadata (e.g. QQ songmid, Kugou hash) */
  extra?: Record<string, string>
}

export interface Album {
  id: string
  source: MusicSource
  title: string
  artist: string
  coverUrl?: string
  year?: number
  releaseDate?: string
  genre?: string
  trackCount: number
  /** Sum of play counts of collected/liked tracks in this album */
  totalPlayCount: number
  /** Number of liked/collected tracks in this album */
  collectedTrackCount: number
  /** Whether explicitly collected by user (not given artificial sort priority) */
  isExplicitlyCollected?: boolean
  /** Optional pre-loaded tracks (e.g. local or aggregated from liked songs) */
  tracks?: Track[]
  extra?: Record<string, string>
}

export interface Playlist {
  id: string
  source: MusicSource
  title: string
  creator?: string
  description?: string
  coverUrl?: string
  trackCount: number
  isLikedPlaylist?: boolean
  canEdit?: boolean
  tracks?: Track[]
  extra?: Record<string, string>
}

export interface PlaylistMutationResult {
  ok: boolean
  synced: boolean
  alreadyExists?: boolean
  message?: string
}

export interface CreatePlaylistResult {
  ok: boolean
  playlist?: Playlist
  message?: string
}

export interface ArtistDetail {
  id: string
  source: MusicSource
  name: string
  avatarUrl?: string
  bio: string
  hotTracks: Track[]
  albums: Album[]
}

export interface AlbumShelfResult {
  source: MusicSource
  visibleAlbums: Album[]
  hiddenAlbums: Album[]
  totalCount: number
  maxDefaultCount: number
}

export interface ArtistSummary {
  id: string
  source: MusicSource
  name: string
  avatarUrl?: string
  albumCount?: number
  trackCount?: number
}

export interface SearchResult {
  source: MusicSource
  keyword: string
  albums: Album[]
  tracks: Track[]
  artists?: ArtistSummary[]
  playlists?: Playlist[]
}

export interface StreamResolution {
  url: string
  actualQuality: AudioQuality
  requestedQuality: AudioQuality
  format?: string
  bitrate?: number
  isPreviewOnly?: boolean
  /** Start offset (seconds) into the full song when the stream is a VIP preview clip */
  previewStartSec?: number
  notice?: string
}

export interface LyricWord {
  time: number // start timestamp in seconds
  duration: number // duration in seconds
  text: string
}

export interface LyricLine {
  time: number // seconds
  /** Explicit end timestamp (seconds) from verbatim YRC or blank LRC stop marker */
  endTime?: number
  text: string
  translation?: string
  /** Optional verbatim word/syllable timings (NetEase YRC / Enhanced LRC) */
  words?: LyricWord[]
}

export interface LyricResult {
  lines: LyricLine[]
  raw?: string
  source: 'local' | 'online' | 'cache' | 'none'
}

export interface AuthUserProfile {
  userId: string
  nickname: string
  avatarUrl?: string
  vipLabel?: string
}

export interface AuthStatus {
  source: OnlineSource
  loggedIn: boolean
  profile?: AuthUserProfile
  loginMethod?: 'qr' | 'web-fallback'
  updatedAt?: number
}

export interface QrLoginSession {
  source: OnlineSource
  sessionId: string
  qrDataUrl: string
  expiresAt: number
  message?: string
}

export interface QrPollResult {
  status: 'waiting' | 'scanned' | 'confirmed' | 'expired' | 'error'
  message: string
  profile?: AuthUserProfile
}

export interface VinylSfxSettings {
  crackleEnabled: boolean
  crackleVolume: number // 0..1
  needleDropEnabled: boolean
  needleDropVolume: number // 0..1
}

export interface HotkeySettings {
  playPause: string
  nextTrack: string
  prevTrack: string
  toggleMini: string
  toggleDesktopLyrics?: string
}

export interface LastPlaybackSession {
  queue: Track[]
  queueIndex: number
  currentTime: number
  volume: number
  shuffle: boolean
  repeatMode: RepeatMode
  playbackOriginTab: ShelfTab
  crossAlbumHop?: boolean
}

export type LibraryMenuAction = 'settings' | 'search' | 'import'

export interface AppSettings {
  lastSource?: MusicSource
  audioQuality: AudioQuality
  vinylMaterial: VinylMaterial
  deckStyle?: TurntableDeckStyle
  /** Active physical player deck form factor on the Player stage */
  playerHardwareMode?: PlayerHardwareMode
  /** Whether subtle 3D pointer-tilt parallax is active on the album sleeve */
  sleeveParallaxEnabled?: boolean
  /** Tactile surface finish overlay applied to the album sleeve */
  sleeveFinish?: SleeveFinish
  /** GPU beat-reactive optical backdrop shader style on the Player stage */
  backdropStyle?: BackdropStyle
  /** Optional idle seconds before entering Depth Clock Screensaver on Player (0 = manual only) */
  clockScreensaverIdleSec?: number
  /** Clock Screensaver typography & visual treatment */
  clockScreensaverStyle?: ClockScreensaverStyle
  /** Clock Screensaver numeral size percentage (60..160, default 100) */
  clockScreensaverScale?: number
  /** Clock Screensaver text & lyrics font size percentage (70..160, default 100) */
  clockScreensaverFontScale?: number
  /** Clock Screensaver foreground record display ('both' = vinyl+cover, 'cover' = cover only, 'hidden' = clock only) */
  clockScreensaverVinylMode?: ClockScreensaverVinylMode
  /** Whether to show live karaoke lyrics at the bottom of Clock Screensaver (default true) */
  clockScreensaverShowLyrics?: boolean
  /** Optional custom music source server configuration (Subsonic/Navidrome or Custom JSON API) */
  customSourceConfig?: CustomSourceConfig
  abSideFlipEnabled?: boolean
  buttonMaterial: ButtonMaterial
  buttonMaterialLevel?: number // 0 (100% opaque solid) .. 100 (high-clarity liquid glass)
  themeMode?: ThemeMode // 'dark' | 'light' | 'system'
  glassColorMode?: GlassColorMode // 'clear' (colorless) | 'ambient' (refract bg colors) | 'tinted' (custom tint)
  glassTintColor?: string // hex color used when glassColorMode === 'tinted'
  /** Whether clicking Play / a track on Album or Playlist Detail automatically jumps to the Player view (default true) */
  detailPlayAutoOpenPlayer?: boolean
  /** Whether to sync listening history back to supported cloud accounts (NetEase scrobble + Apple Music native) */
  cloudPlayHistorySync?: boolean
  showLyricTranslation: boolean
  showStageLyrics: boolean
  pinPlayerDockExpanded: boolean
  sfx: VinylSfxSettings
  audioDsp?: AudioDspSettings
  desktopLyrics?: DesktopLyricsSettings
  hotkeys: HotkeySettings
  localOnlineLookup?: boolean
  minimizeToTray: boolean
  zenAutoFadeSec: number
  /** Whether to auto-hide the top track pill & bottom player dock in Widescreen Cinema mode */
  cinemaBarsAutoHide?: boolean
  /** Idle seconds before hiding top & bottom bars in Widescreen Cinema mode (1..5s, default 3s) */
  cinemaBarsHideSec?: number
  miniWidgetSize: number
  /** Album Wall background auto-scroll speed level (0..100, 0 = paused) */
  collageDriftSpeed?: number
  /** Album Wall background auto-scroll direction: horizontal (left-to-right) or vertical (bottom-to-top) */
  collageDriftDirection?: CollageDriftDirection
  /** Auto-hide mouse cursor after idle period on the Album Wall (default true) */
  collageCursorAutoHide?: boolean
  /** Idle seconds before hiding mouse cursor on the Album Wall (1..15s, default 3s) */
  collageCursorHideSec?: number
  /** Whether the system-wide top Dynamic Island floating bar is enabled */
  dynamicIslandEnabled?: boolean
  /** Dynamic Island scale percentage (50..120, default 100) */
  dynamicIslandScale?: number
  /** Dynamic Island visual skin: classic notch/pill, top vinyl-peek half-disc, or ultra-slim glass ribbon */
  dynamicIslandSkin?: DynamicIslandSkin
  /** Lyric font weight (300..700, default 600) for Dynamic Island & Player stage lyrics */
  lyricFontWeight?: number
  /** Split-screen scrolling lyrics font size scale (0.75..1.50, default 1.0) */
  splitLyricsFontScale?: number
  /** Whether Daily Vinyl Unbox shrink-wrap modal auto-opens once per day (default true) */
  dailyUnboxEnabled?: boolean
  /** Whether the user has completed first-run audio source login/onboarding */
  hasCompletedOnboarding?: boolean
  lastPlayback?: LastPlaybackSession | null
}

export interface LocalFolderInfo {
  path: string
  addedAt: number
  trackCount: number
}

export interface CacheStats {
  coverCount: number
  lyricCount: number
  totalBytes: number
}

export interface RecordListeningInput {
  track: Track
  /** Elapsed active playback seconds to add (strictly genuine playback time) */
  deltaSec: number
  /** Local date key YYYY-MM-DD (optional; defaults to server local date) */
  dateKey?: string
  /** Increment play event count when a track starts or crosses play threshold */
  incrementPlayEvent?: boolean
}

export interface ListeningDaySummary {
  /** Local calendar date YYYY-MM-DD */
  dateKey: string
  listenedSec: number
  trackCount: number
  topAlbumId?: string
  topAlbumTitle?: string
  topAlbumArtist?: string
  topCoverUrl?: string
}

export interface ListeningCalendarSummary {
  source: MusicSource
  totalListenedSec: number
  activeDays: number
  currentStreak: number
  longestStreak: number
  days: ListeningDaySummary[]
}

export interface ListeningDayTrack {
  track: Track
  listenedSec: number
  playEvents: number
  lastPlayedAt: number
}

export interface ListeningDayDetail {
  source: MusicSource
  dateKey: string
  listenedSec: number
  trackCount: number
  topAlbum: {
    id: string
    title: string
    artist: string
    coverUrl?: string
    listenedSec: number
    trackCount: number
  } | null
  tracks: ListeningDayTrack[]
}

export type UpdateRoutePreference = 'auto' | 'direct' | 'proxy'

export interface UpdateAssetInfo {
  name: string
  size: number
  directUrl: string
  proxyUrl: string
  runtimeKind: 'portable' | 'installer'
}

export interface UpdateCheckResult {
  status: 'up-to-date' | 'available' | 'error'
  currentVersion: string
  latestVersion: string
  tagName: string
  releaseName?: string
  releaseNotes?: string
  publishedAt?: string
  releaseUrl: string
  asset?: UpdateAssetInfo | null
  checkedVia?: 'direct' | 'proxy'
  checkedAt: number
  error?: string
}

export interface UpdateDownloadProgress {
  phase: 'connecting' | 'downloading' | 'fallback' | 'completed' | 'cancelled' | 'error'
  route: 'direct' | 'proxy'
  percent: number
  transferredBytes: number
  totalBytes: number
  bytesPerSecond: number
  filePath?: string
  message?: string
  error?: string
}

export interface PaletteTheme {
  bgPrimary: string
  bgSecondary: string
  bgTertiary: string
  meshColors: [string, string, string, string, string]
  spineBg: string
  spineBgEnd: string
  spineText: string
  vinylTint: string
  vinylLabelBg: string
  vinylLabelText: string
  accent: string
  isDarkText: boolean
}

export interface PlayerSnapshot {
  track: Track | null
  isPlaying: boolean
  currentTime: number
  duration: number
  vinylMaterial: VinylMaterial
  palette: PaletteTheme
}

export interface DesktopLyricsSnapshot {
  track: Track | null
  isPlaying: boolean
  currentTime: number
  duration: number
  syncedAt: number
  lines: LyricLine[]
  lyricOffsetSec: number
  streamOffsetSec: number
  palette: PaletteTheme
  settings: DesktopLyricsSettings
}

export interface ScanProgressEvent {
  folder: string
  scanned: number
  total: number
  done: boolean
}

export const DEFAULT_AUDIO_DSP: AudioDspSettings = {
  eqEnabled: false,
  eqPresetId: 'flat',
  eqBands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  customEqPresets: [],
  loudnessNormalization: false,
  crossfadeEnabled: true,
  crossfadeDurationSec: 3.5,
  crossfadeAlbums: false,
  outputDeviceId: 'default'
}

export const DEFAULT_DESKTOP_LYRICS: DesktopLyricsSettings = {
  fontSize: 28,
  theme: 'ambient',
  showTranslation: true,
  locked: false
}

export const DEFAULT_APP_SETTINGS: AppSettings = {
  audioQuality: 'lossless',
  vinylMaterial: 'tinted',
  deckStyle: 'none',
  playerHardwareMode: 'vinyl',
  sleeveParallaxEnabled: true,
  sleeveFinish: 'original',
  backdropStyle: 'liquid',
  clockScreensaverIdleSec: 0,
  clockScreensaverStyle: 'frosted',
  clockScreensaverScale: 100,
  clockScreensaverFontScale: 100,
  clockScreensaverVinylMode: 'both',
  clockScreensaverShowLyrics: true,
  abSideFlipEnabled: true,
  buttonMaterial: 'matte',
  buttonMaterialLevel: 50,
  themeMode: 'dark',
  glassColorMode: 'ambient',
  glassTintColor: '#4f9cf9',
  detailPlayAutoOpenPlayer: true,
  cloudPlayHistorySync: true,
  showLyricTranslation: true,
  showStageLyrics: true,
  pinPlayerDockExpanded: false,
  sfx: {
    crackleEnabled: false,
    crackleVolume: 0.25,
    needleDropEnabled: true,
    needleDropVolume: 0.45
  },
  audioDsp: DEFAULT_AUDIO_DSP,
  desktopLyrics: DEFAULT_DESKTOP_LYRICS,
  hotkeys: {
    playPause: 'CommandOrControl+Alt+Space',
    nextTrack: 'CommandOrControl+Alt+Right',
    prevTrack: 'CommandOrControl+Alt+Left',
    toggleMini: 'CommandOrControl+Alt+M',
    toggleDesktopLyrics: 'CommandOrControl+Alt+L'
  },
  minimizeToTray: true,
  zenAutoFadeSec: 3.5,
  cinemaBarsAutoHide: false,
  cinemaBarsHideSec: 3,
  miniWidgetSize: 220,
  collageDriftSpeed: 50,
  collageDriftDirection: 'horizontal',
  collageCursorAutoHide: true,
  collageCursorHideSec: 3,
  dynamicIslandEnabled: false,
  dynamicIslandScale: 100,
  dynamicIslandSkin: 'classic',
  lyricFontWeight: 600,
  splitLyricsFontScale: 1,
  dailyUnboxEnabled: true,
  hasCompletedOnboarding: false
}

export const DEFAULT_PALETTE: PaletteTheme = {
  bgPrimary: '#52606e',
  bgSecondary: '#2d353e',
  bgTertiary: '#1b2026',
  meshColors: ['#4a6b8c', '#1e2c3e', '#7fa6c9', '#2b3b4e', '#a8c4de'],
  spineBg: '#363f4d',
  spineBgEnd: '#232933',
  spineText: 'rgba(255, 255, 255, 0.92)',
  vinylTint: '#8da8c7',
  vinylLabelBg: '#4f739a',
  vinylLabelText: '#f4f8fc',
  accent: '#9cc0e7',
  isDarkText: false
}
