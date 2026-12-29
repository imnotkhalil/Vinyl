import { createHash } from 'crypto'
import {
  existsSync,
  readdirSync,
  readFileSync,
  statSync,
  watch,
  type FSWatcher
} from 'fs'
import { basename, dirname, extname, join } from 'path'
import { parseFile } from 'music-metadata'
import { LIKED_PLAYLIST_COVER_URL } from '../../shared/likedCover'
import { parseLrc } from '../../shared/lrcParser'
import type {
  Album,
  AlbumShelfResult,
  ArtistDetail,
  ArtistSummary,
  AudioQuality,
  CreatePlaylistResult,
  ExploreFeed,
  LocalFolderInfo,
  LyricResult,
  Playlist,
  PlaylistMutationResult,
  SearchResult,
  StreamResolution,
  Track
} from '../../shared/types'
import { buildRankedAlbumShelf } from '../domain/albumAggregator'
import {
  analyzeTasteProfile,
  dedupeTracks,
  getTodayDateLabel,
  seededShuffle,
  splitPrimaryArtists
} from '../domain/exploreTaste'
import type { LocalTrackRow } from '../storage/database'
import { DiskCache } from '../storage/diskCache'
import type { MusicProvider, ProviderContext } from './types'

const SUPPORTED_AUDIO_EXTS = new Set([
  '.mp3',
  '.flac',
  '.wav',
  '.m4a',
  '.aac',
  '.ogg',
  '.opus'
])

const COVER_FILENAMES = ['cover.jpg', 'cover.png', 'folder.jpg', 'folder.png', 'front.jpg', 'front.png']

function hashId(input: string): string {
  return createHash('sha1').update(input).digest('hex').slice(0, 20)
}

function walkAudioFiles(rootDir: string): string[] {
  const results: string[] = []
  const stack = [rootDir]
  while (stack.length > 0) {
    const dir = stack.pop()!
    let entries
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      const full = join(dir, entry.name)
      if (entry.isDirectory()) {
        if (!entry.name.startsWith('.')) stack.push(full)
      } else if (entry.isFile() && !entry.name.startsWith('._')) {
        if (SUPPORTED_AUDIO_EXTS.has(extname(entry.name).toLowerCase())) {
          results.push(full)
        }
      }
    }
  }
  return results
}

function findSidecarLrc(audioPath: string): string | undefined {
  const base = audioPath.slice(0, audioPath.length - extname(audioPath).length)
  const candidate = `${base}.lrc`
  return existsSync(candidate) ? candidate : undefined
}

function findDirectoryCover(dir: string): string | undefined {
  for (const name of COVER_FILENAMES) {
    const candidate = join(dir, name)
    if (existsSync(candidate)) return candidate
  }
  return undefined
}

export class LocalProvider implements MusicProvider {
  readonly source = 'local' as const
  private readonly ctx: ProviderContext
  private watchers = new Map<string, FSWatcher>()
  private rescanTimers = new Map<string, NodeJS.Timeout>()

  constructor(ctx: ProviderContext) {
    this.ctx = ctx
  }

  initWatchers(): void {
    const folders = this.ctx.db.getLocalFolders()
    for (const f of folders) {
      this.watchFolder(f.path)
    }
  }

  dispose(): void {
    for (const watcher of this.watchers.values()) {
      watcher.close()
    }
    this.watchers.clear()
    for (const timer of this.rescanTimers.values()) {
      clearTimeout(timer)
    }
    this.rescanTimers.clear()
  }

  getFolders(): LocalFolderInfo[] {
    return this.ctx.db.getLocalFolders()
  }

  async addFolder(folderPath: string): Promise<LocalFolderInfo[]> {
    this.ctx.db.addLocalFolder(folderPath)
    await this.scanFolder(folderPath)
    this.watchFolder(folderPath)
    this.ctx.emitLibraryChanged('local')
    return this.ctx.db.getLocalFolders()
  }

  removeFolder(folderPath: string): LocalFolderInfo[] {
    const watcher = this.watchers.get(folderPath)
    if (watcher) {
      watcher.close()
      this.watchers.delete(folderPath)
    }
    this.ctx.db.removeLocalFolder(folderPath)
    this.ctx.emitLibraryChanged('local')
    return this.ctx.db.getLocalFolders()
  }

  async rescanAllFolders(): Promise<void> {
    const folders = this.ctx.db.getLocalFolders()
    for (const folder of folders) {
      if (existsSync(folder.path)) {
        await this.scanFolder(folder.path)
      }
    }
    this.ctx.emitLibraryChanged('local')
  }

