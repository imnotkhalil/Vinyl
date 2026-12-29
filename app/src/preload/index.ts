import { contextBridge, ipcRenderer, webFrame } from 'electron'
import type {
  Album,
  AlbumShelfResult,
  AppSettings,
  ArtistDetail,
  AudioQuality,
  AuthStatus,
  CacheStats,
  CreatePlaylistResult,
  CustomSourceConfig,
  DesktopLyricsSettings,
  DesktopLyricsSnapshot,
  ExploreFeed,
  LibraryMenuAction,
  ListeningCalendarSummary,
  ListeningDayDetail,
  LocalFolderInfo,
  LyricLine,
  LyricResult,
  MusicSource,
  OnlineSource,
  PlayerSnapshot,
  Playlist,
  PlaylistMutationResult,
  QrLoginSession,
  QrPollResult,
  RecordListeningInput,
  ScanProgressEvent,
  SearchResult,
  StreamResolution,
  Track,
  TrackNote,
  TrackNoteColor,
  UpdateCheckResult,
  UpdateDownloadProgress,
  UpdateRoutePreference
} from '../shared/types'

export type RemoteCommand =
  | 'toggle'
  | 'play'
  | 'pause'
  | 'next'
  | 'prev'
  | 'openMain'
  | 'openAlbum'
  | 'openPlayer'
  | 'openArtist'
  | 'toggleLike'

let bgTrimTimer: ReturnType<typeof setTimeout> | null = null
ipcRenderer.on('window:background-changed', (_e, backgrounded: boolean) => {
  if (bgTrimTimer) {
    clearTimeout(bgTrimTimer)
    bgTrimTimer = null
  }
  if (backgrounded) {
    bgTrimTimer = setTimeout(() => {
      bgTrimTimer = null
      try {
        webFrame.clearCache()
      } catch {
        // ignore
      }
    }, 2200)
  }
})

