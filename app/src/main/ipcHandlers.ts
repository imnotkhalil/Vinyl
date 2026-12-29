import { app, dialog, ipcMain } from 'electron'
import type {
  Album,
  AppSettings,
  AudioQuality,
  CustomSourceConfig,
  DesktopLyricsSettings,
  DesktopLyricsSnapshot,
  LyricResult,
  MusicSource,
  OnlineSource,
  PlayerSnapshot,
  Playlist,
  RecordListeningInput,
  Track,
  TrackNoteColor,
  UpdateRoutePreference
} from '../shared/types'
import { resolveAppleMotionCover, warmAppleMusicToken } from './domain/appleMotionCover'
import type { AppUpdater } from './domain/appUpdater'
import { ensureBilingualLyrics } from './domain/lyricTranslator'
import type { AppleMusicCompanion } from './providers/appleMusicCompanion'
import type { AppleBridgeStateEvent, AppleMusicKitBridge } from './providers/appleMusicKitBridge'
import type { ProviderRegistry } from './providers/registry'
import type { VinylDatabase } from './storage/database'
import { DiskCache } from './storage/diskCache'
import type { IslandLyricsPayload, RemotePlayerCommand, WindowManager } from './windowManager'

export function registerIpcHandlers(deps: {
  db: VinylDatabase
  cache: DiskCache
  registry: ProviderRegistry
  windowManager: WindowManager
  appleBridge?: AppleMusicKitBridge
  appleCompanion?: AppleMusicCompanion
  appUpdater?: AppUpdater
}): void {
  const { db, cache, registry, windowManager, appleBridge, appleCompanion, appUpdater } = deps

  // Pre-warm Apple Music public web JWT in background so the very first album gets ~300ms direct amp-api hits
  if (process.platform !== 'darwin') warmAppleMusicToken(cache)
  const localOnly = (source?: MusicSource) =>
    source === 'local' && process.platform === 'darwin' && !db.getSettings().localOnlineLookup

  // ---- App Info & Updater ----
  ipcMain.handle('app:getVersionInfo', () => ({
    version: app.getVersion(),
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    platform: process.platform
  }))
  ipcMain.handle('updater:getState', () => {
    return (
      appUpdater?.getCachedState() ?? {
        check: null,
        progress: null,
        downloadedFilePath: null
      }
    )
  })
  ipcMain.handle('updater:check', (_e, force = false) => {
    if (!appUpdater) {
      return {
        status: 'error',
        currentVersion: app.getVersion(),
        latestVersion: app.getVersion(),
        tagName: `v${app.getVersion()}`,
        releaseUrl: 'https://github.com/imnotkhalil/Vinyl/releases/latest',
        checkedAt: Date.now(),
        error: '更新服务未初始化'
      }
    }
    return appUpdater.checkForUpdates(Boolean(force))
  })
  ipcMain.handle('updater:download', (_e, routePreference: UpdateRoutePreference = 'auto') => {
    if (!appUpdater) return { ok: false, error: '更新服务未初始化' }
    return appUpdater.downloadUpdate(routePreference)
  })
  ipcMain.handle('updater:cancel', () => {
    return appUpdater?.cancelDownload() ?? false
  })
  ipcMain.handle('updater:install', () => {
    if (!appUpdater) return { ok: false, error: '更新服务未初始化' }
    return appUpdater.installDownloadedUpdate()
  })
  ipcMain.handle('updater:reveal', () => {
    return appUpdater?.revealDownloadedFile() ?? false
  })
  ipcMain.handle('updater:openRelease', () => {
    return appUpdater?.openReleasePage()
  })

  // ---- Window Controls ----
  ipcMain.handle('window:minimize', () => {
    windowManager.getMainWindow()?.minimize()
  })
  ipcMain.handle('window:maximize', () => {
    const win = windowManager.getMainWindow()
    if (!win) return false
    if (win.isMaximized()) {
      win.unmaximize()
      return false
    }
    win.maximize()
    return true
  })
  ipcMain.handle('window:close', () => {
    windowManager.getMainWindow()?.close()
  })
  ipcMain.handle('window:isMaximized', () => {
    return windowManager.getMainWindow()?.isMaximized() ?? false
  })
  ipcMain.handle('window:toggleFullscreen', () => {
    const win = windowManager.getMainWindow()
    if (!win) return false
    const next = !win.isFullScreen()
    win.setFullScreen(next)
    return next
  })
  ipcMain.handle('window:isFullscreen', () => {
    return windowManager.getMainWindow()?.isFullScreen() ?? false
  })
  ipcMain.handle('window:toggleMini', () => {
    return windowManager.toggleMiniWidget()
  })
  ipcMain.handle('window:isMiniOpen', () => {
    return windowManager.isMiniOpen()
  })
  ipcMain.handle('window:toggleDynamicIsland', () => {
    return windowManager.toggleDynamicIsland()
  })
  ipcMain.handle('window:isDynamicIslandOpen', () => {
    return windowManager.isDynamicIslandOpen()
  })
  ipcMain.on('window:setIslandMouseIgnore', (_e, ignore: boolean) => {
    windowManager.setIslandMouseIgnore(Boolean(ignore))
  })
  ipcMain.on('window:beginIslandDrag', () => {
    windowManager.beginIslandDrag()
  })
  ipcMain.on('window:endIslandDrag', () => {
    windowManager.endIslandDrag()
  })
  ipcMain.on('window:previewIslandScale', (_e, scale: number) => {
    windowManager.previewIslandScale(scale)
  })

  ipcMain.handle('window:centerDynamicIsland', () => {
    return windowManager.centerDynamicIsland()
  })
  ipcMain.on('island:syncLyrics', (_e, payload: IslandLyricsPayload) => {
    windowManager.updateIslandLyrics(payload)
  })
  ipcMain.on('player:remote-seek', (_e, sec: number) => {
    windowManager.dispatchRemoteSeek(sec)
  })
  ipcMain.handle('notes:getForTrack', (_e, source: MusicSource, trackId: string) => {
    return db.getTrackNotes(source, trackId)
  })
  ipcMain.handle(
    'notes:add',
    (
      _e,
      input: {
        source: MusicSource
        trackId: string
        content: string
        timestampSec: number | null
        color: TrackNoteColor
      }
    ) => {
      return db.addTrackNote(input)
    }
  )
  ipcMain.handle('notes:delete', (_e, noteId: string) => {
    db.deleteTrackNote(noteId)
  })
  ipcMain.on('window:beginMiniResize', () => {
    windowManager.beginMiniWidgetResize()
  })
  ipcMain.on('window:previewMiniSize', (_e, size: number) => {
    windowManager.previewMiniWidgetSize(size)
  })
  ipcMain.on('window:endMiniResize', (_e, size: number) => {
    windowManager.endMiniWidgetResize(size)
  })
  ipcMain.handle('window:toggleDesktopLyrics', () => {
    return windowManager.toggleDesktopLyrics()
  })
  ipcMain.handle('window:isDesktopLyricsOpen', () => {
    return windowManager.isDesktopLyricsOpen()
  })
  ipcMain.handle('window:setDesktopLyricsLocked', (_e, locked: boolean) => {
    return windowManager.setDesktopLyricsLocked(locked)
  })
  ipcMain.handle('window:isDesktopLyricsLocked', () => {
    return windowManager.isDesktopLyricsLocked()
  })
  ipcMain.handle('window:showMain', () => {
    windowManager.showMainWindow()
  })
  ipcMain.on('window:remoteNavReady', (_e, seq: number) => {
    windowManager.confirmRemoteNavReady(Number(seq) || 0)
  })

  // ---- Local Library & Folders ----
  ipcMain.handle('local:getFolders', () => registry.local.getFolders())
  ipcMain.handle('local:pickAndAddFolder', async () => {
    const win = windowManager.getMainWindow()
    const options: Electron.OpenDialogOptions = {
      title: '选择本地音乐文件夹',
      properties: ['openDirectory', 'multiSelections']
    }
    const res = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options)
    if (res.canceled || res.filePaths.length === 0) return null
    for (const folder of res.filePaths) {
      await registry.local.addFolder(folder)
    }
    return registry.local.getFolders()
  })
  ipcMain.handle('local:removeFolder', (_e, folderPath: string) => {
    return registry.local.removeFolder(folderPath)
  })
  ipcMain.handle('local:rescan', async () => {
    await registry.local.rescanAllFolders()
    return registry.local.getFolders()
  })
  ipcMain.handle('local:toggleLike', (_e, trackId: string) => {
    const liked = db.toggleLocalTrackLike(trackId)
    windowManager.emitLibraryChanged('local')
    return liked
  })
  ipcMain.handle('local:createPlaylist', (_e, title: string) => {
    const id = `local-pl-${Date.now()}`
    db.createLocalPlaylist(id, title.trim() || '新建本地歌单')
    windowManager.emitLibraryChanged('local')
    return id
  })
  ipcMain.handle('local:addTrackToPlaylist', (_e, playlistId: string, trackId: string) => {
    db.addTrackToLocalPlaylist(playlistId, trackId)
    windowManager.emitLibraryChanged('local')
  })
  ipcMain.handle('local:deletePlaylist', (_e, playlistId: string) => {
    db.deleteLocalPlaylist(playlistId)
    windowManager.emitLibraryChanged('local')
  })

  // ---- Multi-Source Library & Playback ----
  ipcMain.handle('library:getAlbumShelf', (_e, source: MusicSource) => {
    return registry.get(source).getAlbumShelf()
  })
  ipcMain.handle('library:getPlaylists', (_e, source: MusicSource) => {
    return registry.get(source).getPlaylists()
  })
  ipcMain.handle('library:getExploreFeed', async (_e, source: MusicSource, refreshSeed?: number) => {
    const provider = registry.get(source)
    if (provider.getExploreFeed) {
      return provider.getExploreFeed(refreshSeed)
    }
    return {
      source,
      generatedAt: Date.now(),
      dateLabel: new Date().toISOString().slice(0, 10),
      guessYouLike: [],
      daily30: [],
      top30Days: [],
      similarTracks: [],
      similarPlaylists: [],
      tasteProfile: { topArtists: [], topGenres: [], similarArtists: [], summary: '' }
    }
  })
  ipcMain.handle(
    'library:getGuessYouLikeBatch',
    async (_e, source: MusicSource, excludeSongIds: string[] = []) => {
      const provider = registry.get(source)
      if (provider.getGuessYouLikeBatch) {
        return provider.getGuessYouLikeBatch(excludeSongIds)
      }
      return []
    }
  )
  ipcMain.handle('library:getAlbumDetail', (_e, source: MusicSource, albumId: string, hintAlbum?: Album) => {
    return registry.get(source).getAlbumDetail(albumId, hintAlbum)
  })
  ipcMain.handle('library:getPlaylistTracks', (_e, source: MusicSource, playlistId: string) => {
    return registry.get(source).getPlaylistTracks(playlistId)
  })
  ipcMain.handle(
    'library:getArtistDetail',
    (_e, source: MusicSource, artistName: string, hintId?: string) => {
      return registry.get(source).getArtistDetail(artistName, hintId)
    }
  )
  ipcMain.handle('library:search', (_e, source: MusicSource, keyword: string) => {
    return registry.get(source).search(keyword)
  })
  const crossSourceTrackCache = new Map<string, Track | null>()
  const normalizeMatch = (text: string): string =>
    text
      .toLowerCase()
      .replace(/[([（【][^)\]）】]*[)\]）】]/g, ' ')
      .replace(/\b(feat|ft|with|prod|remastered|remaster|live|ver|version|radio edit|explicit)\b\.?/gi, ' ')
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim()

  const scoreMatch = (target: Track, cand: Track): number => {
    const tTitle = normalizeMatch(target.title)
    const cTitle = normalizeMatch(cand.title)
    if (!tTitle || !cTitle) return 0

    let score = 0
    if (tTitle === cTitle) {
      score += 65
    } else if (tTitle.includes(cTitle) || cTitle.includes(tTitle)) {
      const ratio = Math.min(tTitle.length, cTitle.length) / Math.max(tTitle.length, cTitle.length)
      score += ratio >= 0.55 ? 45 : 20
    } else {
      const tWords = new Set(tTitle.split(' ').filter(Boolean))
      const cWords = cTitle.split(' ').filter(Boolean)
      const hit = cWords.filter((w) => tWords.has(w)).length
      if (hit === 0) return 0
      score += Math.round((hit / Math.max(tWords.size, cWords.length)) * 45)
    }

    const tArtists = target.artist
      .split(/[/、,&]/)
      .map(normalizeMatch)
      .filter(Boolean)
    const cArtistNorm = normalizeMatch(cand.artist)
    const artistMatched = tArtists.some(
      (a) => a && (cArtistNorm.includes(a) || a.includes(cArtistNorm))
    )
    if (artistMatched) {
      score += 35
    } else {
      // Require strong exact title if artist script differs (e.g. localized Chinese vs English artist name)
      score -= 10
    }

    if (target.duration > 20 && cand.duration > 20) {
      const diff = Math.abs(target.duration - cand.duration)
      if (diff <= 4) score += 20
      else if (diff <= 12) score += 10
      else if (diff > 35) score -= 25
    }
    return score
  }

  const resolveCrossSourceFullTrack = async (
    track: Track,
    quality: AudioQuality
  ): Promise<Awaited<ReturnType<ReturnType<typeof registry.get>['resolveStreamUrl']>> | null> => {
    const cacheKey = `${track.source}::${track.id}`
    const cachedTrack = crossSourceTrackCache.get(cacheKey)
    if (cachedTrack) {
      try {
        const res = await registry.get(cachedTrack.source).resolveStreamUrl(cachedTrack, quality)
        if (res.url && !res.isPreviewOnly) return { ...res, notice: undefined }
      } catch {
        // re-search below
      }
    }

    const candidatesToTry: MusicSource[] = ['local']
    for (const src of ['qq', 'netease', 'kugou', 'kugou_lite', 'custom', 'bodian'] as const) {
      try {
        const st = await registry.getOnline(src).getAuthStatus()
        if (st.loggedIn) candidatesToTry.push(src)
      } catch {
        // ignore
      }
    }

    const cleanTitle = normalizeMatch(track.title) || track.title.trim()
    const primaryArtist = normalizeMatch(track.artist.split(/[/、,&]/)[0] || '')
    const query = `${cleanTitle} ${primaryArtist}`.trim()

    for (const src of candidatesToTry) {
      try {
        const provider = registry.get(src)
        let searchRes = await provider.search(query)
        if (searchRes.tracks.length === 0 && cleanTitle !== query) {
          searchRes = await provider.search(cleanTitle)
        }
        if (searchRes.tracks.length === 0) continue

        const ranked = searchRes.tracks
          .map((cand) => ({ cand, score: scoreMatch(track, cand) }))
          .filter((x) => x.score >= 70)
          .sort((a, b) => b.score - a.score)
          .slice(0, 3)

        for (const { cand } of ranked) {
          const res = await provider.resolveStreamUrl(cand, quality)
          if (res.url && !res.isPreviewOnly) {
            if (crossSourceTrackCache.size >= 200) {
              const oldest = crossSourceTrackCache.keys().next().value
              if (oldest) crossSourceTrackCache.delete(oldest)
            }
            crossSourceTrackCache.set(cacheKey, cand)
            return { ...res, notice: undefined }
          }
        }
      } catch {
        // try next connected library
      }
    }
    return null
  }

  ipcMain.handle(
    'library:resolveStream',
    async (_e, track: Track, quality: AudioQuality, skipMusicKit = false) => {
      // 1. For Apple Music: try native Windows Edge WebView2 Companion FIRST (or legacy MusicKit bridge on non-Windows)
      if (track.source === 'apple' && !skipMusicKit) {
        if (appleCompanion?.isSupported() && registry.apple.isCompanionLoggedIn()) {
          return {
            url: 'apple-musickit://play',
            actualQuality: 'high' as AudioQuality,
            requestedQuality: quality,
            format: 'aac'
          }
        }
        if (appleBridge) {
          const tokens = await registry.apple.getPlaybackTokens()
          if (tokens) {
            return {
              url: 'apple-musickit://play',
              actualQuality: 'high' as AudioQuality,
              requestedQuality: quality,
              format: 'aac'
            }
          }
        }
      }
      // 2. Fallback for Apple Music / Spotify: match full-length audio from user's connected libraries
      if (track.source === 'apple' || track.source === 'spotify') {
        const fullMatched = await resolveCrossSourceFullTrack(track, quality)
        if (fullMatched) return fullMatched
      }
      // 3. Final fallback: platform's own stream / official preview
      return registry.get(track.source).resolveStreamUrl(track, quality)
    }
  )

  // ---- Official Apple Music Native WebView2 Companion / MusicKit Playback Bridge ----
  ipcMain.handle('applePlayback:play', async (_e, track: Track, volume: number) => {
    const catalogId = track.extra?.catalogId || (!track.id.startsWith('i.') ? track.id : '')
    const libraryId = track.id.startsWith('i.') ? track.id : ''
    if (appleCompanion?.isSupported() && registry.apple.isCompanionLoggedIn()) {
      return appleCompanion.playTrack({ catalogId, libraryId, volume })
    }
    if (!appleBridge) return { ok: false, error: 'Apple Music 播放器桥接未就绪' }
    const tokens = await registry.apple.getPlaybackTokens()
    if (!tokens) return { ok: false, error: '请先登录 Apple Music 账号' }
    return appleBridge.playTrack({
      developerToken: tokens.developerToken,
      musicUserToken: tokens.musicUserToken,
      storefront: tokens.storefront,
      catalogId,
      libraryId,
      volume
    })
  })
  ipcMain.handle('applePlayback:resume', () =>
    appleCompanion?.isSupported() && registry.apple.isCompanionLoggedIn()
      ? appleCompanion.resume()
      : appleBridge?.resume()
  )
  ipcMain.handle('applePlayback:pause', () =>
    appleCompanion?.isSupported() && registry.apple.isCompanionLoggedIn()
      ? appleCompanion.pause()
      : appleBridge?.pause()
  )
  ipcMain.handle('applePlayback:seek', (_e, sec: number) =>
    appleCompanion?.isSupported() && registry.apple.isCompanionLoggedIn()
      ? appleCompanion.seek(sec)
      : appleBridge?.seek(sec)
  )
  ipcMain.handle('applePlayback:setVolume', (_e, vol: number) =>
    appleCompanion?.isSupported() && registry.apple.isCompanionLoggedIn()
      ? appleCompanion.setVolume(vol)
      : appleBridge?.setVolume(vol)
  )
  ipcMain.handle('applePlayback:stop', () =>
    appleCompanion?.isSupported() && registry.apple.isCompanionLoggedIn()
      ? appleCompanion.stop()
      : appleBridge?.stop()
  )
  ipcMain.on('applePlayback:bridgeState', (_e, payload: AppleBridgeStateEvent) => {
    const mainWin = windowManager.getMainWindow()
    if (mainWin && !mainWin.isDestroyed()) {
      mainWin.webContents.send('applePlayback:state', payload)
    }
  })
  const rawLyricsMemCache = new Map<string, LyricResult>()
  ipcMain.handle('library:getLyrics', async (_e, track: Track, fastCacheOnly = false) => {
    const cacheKey = `raw-lrc-v3::${track.source}::${track.id}`
    let base = rawLyricsMemCache.get(cacheKey)
    if (!base) {
      const diskJson = cache.getLyric(cacheKey)
      if (diskJson) {
        try {
          const parsed = JSON.parse(diskJson) as LyricResult
          if (Array.isArray(parsed?.lines) && parsed.lines.length > 0) {
            base = parsed
            rawLyricsMemCache.set(cacheKey, base)
          }
        } catch {
          // ignore corrupted cache
        }
      }
    }
    if (!base) {
      base = await registry.get(track.source).getLyrics(track)
      if (base.lines.length > 0) {
        rawLyricsMemCache.set(cacheKey, base)
        if (rawLyricsMemCache.size > 160) {
          const oldest = rawLyricsMemCache.keys().next().value
          if (oldest) rawLyricsMemCache.delete(oldest)
        }
        try {
          cache.putLyric(cacheKey, JSON.stringify(base))
        } catch {
          // ignore disk write failure
        }
      }
    }
    return ensureBilingualLyrics(track, base, cache, Boolean(fastCacheOnly) || localOnly(track.source))
  })
  ipcMain.handle('library:recordPlay', (_e, source: MusicSource, trackId: string) => {
    return db.incrementPlayCount(source, trackId)
  })
  const listeningBackfillInFlight = new Map<MusicSource, Promise<void>>()
  const listeningBackfillTriedSession = new Set<MusicSource>()

  const ensureHistoricalListeningBackfill = async (source: MusicSource): Promise<void> => {
    if (db.isListeningBackfillDone(source)) return
    const existingPromise = listeningBackfillInFlight.get(source)
    if (existingPromise) return existingPromise

    const pending = db.getPendingHistoricalPlays(source)
    if (pending.rows.length === 0) {
      db.markListeningBackfillDone(source, { imported: 0, unresolved: 0, completedAt: Date.now() })
      return
    }
    if (listeningBackfillTriedSession.has(source)) return

    const task = (async () => {
      listeningBackfillTriedSession.add(source)
      const uniqueTrackIds = Array.from(new Set(pending.rows.map((r) => r.trackId)))
      let resolvedMap = new Map<string, Track>()
      const provider = registry.get(source)

      try {
        if (provider.resolveTracksByIds) {
          resolvedMap = await provider.resolveTracksByIds(uniqueTrackIds)
        } else {
          const wanted = new Set(uniqueTrackIds)
          const playlists = await provider.getPlaylists().catch(() => [])
          const ordered = [
            ...playlists.filter((p) => p.isLikedPlaylist),
            ...playlists.filter((p) => !p.isLikedPlaylist)
          ].slice(0, 4)
          for (const pl of ordered) {
            if (resolvedMap.size >= wanted.size) break
            const tracks = await provider.getPlaylistTracks(pl.id).catch(() => [])
            for (const t of tracks) {
              if (wanted.has(t.id) && !resolvedMap.has(t.id)) {
                resolvedMap.set(t.id, t)
              }
            }
          }
        }
      } catch {
        // leave unresolved for retry when online
      }

      const toInsert: Array<{
        track: Track
        dateKey: string
        listenedSec: number
        playEvents: number
        lastPlayedAt: number
      }> = []
      let unresolvedCount = 0

      for (const row of pending.rows) {
        const track = resolvedMap.get(row.trackId)
        if (!track) {
          unresolvedCount += 1
          continue
        }
        const unitDur =
          track.duration > 15 && track.duration < 3600 ? Math.round(track.duration) : 210
        const safeCount = Math.max(1, Math.min(50, Math.round(row.count)))
        toInsert.push({
          track,
          dateKey: row.dateKey,
          listenedSec: unitDur * safeCount,
          playEvents: safeCount,
          lastPlayedAt: row.lastPlayedAt
        })
      }

      const imported = db.insertHistoricalListeningRows(toInsert)
      // Mark backfill completed once all or substantial majority of legacy rows were resolved
      // (keeps offline / unauthenticated openings retryable next session)
      if (imported > 0 && unresolvedCount / pending.rows.length <= 0.35) {
        db.markListeningBackfillDone(source, {
          imported,
          unresolved: unresolvedCount,
          completedAt: Date.now()
        })
      } else if (imported === 0) {
        // Allow retry if user signs in or comes online later in the same session
        listeningBackfillTriedSession.delete(source)
      }
    })().finally(() => {
      listeningBackfillInFlight.delete(source)
    })

    listeningBackfillInFlight.set(source, task)
    return task
  }

  ipcMain.handle('stats:recordListening', (_e, input: RecordListeningInput) => {
    db.recordListeningProgress(input)
  })
  ipcMain.handle('stats:getListeningCalendar', async (_e, source: MusicSource) => {
    await ensureHistoricalListeningBackfill(source)
    return db.getListeningCalendarSummary(source)
  })
  ipcMain.handle('stats:getListeningDayDetail', async (_e, source: MusicSource, dateKey: string) => {
    await ensureHistoricalListeningBackfill(source)
    return db.getListeningDayDetail(source, dateKey)
  })
  ipcMain.handle(
    'library:scrobblePlay',
    async (_e, track: Track, playedSec: number, sourceId?: string) => {
      const settings = db.getSettings()
      if (settings.cloudPlayHistorySync === false) return false
      const provider = registry.get(track.source)
      if (!provider.scrobblePlay) return false
      try {
        return await provider.scrobblePlay(track, playedSec, sourceId)
      } catch {
        return false
      }
    }
  )
  ipcMain.handle('library:toggleLikeTrack', async (_e, track: Track, targetLiked: boolean) => {
    if (track.source === 'local') {
      const next = db.toggleLocalTrackLike(track.id)
      windowManager.emitLibraryChanged('local')
      return {
        ok: true,
        liked: next,
        synced: true,
        message: next ? '已添加到「我喜欢的本地音乐」' : '已取消喜欢'
      }
    }
    const provider = registry.get(track.source)
    if (provider.toggleLikeTrack) {
      return provider.toggleLikeTrack(track, targetLiked)
    }
    return { ok: false, liked: !targetLiked, synced: false, message: '当前音源暂不支持同步点赞' }
  })
  ipcMain.handle('library:toggleFavoriteTrack', async (_e, track: Track, targetFavorited: boolean) => {
    const provider = registry.get(track.source)
    if (provider.toggleFavoriteTrack) {
      return provider.toggleFavoriteTrack(track, targetFavorited)
    }
    return {
      ok: false,
      favorited: !targetFavorited,
      synced: false,
      message: '当前音源暂不支持喜爱（星标）同步'
    }
  })
  ipcMain.handle('library:toggleCollectAlbum', async (_e, album: Album, targetCollected: boolean) => {
    const provider = registry.get(album.source)
    if (provider.toggleCollectAlbum) {
      return provider.toggleCollectAlbum(album, targetCollected)
    }
    return { ok: false, collected: !targetCollected, synced: false, message: '当前音源暂不支持收藏专辑同步' }
  })
  ipcMain.handle('library:addTrackToPlaylist', async (_e, playlist: Playlist, track: Track) => {
    const provider = registry.get(playlist.source)
    if (provider.addTrackToPlaylist) {
      return provider.addTrackToPlaylist(playlist, track)
    }
    return { ok: false, synced: false, message: '当前音源暂不支持添加歌曲到歌单' }
  })
  ipcMain.handle('library:createPlaylist', async (_e, source: MusicSource, title: string) => {
    const provider = registry.get(source)
    if (provider.createPlaylist) {
      return provider.createPlaylist(title)
    }
    return { ok: false, message: '当前音源暂不支持创建歌单' }
  })

  // ---- Remote Cover Disk Caching (also enables CORS-free Canvas palette extraction) ----
  ipcMain.handle('cover:cacheRemote', async (_e, remoteUrl: string) => {
    if (!remoteUrl || remoteUrl.startsWith('vinyl-local://')) return remoteUrl
    const hash = DiskCache.hashKey(remoteUrl)
    for (const ext of ['jpg', 'png', 'webp']) {
      const existing = cache.getCoverPath(`${hash}.${ext}`)
      if (existing) {
        return `vinyl-local://cover/${encodeURIComponent(`${hash}.${ext}`)}`
      }
    }
    try {
      const res = await fetch(remoteUrl, {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36'
        }
      })
      if (!res.ok) return remoteUrl
      const contentType = res.headers.get('content-type') ?? ''
      const ext = contentType.includes('png') ? 'png' : contentType.includes('webp') ? 'webp' : 'jpg'
      const buf = Buffer.from(await res.arrayBuffer())
      const fileName = cache.putCover(hash, buf, ext)
      return `vinyl-local://cover/${encodeURIComponent(fileName)}`
    } catch {
      return remoteUrl
    }
  })

  // ---- High-Definition Native 1:1 Motion Album Artwork (Apple Music -> QQ Music / NetEase fallback) ----
  ipcMain.handle(
    'cover:getMotionCover',
    (
      _e,
      albumTitle: string,
      artist: string,
      albumHint?: {
        source?: MusicSource
        albumId?: string
        trackId?: string
        trackTitle?: string
        coverUrl?: string
      }
    ) => {
      if (localOnly(albumHint?.source)) return null
      return resolveAppleMotionCover(albumTitle, artist, cache, albumHint)
    }
  )

  // ---- Online Auth (QR + Web Fallback) ----
  ipcMain.handle('auth:getStatus', (_e, source: OnlineSource) => {
    return registry.getOnline(source).getAuthStatus()
  })
  ipcMain.handle('auth:startQr', (_e, source: OnlineSource, variant?: string) => {
    return registry.getOnline(source).startQrLogin(variant)
  })
  ipcMain.handle('auth:pollQr', (_e, source: OnlineSource, sessionId: string) => {
    return registry.getOnline(source).pollQrLogin(sessionId)
  })
  ipcMain.handle('auth:webFallback', (_e, source: OnlineSource) => {
    return registry.getOnline(source).openWebLoginFallback()
  })
  ipcMain.handle('auth:logout', async (_e, source: OnlineSource) => {
    if (source === 'apple') {
      appleBridge?.dispose()
    }
    return registry.getOnline(source).logout()
  })
  ipcMain.handle('customSource:getConfig', () => {
    return registry.custom.getConfig()
  })
  ipcMain.handle('customSource:saveConfig', (_e, config: CustomSourceConfig) => {
    return registry.custom.saveConfigAndConnect(config)
  })

  // ---- Settings & Cache ----
  ipcMain.handle('settings:get', () => db.getSettings())
  ipcMain.handle('settings:save', (_e, partial: Partial<AppSettings>) => {
    const saved = db.saveSettings(partial)
    windowManager.applySettings(saved)
    return saved
  })
  ipcMain.handle('cache:stats', () => cache.getStats())
  ipcMain.handle('cache:clear', () => cache.clear())

  // ---- Mini Widget & Desktop Lyrics Sync ----
  ipcMain.on('player:syncSnapshot', (_e, snapshot: PlayerSnapshot) => {
    windowManager.updateSnapshot(snapshot)
  })
  ipcMain.handle('player:getSnapshot', () => windowManager.getSnapshot())
  ipcMain.on('lyrics:syncSnapshot', (_e, snapshot: DesktopLyricsSnapshot) => {
    windowManager.updateDesktopLyricsSnapshot(snapshot)
  })
  ipcMain.handle('lyrics:getSnapshot', () => windowManager.getDesktopLyricsSnapshot())
  ipcMain.handle('lyrics:updateSettings', (_e, partial: Partial<DesktopLyricsSettings>) => {
    const cur = db.getSettings()
    const next: DesktopLyricsSettings = {
      ...(cur.desktopLyrics ?? {
        fontSize: 28,
        theme: 'ambient',
        showTranslation: true,
        locked: false
      }),
      ...partial
    }
    db.saveSettings({ desktopLyrics: next })
    windowManager.broadcastDesktopLyricsSettings(next)
    return next
  })
  ipcMain.on('player:remoteCommand', (_e, cmd: RemotePlayerCommand) => {
    windowManager.dispatchRemoteCommand(cmd)
  })
}