  private watchFolder(folderPath: string): void {
    if (this.watchers.has(folderPath) || !existsSync(folderPath)) return
    try {
      const watcher = watch(folderPath, { recursive: true }, () => {
        const existing = this.rescanTimers.get(folderPath)
        if (existing) clearTimeout(existing)
        const timer = setTimeout(async () => {
          this.rescanTimers.delete(folderPath)
          if (existsSync(folderPath)) {
            await this.scanFolder(folderPath)
            this.ctx.emitLibraryChanged('local')
          }
        }, 1500)
        this.rescanTimers.set(folderPath, timer)
      })
      this.watchers.set(folderPath, watcher)
    } catch {
      // fs.watch recursive fallback ignored on unsupported filesystems
    }
  }

  async scanFolder(folderPath: string): Promise<void> {
    if (!existsSync(folderPath)) return
    const files = walkAudioFiles(folderPath)
    const existingSet = new Set(files)
    this.ctx.db.deleteMissingFolderTracks(folderPath, existingSet)

    const mtimeMap = this.ctx.db.getTrackMtimeMap(folderPath)
    const batch: LocalTrackRow[] = []
    let scanned = 0
    const total = files.length

    for (const filePath of files) {
      scanned++
      let stat
      try {
        stat = statSync(filePath)
      } catch {
        continue
      }

      const cachedMtime = mtimeMap.get(filePath)
      if (cachedMtime !== undefined && Math.abs(cachedMtime - stat.mtimeMs) < 1) {
        if (scanned % 25 === 0 || scanned === total) {
          this.ctx.emitScanProgress({ folder: folderPath, scanned, total, done: scanned === total })
        }
        continue
      }

      try {
        const meta = await parseFile(filePath, { duration: true, skipCovers: false })
        const common = meta.common
        const title = common.title?.trim() || basename(filePath, extname(filePath))
        const artist = common.artist?.trim() || common.albumArtist?.trim() || '未知艺术家'
        const albumTitle = common.album?.trim() || basename(dirname(filePath)) || '单曲合集'
        const albumArtist = common.albumArtist?.trim() || artist
        const albumId = hashId(`local-album::${albumTitle.toLowerCase()}::${albumArtist.toLowerCase()}`)
        const id = hashId(`local-track::${filePath.toLowerCase()}`)

        let coverKey: string | undefined
        const pic = common.picture?.[0]
        if (pic?.data && pic.data.length > 0) {
          const ext = pic.format?.includes('png') ? 'png' : 'jpg'
          const key = DiskCache.hashKey(`cover::${albumId}::${pic.data.length}`)
          coverKey = this.ctx.cache.putCover(key, Buffer.from(pic.data), ext)
        } else {
          const dirCover = findDirectoryCover(dirname(filePath))
          if (dirCover) {
            const buf = readFileSync(dirCover)
            const ext = extname(dirCover).slice(1) || 'jpg'
            const key = DiskCache.hashKey(`dircover::${dirCover}`)
            coverKey = this.ctx.cache.putCover(key, buf, ext)
          }
        }

        batch.push({
          id,
          filePath,
          folderPath,
          mtimeMs: stat.mtimeMs,
          title,
          artist,
          albumId,
          albumTitle,
          year: common.year,
          genre: common.genres?.[0],
          trackNo: common.trackNumber ?? undefined,
          duration: meta.format.duration ?? 0,
          coverKey,
          lrcPath: findSidecarLrc(filePath),
          liked: false
        })
      } catch {
        const title = basename(filePath, extname(filePath))
        const albumTitle = basename(dirname(filePath)) || '单曲合集'
        const albumId = hashId(`local-album::${albumTitle.toLowerCase()}::unknown`)
        batch.push({
          id: hashId(`local-track::${filePath.toLowerCase()}`),
          filePath,
          folderPath,
          mtimeMs: stat.mtimeMs,
          title,
          artist: '未知艺术家',
          albumId,
          albumTitle,
          duration: 0,
          lrcPath: findSidecarLrc(filePath),
          liked: false
        })
      }

      if (batch.length >= 40) {
        this.ctx.db.upsertLocalTracks(batch.splice(0, batch.length))
      }
      if (scanned % 15 === 0 || scanned === total) {
        this.ctx.emitScanProgress({ folder: folderPath, scanned, total, done: scanned === total })
      }
    }

    if (batch.length > 0) {
      this.ctx.db.upsertLocalTracks(batch)
    }
    this.ctx.emitScanProgress({ folder: folderPath, scanned: total, total, done: true })
  }