const vinylAPI = {
  isMac: process.platform === 'darwin',
  onLibraryMenu: (cb: (action: LibraryMenuAction) => void) => {
    const handler = (_event: unknown, action: LibraryMenuAction) => cb(action)
    ipcRenderer.on('library:menu', handler)
    return () => {
      ipcRenderer.removeListener('library:menu', handler)
    }
  },
  // Memory hygiene
  trimMemory: (): void => {
    try {
      webFrame.clearCache()
    } catch {
      // ignore
    }
  },
  // App info & updater
  getAppVersionInfo: (): Promise<{
    version: string
    electron: string
    chrome: string
    platform: string
  }> => ipcRenderer.invoke('app:getVersionInfo'),
  getUpdateState: (): Promise<{
    check: UpdateCheckResult | null
    progress: UpdateDownloadProgress | null
    downloadedFilePath: string | null
  }> => ipcRenderer.invoke('updater:getState'),
  checkForUpdates: (force = false): Promise<UpdateCheckResult> =>
    ipcRenderer.invoke('updater:check', force),
  downloadUpdate: (
    routePreference: UpdateRoutePreference = 'auto'
  ): Promise<{
    ok: boolean
    filePath?: string
    route?: 'direct' | 'proxy'
    cancelled?: boolean
    error?: string
  }> => ipcRenderer.invoke('updater:download', routePreference),
  cancelUpdateDownload: (): Promise<boolean> => ipcRenderer.invoke('updater:cancel'),
  installDownloadedUpdate: (): Promise<{ ok: boolean; error?: string }> =>
    ipcRenderer.invoke('updater:install'),
  revealDownloadedUpdate: (): Promise<boolean> => ipcRenderer.invoke('updater:reveal'),
  openReleasePage: (): Promise<void> => ipcRenderer.invoke('updater:openRelease'),
  onUpdateDownloadProgress: (cb: (ev: UpdateDownloadProgress) => void) => {
    const handler = (_e: unknown, ev: UpdateDownloadProgress) => cb(ev)
    ipcRenderer.on('updater:progress', handler)
    return () => {
      ipcRenderer.removeListener('updater:progress', handler)
    }
  },
  // Window
  minimizeWindow: (): Promise<void> => ipcRenderer.invoke('window:minimize'),
  maximizeWindow: (): Promise<boolean> => ipcRenderer.invoke('window:maximize'),
  closeWindow: (): Promise<void> => ipcRenderer.invoke('window:close'),
  isWindowMaximized: (): Promise<boolean> => ipcRenderer.invoke('window:isMaximized'),
  toggleFullscreen: (): Promise<boolean> => ipcRenderer.invoke('window:toggleFullscreen'),
  isWindowFullscreen: (): Promise<boolean> => ipcRenderer.invoke('window:isFullscreen'),
  toggleMiniWidget: (): Promise<boolean> => ipcRenderer.invoke('window:toggleMini'),
  isMiniWidgetOpen: (): Promise<boolean> => ipcRenderer.invoke('window:isMiniOpen'),
  beginMiniWidgetResize: (): void => ipcRenderer.send('window:beginMiniResize'),
  previewMiniWidgetSize: (size: number): void => ipcRenderer.send('window:previewMiniSize', size),
  endMiniWidgetResize: (size: number): void => ipcRenderer.send('window:endMiniResize', size),
  toggleDesktopLyrics: (): Promise<boolean> => ipcRenderer.invoke('window:toggleDesktopLyrics'),
  isDesktopLyricsOpen: (): Promise<boolean> => ipcRenderer.invoke('window:isDesktopLyricsOpen'),
  setDesktopLyricsLocked: (locked: boolean): Promise<boolean> =>
    ipcRenderer.invoke('window:setDesktopLyricsLocked', locked),
  isDesktopLyricsLocked: (): Promise<boolean> => ipcRenderer.invoke('window:isDesktopLyricsLocked'),
  showMainWindow: (): Promise<void> => ipcRenderer.invoke('window:showMain'),
  toggleDynamicIsland: (): Promise<boolean> => ipcRenderer.invoke('window:toggleDynamicIsland'),
  isDynamicIslandOpen: (): Promise<boolean> => ipcRenderer.invoke('window:isDynamicIslandOpen'),
  setIslandMouseIgnore: (ignore: boolean): void =>
    ipcRenderer.send('window:setIslandMouseIgnore', ignore),
  beginIslandDrag: (): void => ipcRenderer.send('window:beginIslandDrag'),
  endIslandDrag: (): void => ipcRenderer.send('window:endIslandDrag'),
  previewIslandScale: (scale: number): void =>
    ipcRenderer.send('window:previewIslandScale', scale),
  centerDynamicIsland: (): Promise<boolean> =>
    ipcRenderer.invoke('window:centerDynamicIsland'),
  syncIslandLyrics: (payload: {
    lines: LyricLine[]
    showTranslation: boolean
    lyricOffsetSec: number
  }): void => ipcRenderer.send('island:syncLyrics', payload),
  sendRemoteSeek: (sec: number): void => ipcRenderer.send('player:remote-seek', sec),

  // Vinyl Song Notes
  getTrackNotes: (source: MusicSource, trackId: string): Promise<TrackNote[]> =>
    ipcRenderer.invoke('notes:getForTrack', source, trackId),
  addTrackNote: (input: {
    source: MusicSource
    trackId: string
    content: string
    timestampSec: number | null
    color: TrackNoteColor
  }): Promise<TrackNote> => ipcRenderer.invoke('notes:add', input),
  deleteTrackNote: (noteId: string): Promise<void> => ipcRenderer.invoke('notes:delete', noteId),

  // Local
  getLocalFolders: (): Promise<LocalFolderInfo[]> => ipcRenderer.invoke('local:getFolders'),
  pickAndAddLocalFolder: (): Promise<LocalFolderInfo[] | null> =>
    ipcRenderer.invoke('local:pickAndAddFolder'),
  removeLocalFolder: (folderPath: string): Promise<LocalFolderInfo[]> =>
    ipcRenderer.invoke('local:removeFolder', folderPath),
  rescanLocalFolders: (): Promise<LocalFolderInfo[]> => ipcRenderer.invoke('local:rescan'),
  toggleLocalLike: (trackId: string): Promise<boolean> => ipcRenderer.invoke('local:toggleLike', trackId),
  createLocalPlaylist: (title: string): Promise<string> => ipcRenderer.invoke('local:createPlaylist', title),
  addTrackToLocalPlaylist: (playlistId: string, trackId: string): Promise<void> =>
    ipcRenderer.invoke('local:addTrackToPlaylist', playlistId, trackId),
  deleteLocalPlaylist: (playlistId: string): Promise<void> =>
    ipcRenderer.invoke('local:deletePlaylist', playlistId),

  // Library & playback
  getAlbumShelf: (source: MusicSource): Promise<AlbumShelfResult> =>
    ipcRenderer.invoke('library:getAlbumShelf', source),
  getPlaylists: (source: MusicSource): Promise<Playlist[]> =>
    ipcRenderer.invoke('library:getPlaylists', source),
  getExploreFeed: (source: MusicSource, refreshSeed?: number): Promise<ExploreFeed> =>
    ipcRenderer.invoke('library:getExploreFeed', source, refreshSeed),
  getGuessYouLikeBatch: (source: MusicSource, excludeSongIds: string[]): Promise<Track[]> =>
    ipcRenderer.invoke('library:getGuessYouLikeBatch', source, excludeSongIds),
  getAlbumDetail: (source: MusicSource, albumId: string, hintAlbum?: Album): Promise<Album | null> =>
    ipcRenderer.invoke('library:getAlbumDetail', source, albumId, hintAlbum),
  getPlaylistTracks: (source: MusicSource, playlistId: string): Promise<Track[]> =>
    ipcRenderer.invoke('library:getPlaylistTracks', source, playlistId),
  getArtistDetail: (
    source: MusicSource,
    artistName: string,
    hintId?: string
  ): Promise<ArtistDetail | null> =>
    ipcRenderer.invoke('library:getArtistDetail', source, artistName, hintId),
  search: (source: MusicSource, keyword: string): Promise<SearchResult> =>
    ipcRenderer.invoke('library:search', source, keyword),
  resolveStream: (
    track: Track,
    quality: AudioQuality,
    skipMusicKit?: boolean
  ): Promise<StreamResolution> =>
    ipcRenderer.invoke('library:resolveStream', track, quality, Boolean(skipMusicKit)),
  getLyrics: (track: Track, fastCacheOnly?: boolean): Promise<LyricResult> =>
    ipcRenderer.invoke('library:getLyrics', track, Boolean(fastCacheOnly)),
  recordPlay: (source: MusicSource, trackId: string): Promise<number> =>
    ipcRenderer.invoke('library:recordPlay', source, trackId),
  recordListening: (input: RecordListeningInput): Promise<void> =>
    ipcRenderer.invoke('stats:recordListening', input),
  getListeningCalendar: (source: MusicSource): Promise<ListeningCalendarSummary> =>
    ipcRenderer.invoke('stats:getListeningCalendar', source),
  getListeningDayDetail: (source: MusicSource, dateKey: string): Promise<ListeningDayDetail> =>
    ipcRenderer.invoke('stats:getListeningDayDetail', source, dateKey),
  scrobblePlay: (track: Track, playedSec: number, sourceId?: string): Promise<boolean> =>
    ipcRenderer.invoke('library:scrobblePlay', track, playedSec, sourceId),
  toggleLikeTrack: (
    track: Track,
    targetLiked: boolean
  ): Promise<{ ok: boolean; liked: boolean; synced: boolean; message?: string }> =>
    ipcRenderer.invoke('library:toggleLikeTrack', track, targetLiked),
  toggleFavoriteTrack: (
    track: Track,
    targetFavorited: boolean
  ): Promise<{ ok: boolean; favorited: boolean; synced: boolean; message?: string }> =>
    ipcRenderer.invoke('library:toggleFavoriteTrack', track, targetFavorited),
  toggleCollectAlbum: (
    album: Album,
    targetCollected: boolean
  ): Promise<{ ok: boolean; collected: boolean; synced: boolean; message?: string }> =>
    ipcRenderer.invoke('library:toggleCollectAlbum', album, targetCollected),
  addTrackToPlaylist: (playlist: Playlist, track: Track): Promise<PlaylistMutationResult> =>
    ipcRenderer.invoke('library:addTrackToPlaylist', playlist, track),
  createPlaylist: (source: MusicSource, title: string): Promise<CreatePlaylistResult> =>
    ipcRenderer.invoke('library:createPlaylist', source, title),
  cacheRemoteCover: (url: string): Promise<string> => ipcRenderer.invoke('cover:cacheRemote', url),
  getMotionCover: (
    albumTitle: string,
    artist: string,
    albumHint?: {
      source?: MusicSource
      albumId?: string
      trackId?: string
      trackTitle?: string
      coverUrl?: string
    }
  ): Promise<string | null> =>
    ipcRenderer.invoke('cover:getMotionCover', albumTitle, artist, albumHint),

  // Auth
  getAuthStatus: (source: OnlineSource): Promise<AuthStatus> =>
    ipcRenderer.invoke('auth:getStatus', source),
  startQrLogin: (source: OnlineSource, variant?: string): Promise<QrLoginSession> =>
    ipcRenderer.invoke('auth:startQr', source, variant),
  pollQrLogin: (source: OnlineSource, sessionId: string): Promise<QrPollResult> =>
    ipcRenderer.invoke('auth:pollQr', source, sessionId),
  openWebLoginFallback: (source: OnlineSource): Promise<AuthStatus> =>
    ipcRenderer.invoke('auth:webFallback', source),
  logout: (source: OnlineSource): Promise<void> => ipcRenderer.invoke('auth:logout', source),
  getCustomSourceConfig: (): Promise<CustomSourceConfig | null> =>
    ipcRenderer.invoke('customSource:getConfig'),
  saveCustomSourceConfig: (
    config: CustomSourceConfig
  ): Promise<{ ok: boolean; message: string; status: AuthStatus }> =>
    ipcRenderer.invoke('customSource:saveConfig', config),

  // Official Apple MusicKit JS v3 + Widevine Playback Bridge
  applePlaybackPlay: (
    track: Track,
    volume: number
  ): Promise<{ ok: boolean; duration?: number; error?: string }> =>
    ipcRenderer.invoke('applePlayback:play', track, volume),
  applePlaybackResume: (): Promise<void> => ipcRenderer.invoke('applePlayback:resume'),
  applePlaybackPause: (): Promise<void> => ipcRenderer.invoke('applePlayback:pause'),
  applePlaybackSeek: (sec: number): Promise<void> => ipcRenderer.invoke('applePlayback:seek', sec),
  applePlaybackSetVolume: (vol: number): Promise<void> =>
    ipcRenderer.invoke('applePlayback:setVolume', vol),
  applePlaybackStop: (): Promise<void> => ipcRenderer.invoke('applePlayback:stop'),
  reportAppleBridgeState: (payload: {
    currentTime: number
    duration: number
    isPlaying: boolean
    ended?: boolean
    error?: string
  }): void => ipcRenderer.send('applePlayback:bridgeState', payload),
  onApplePlaybackState: (
    cb: (payload: {
      currentTime: number
      duration: number
      isPlaying: boolean
      ended?: boolean
      error?: string
    }) => void
  ) => {
    const handler = (
      _e: unknown,
      payload: {
        currentTime: number
        duration: number
        isPlaying: boolean
        ended?: boolean
        error?: string
      }
    ) => cb(payload)
    ipcRenderer.on('applePlayback:state', handler)
    return () => {
      ipcRenderer.removeListener('applePlayback:state', handler)
    }
  },

  // Settings & Cache
  getSettings: (): Promise<AppSettings> => ipcRenderer.invoke('settings:get'),
  saveSettings: (partial: Partial<AppSettings>): Promise<AppSettings> =>
    ipcRenderer.invoke('settings:save', partial),
  getCacheStats: (): Promise<CacheStats> => ipcRenderer.invoke('cache:stats'),
  clearCache: (): Promise<CacheStats> => ipcRenderer.invoke('cache:clear'),

  // Mini widget & Desktop lyrics sync
  syncPlayerSnapshot: (snapshot: PlayerSnapshot): void =>
    ipcRenderer.send('player:syncSnapshot', snapshot),
  getPlayerSnapshot: (): Promise<PlayerSnapshot> => ipcRenderer.invoke('player:getSnapshot'),
  syncDesktopLyricsSnapshot: (snapshot: DesktopLyricsSnapshot): void =>
    ipcRenderer.send('lyrics:syncSnapshot', snapshot),
  getDesktopLyricsSnapshot: (): Promise<DesktopLyricsSnapshot> =>
    ipcRenderer.invoke('lyrics:getSnapshot'),
  updateDesktopLyricsSettings: (
    partial: Partial<DesktopLyricsSettings>
  ): Promise<DesktopLyricsSettings> => ipcRenderer.invoke('lyrics:updateSettings', partial),
  sendRemoteCommand: (cmd: RemoteCommand): void => ipcRenderer.send('player:remoteCommand', cmd),
  notifyRemoteNavReady: (navSeq: number): void => ipcRenderer.send('window:remoteNavReady', navSeq),

  // Event listeners
  onMaximizedChanged: (cb: (maximized: boolean) => void) => {
    const handler = (_e: unknown, val: boolean) => cb(val)
    ipcRenderer.on('window:maximized-changed', handler)
    return () => {
      ipcRenderer.removeListener('window:maximized-changed', handler)
    }
  },
  onFullscreenChanged: (cb: (fullscreen: boolean) => void) => {
    const handler = (_e: unknown, val: boolean) => cb(val)
    ipcRenderer.on('window:fullscreen-changed', handler)
    return () => {
      ipcRenderer.removeListener('window:fullscreen-changed', handler)
    }
  },
  onWindowBackgroundChanged: (cb: (backgrounded: boolean) => void) => {
    const handler = (_e: unknown, val: boolean) => cb(val)
    ipcRenderer.on('window:background-changed', handler)
    return () => {
      ipcRenderer.removeListener('window:background-changed', handler)
    }
  },
  onMiniVisibilityChanged: (cb: (open: boolean) => void) => {
    const handler = (_e: unknown, val: boolean) => cb(val)
    ipcRenderer.on('mini:visibility-changed', handler)
    return () => {
      ipcRenderer.removeListener('mini:visibility-changed', handler)
    }
  },
  onDynamicIslandVisibilityChanged: (cb: (open: boolean) => void) => {
    const handler = (_e: unknown, val: boolean) => cb(val)
    ipcRenderer.on('island:visibility-changed', handler)
    return () => {
      ipcRenderer.removeListener('island:visibility-changed', handler)
    }
  },
  onIslandSettingsSync: (cb: (settings: AppSettings) => void) => {
    const handler = (_e: unknown, s: AppSettings) => cb(s)
    ipcRenderer.on('island:settings-sync', handler)
    return () => {
      ipcRenderer.removeListener('island:settings-sync', handler)
    }
  },
  onIslandScalePreview: (cb: (scale: number) => void) => {
    const handler = (_e: unknown, scale: number) => cb(scale)
    ipcRenderer.on('island:scale-preview', handler)
    return () => {
      ipcRenderer.removeListener('island:scale-preview', handler)
    }
  },
  onIslandLyricsSync: (
    cb: (payload: { lines: LyricLine[]; showTranslation: boolean; lyricOffsetSec: number }) => void
  ) => {
    const handler = (
      _e: unknown,
      payload: { lines: LyricLine[]; showTranslation: boolean; lyricOffsetSec: number }
    ) => cb(payload)
    ipcRenderer.on('island:lyrics-sync', handler)
    return () => {
      ipcRenderer.removeListener('island:lyrics-sync', handler)
    }
  },
  onIslandDockState: (
    cb: (state: { docked: boolean; magnetPreview: boolean; justSnapped?: boolean }) => void
  ) => {
    const handler = (
      _e: unknown,
      state: { docked: boolean; magnetPreview: boolean; justSnapped?: boolean }
    ) => cb(state)
    ipcRenderer.on('island:dock-state', handler)
    return () => {
      ipcRenderer.removeListener('island:dock-state', handler)
    }
  },
  onRemoteSeek: (cb: (sec: number) => void) => {
    const handler = (_e: unknown, sec: number) => cb(sec)
    ipcRenderer.on('player:remote-seek', handler)
    return () => {
      ipcRenderer.removeListener('player:remote-seek', handler)
    }
  },
  onMiniSizeSync: (
    cb: (payload: { committedSize: number; previewSize: number; resizing: boolean }) => void
  ) => {
    const handler = (
      _e: unknown,
      payload: { committedSize: number; previewSize: number; resizing: boolean }
    ) => cb(payload)
    ipcRenderer.on('mini:size-sync', handler)
    return () => {
      ipcRenderer.removeListener('mini:size-sync', handler)
    }
  },
  onDesktopLyricsVisibilityChanged: (cb: (open: boolean) => void) => {
    const handler = (_e: unknown, val: boolean) => cb(val)
    ipcRenderer.on('lyrics:visibility-changed', handler)
    return () => {
      ipcRenderer.removeListener('lyrics:visibility-changed', handler)
    }
  },
  onDesktopLyricsLockChanged: (cb: (locked: boolean) => void) => {
    const handler = (_e: unknown, val: boolean) => cb(val)
    ipcRenderer.on('lyrics:lock-changed', handler)
    return () => {
      ipcRenderer.removeListener('lyrics:lock-changed', handler)
    }
  },
  onDesktopLyricsSnapshot: (cb: (snap: DesktopLyricsSnapshot) => void) => {
    const handler = (_e: unknown, snap: DesktopLyricsSnapshot) => cb(snap)
    ipcRenderer.on('lyrics:snapshot', handler)
    return () => {
      ipcRenderer.removeListener('lyrics:snapshot', handler)
    }
  },
  onDesktopLyricsSettingsUpdated: (cb: (settings: DesktopLyricsSettings) => void) => {
    const handler = (_e: unknown, settings: DesktopLyricsSettings) => cb(settings)
    ipcRenderer.on('lyrics:settings-updated', handler)
    return () => {
      ipcRenderer.removeListener('lyrics:settings-updated', handler)
    }
  },
  onScanProgress: (cb: (ev: ScanProgressEvent) => void) => {
    const handler = (_e: unknown, ev: ScanProgressEvent) => cb(ev)
    ipcRenderer.on('local:scan-progress', handler)
    return () => {
      ipcRenderer.removeListener('local:scan-progress', handler)
    }
  },
  onLibraryChanged: (cb: (source: MusicSource) => void) => {
    const handler = (_e: unknown, src: MusicSource) => cb(src)
    ipcRenderer.on('library:changed', handler)
    return () => {
      ipcRenderer.removeListener('library:changed', handler)
    }
  },
  onPlayerSnapshot: (cb: (snap: PlayerSnapshot) => void) => {
    const handler = (_e: unknown, snap: PlayerSnapshot) => cb(snap)
    ipcRenderer.on('player:snapshot', handler)
    return () => {
      ipcRenderer.removeListener('player:snapshot', handler)
    }
  },
  onRemoteCommand: (cb: (cmd: RemoteCommand, navSeq?: number) => void) => {
    const handler = (
      _e: unknown,
      payload: RemoteCommand | { cmd: RemoteCommand; navSeq?: number }
    ) => {
      if (payload && typeof payload === 'object' && 'cmd' in payload) {
        cb(payload.cmd, payload.navSeq)
      } else {
        cb(payload)
      }
    }
    ipcRenderer.on('player:remote-command', handler)
    return () => {
      ipcRenderer.removeListener('player:remote-command', handler)
    }
  }
}

export type VinylAPI = typeof vinylAPI

contextBridge.exposeInMainWorld('vinylAPI', vinylAPI)