  async getAlbumShelf(): Promise<AlbumShelfResult> {
    const tracks = this.ctx.db.getAllLocalTracks()
    const playCountMap = this.ctx.db.getPlayCountMap('local')
    return buildRankedAlbumShelf({
      source: 'local',
      collectedAlbums: [],
      likedTracks: tracks,
      playCountMap
    })
  }

  async getPlaylists(): Promise<Playlist[]> {
    const allTracks = this.ctx.db.getAllLocalTracks()
    const trackById = new Map(allTracks.map((t) => [t.id, t]))
    const playlists: Playlist[] = []

    const liked = allTracks.filter((t) => t.liked)
    if (allTracks.length > 0) {
      playlists.push({
        id: 'local-liked',
        source: 'local',
        title: '我喜欢的本地音乐',
        creator: '本地曲库',
        coverUrl: LIKED_PLAYLIST_COVER_URL,
        trackCount: liked.length,
        isLikedPlaylist: true,
        canEdit: true,
        tracks: liked
      })
    }

    for (const row of this.ctx.db.getLocalPlaylists()) {
      const tracks = row.trackIds
        .map((id) => trackById.get(id))
        .filter((t): t is Track => Boolean(t))
      playlists.push({
        id: row.id,
        source: 'local',
        title: row.title,
        creator: '自建本地歌单',
        coverUrl: tracks[0]?.coverUrl,
        trackCount: tracks.length,
        canEdit: true,
        tracks
      })
    }

    return playlists
  }

  async addTrackToPlaylist(playlist: Playlist, track: Track): Promise<PlaylistMutationResult> {
    if (playlist.isLikedPlaylist || playlist.id === 'local-liked') {
      const existing = this.ctx.db.getLocalTrackById(track.id)
      if (existing?.liked) {
        return {
          ok: true,
          synced: true,
          alreadyExists: true,
          message: '歌曲已在「我喜欢的本地音乐」中'
        }
      }
      this.ctx.db.toggleLocalTrackLike(track.id)
      this.ctx.emitLibraryChanged('local')
      return {
        ok: true,
        synced: true,
        message: '已添加到「我喜欢的本地音乐」'
      }
    }

    const existingList = this.ctx.db.getLocalPlaylists().find((p) => p.id === playlist.id)
    if (!existingList) {
      return { ok: false, synced: false, message: '未找到目标本地歌单' }
    }
    if (existingList.trackIds.includes(track.id)) {
      return {
        ok: true,
        synced: true,
        alreadyExists: true,
        message: `歌曲已在「${playlist.title}」中`
      }
    }
    this.ctx.db.addTrackToLocalPlaylist(playlist.id, track.id)
    this.ctx.emitLibraryChanged('local')
    return {
      ok: true,
      synced: true,
      message: `已添加到本地歌单「${playlist.title}」`
    }
  }

  async createPlaylist(title: string): Promise<CreatePlaylistResult> {
    const cleanTitle = title.trim()
    if (!cleanTitle) {
      return { ok: false, message: '请输入歌单名称' }
    }
    const id = `local-pl-${Date.now()}`
    this.ctx.db.createLocalPlaylist(id, cleanTitle)
    this.ctx.emitLibraryChanged('local')
    return {
      ok: true,
      playlist: {
        id,
        source: 'local',
        title: cleanTitle,
        creator: '自建本地歌单',
        trackCount: 0,
        canEdit: true,
        tracks: []
      },
      message: `已创建本地歌单「${cleanTitle}」`
    }
  }

  async getAlbumDetail(albumId: string): Promise<Album | null> {
    const shelf = await this.getAlbumShelf()
    const all = [...shelf.visibleAlbums, ...shelf.hiddenAlbums]
    return all.find((a) => a.id === albumId) ?? null
  }

  async getPlaylistTracks(playlistId: string): Promise<Track[]> {
    const playlists = await this.getPlaylists()
    return playlists.find((p) => p.id === playlistId)?.tracks ?? []
  }

  async search(keyword: string): Promise<SearchResult> {
    const q = keyword.trim().toLowerCase()
    if (!q) return { source: 'local', keyword, albums: [], tracks: [], playlists: [] }

    const shelf = await this.getAlbumShelf()
    const allAlbums = [...shelf.visibleAlbums, ...shelf.hiddenAlbums]
    const allTracks = this.ctx.db.getAllLocalTracks()
    const allPlaylists = await this.getPlaylists()

    const albums = allAlbums.filter(
      (a) => a.title.toLowerCase().includes(q) || a.artist.toLowerCase().includes(q)
    )
    const tracks = allTracks.filter(
      (t) =>
        t.title.toLowerCase().includes(q) ||
        t.artist.toLowerCase().includes(q) ||
        t.albumTitle.toLowerCase().includes(q)
    )
    const playlists = allPlaylists.filter((p) => p.title.toLowerCase().includes(q))

    const artistMap = new Map<string, ArtistSummary>()
    for (const t of allTracks) {
      for (const part of t.artist.split(/\s*(?:\/|&|,|、)\s*/)) {
        const name = part.trim()
        if (!name || !name.toLowerCase().includes(q)) continue
        const key = name.toLowerCase()
        const existing = artistMap.get(key)
        if (existing) {
          existing.trackCount = (existing.trackCount ?? 0) + 1
          if (!existing.avatarUrl && t.coverUrl) existing.avatarUrl = t.coverUrl
        } else {
          artistMap.set(key, {
            id: `local-artist-${name}`,
            source: 'local',
            name,
            avatarUrl: t.coverUrl,
            trackCount: 1
          })
        }
      }
    }
    const artists = Array.from(artistMap.values())

    return { source: 'local', keyword, albums, tracks, artists, playlists }
  }

  async resolveStreamUrl(track: Track, requestedQuality: AudioQuality): Promise<StreamResolution> {
    const ext = track.filePath ? extname(track.filePath).slice(1).toLowerCase() : 'local'
    const isLossless = ext === 'flac' || ext === 'wav'
    return {
      url: `vinyl-local://audio/${encodeURIComponent(track.id)}`,
      actualQuality: isLossless ? 'lossless' : requestedQuality,
      requestedQuality,
      format: ext
    }
  }

  async getLyrics(track: Track): Promise<LyricResult> {
    const localTrack = this.ctx.db.getLocalTrackById(track.id) ?? track
    if (localTrack.lrcPath && existsSync(localTrack.lrcPath)) {
      try {
        const raw = readFileSync(localTrack.lrcPath, 'utf-8')
        return {
          lines: parseLrc(raw),
          raw,
          source: 'local'
        }
      } catch {
        // ignore read error
      }
    }
    return { lines: [], source: 'none' }
  }

  async getArtistDetail(artistName: string): Promise<ArtistDetail | null> {
    const cleanName = artistName.trim()
    if (!cleanName) return null
    const norm = cleanName.toLowerCase()
    const allTracks = this.ctx.db.getAllLocalTracks()
    const matchedTracks = allTracks
      .filter((t) =>
        t.artist
          .split(/\s*(?:\/|&|,|、)\s*/)
          .some((part) => part.trim().toLowerCase() === norm || part.toLowerCase().includes(norm))
      )
      .sort((a, b) => (b.playCount ?? 0) - (a.playCount ?? 0))

    const shelf = await this.getAlbumShelf()
    const allAlbums = [...shelf.visibleAlbums, ...shelf.hiddenAlbums]
    const matchedAlbums = allAlbums
      .filter((a) => a.artist.toLowerCase().includes(norm))
      .sort((a, b) => (b.year ?? 0) - (a.year ?? 0))

    const totalPlays = matchedTracks.reduce((sum, t) => sum + (t.playCount ?? 0), 0)
    return {
      id: `local-artist-${cleanName}`,
      source: 'local',
      name: cleanName,
      avatarUrl: matchedAlbums[0]?.coverUrl ?? matchedTracks[0]?.coverUrl,
      bio: `本地曲库共收录 ${cleanName} 的 ${matchedAlbums.length} 张专辑、${matchedTracks.length} 首曲目，累计播放 ${totalPlays} 次。`,
      hotTracks: matchedTracks.slice(0, 40),
      albums: matchedAlbums
    }
  }

  async getExploreFeed(refreshSeed = 0): Promise<ExploreFeed> {
    const dateLabel = getTodayDateLabel()
    const allTracks = this.ctx.db.getAllLocalTracks()
    const recentRows = this.ctx.db.getRecentPlayCounts('local', 30)
    const playCountMap = this.ctx.db.getPlayCountMap('local')

    if (allTracks.length === 0) {
      return {
        source: 'local',
        generatedAt: Date.now(),
        dateLabel,
        guessYouLike: [],
        daily30: [],
        top30Days: [],
        similarTracks: [],
        similarPlaylists: [],
        tasteProfile: { topArtists: [], topGenres: [], similarArtists: [], summary: '' }
      }
    }

    const trackById = new Map(allTracks.map((t) => [t.id, t]))
    const likedTracks = allTracks.filter((t) => t.liked)

    let top30Days: Track[] = []
    for (const row of recentRows) {
      const found = trackById.get(row.trackId)
      if (found) top30Days.push({ ...found, playCount: row.count })
    }
    if (top30Days.length < 10) {
      const byPlay = [...allTracks].sort(
        (a, b) => (playCountMap.get(b.id) ?? 0) - (playCountMap.get(a.id) ?? 0)
      )
      top30Days = dedupeTracks([...top30Days, ...byPlay]).slice(0, 20)
    }

    const tasteProfile = analyzeTasteProfile(likedTracks.length > 0 ? likedTracks : allTracks, playCountMap)
    const topArtistSet = new Set(tasteProfile.topArtists.map((a) => a.toLowerCase()))

    // Smart artist-cluster local playlists
    const artistGroups = new Map<string, Track[]>()
    for (const t of allTracks) {
      const primary = splitPrimaryArtists(t.artist)[0]
      if (!primary) continue
      const list = artistGroups.get(primary) ?? []
      list.push(t)
      artistGroups.set(primary, list)
    }
    const similarPlaylists: Playlist[] = Array.from(artistGroups.entries())
      .filter(([, list]) => list.length >= 2)
      .sort((a, b) => b[1].length - a[1].length)
      .slice(0, 8)
      .map(([artist, tracks]) => ({
        id: `local-smart-${artist}`,
        source: 'local' as const,
        title: `${artist} · 本地私藏精选`,
        creator: '智能曲库整理',
        coverUrl: tracks.find((t) => t.coverUrl)?.coverUrl,
        trackCount: tracks.length,
        tracks
      }))

    const sameArtistTracks = allTracks.filter((t) =>
      splitPrimaryArtists(t.artist).some((a) => topArtistSet.has(a.toLowerCase()))
    )
    const unlikedDeepCuts = allTracks.filter((t) => !t.liked)

    const guessYouLike = dedupeTracks([
      ...seededShuffle(sameArtistTracks, `${dateLabel}::loc-g::${refreshSeed}`).slice(0, 10),
      ...seededShuffle(unlikedDeepCuts, `${dateLabel}::loc-gu::${refreshSeed}`),
      ...seededShuffle(allTracks, `${dateLabel}::loc-ga::${refreshSeed}`)
    ]).slice(0, 18)

    const daily30 = dedupeTracks([
      ...seededShuffle(likedTracks, `${dateLabel}::loc-dl::${refreshSeed}`).slice(0, 12),
      ...seededShuffle(allTracks, `${dateLabel}::loc-da::${refreshSeed}`)
    ]).slice(0, 30)

    const similarTracks = dedupeTracks([
      ...seededShuffle(sameArtistTracks, `${dateLabel}::loc-sim::${refreshSeed}`),
      ...seededShuffle(allTracks, `${dateLabel}::loc-sim2::${refreshSeed}`)
    ]).slice(0, 20)

    return {
      source: 'local',
      generatedAt: Date.now(),
      dateLabel,
      guessYouLike,
      daily30,
      top30Days,
      similarTracks,
      similarPlaylists,
      tasteProfile
    }
  }

  async getGuessYouLikeBatch(excludeSongIds: string[] = []): Promise<Track[]> {
    const allTracks = this.ctx.db.getAllLocalTracks()
    const excludeSet = new Set(excludeSongIds)
    const fresh = allTracks.filter((t) => !excludeSet.has(t.id))
    const pool = fresh.length >= 4 ? fresh : allTracks
    return seededShuffle(pool, `loc-fm::${Date.now()}::${Math.random()}`).slice(0, 12)
  }

  async resolveTracksByIds(trackIds: string[]): Promise<Map<string, Track>> {
    const wanted = new Set(trackIds)
    const map = new Map<string, Track>()
    if (wanted.size === 0) return map
    for (const track of this.ctx.db.getAllLocalTracks()) {
      if (wanted.has(track.id)) {
        map.set(track.id, track)
      }
    }
    return map
  }
}
