import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'fs'
import { dirname, join } from 'path'
import initSqlJs, { type Database, type SqlJsStatic } from 'sql.js'
import {
  DEFAULT_APP_SETTINGS,
  DEFAULT_AUDIO_DSP,
  DEFAULT_DESKTOP_LYRICS,
  type AppSettings,
  type ListeningCalendarSummary,
  type ListeningDayDetail,
  type ListeningDaySummary,
  type ListeningDayTrack,
  type LocalFolderInfo,
  type MusicSource,
  type RecordListeningInput,
  type Track,
  type TrackNote,
  type TrackNoteColor
} from '../../shared/types'

function formatLocalDateKey(date = new Date()): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

function shiftDateKey(dateKey: string, deltaDays: number): string {
  const [y, m, d] = dateKey.split('-').map((n) => Number(n))
  const dt = new Date(y, (m || 1) - 1, d || 1)
  dt.setDate(dt.getDate() + deltaDays)
  return formatLocalDateKey(dt)
}

let sqlJsPromise: Promise<SqlJsStatic> | null = null

function locateSqlWasm(customWasmPath?: string): string | undefined {
  if (customWasmPath && existsSync(customWasmPath)) return customWasmPath
  const candidates = [
    join(__dirname, 'sql-wasm.wasm'),
    join(__dirname, '../main/sql-wasm.wasm'),
    join(process.cwd(), 'node_modules/sql.js/dist/sql-wasm.wasm'),
    join(process.resourcesPath ?? '', 'app.asar.unpacked/out/main/sql-wasm.wasm'),
    join(process.resourcesPath ?? '', 'app.asar.unpacked/node_modules/sql.js/dist/sql-wasm.wasm')
  ]
  for (const p of candidates) {
    if (p && existsSync(p)) return p
  }
  return undefined
}

async function getSqlJs(customWasmPath?: string): Promise<SqlJsStatic> {
  if (!sqlJsPromise) {
    const wasmFile = locateSqlWasm(customWasmPath)
    sqlJsPromise = initSqlJs(wasmFile ? { locateFile: () => wasmFile } : undefined)
  }
  return sqlJsPromise
}

export interface LocalTrackRow {
  id: string
  filePath: string
  folderPath: string
  mtimeMs: number
  title: string
  artist: string
  albumId: string
  albumTitle: string
  year?: number
  genre?: string
  trackNo?: number
  duration: number
  coverKey?: string
  lrcPath?: string
  liked: boolean
}

export interface LocalPlaylistRow {
  id: string
  title: string
  createdAt: number
  trackIds: string[]
}

export class VinylDatabase {
  private db!: Database
  private readonly dbPath: string
  private readonly wasmPath?: string
  private persistTimer: NodeJS.Timeout | null = null
  private dirty = false

  constructor(dbPath: string, wasmPath?: string) {
    this.dbPath = dbPath
    this.wasmPath = wasmPath
  }

  async init(): Promise<void> {
    const SQL = await getSqlJs(this.wasmPath)
    mkdirSync(dirname(this.dbPath), { recursive: true })
    if (existsSync(this.dbPath)) {
      const buf = readFileSync(this.dbPath)
      this.db = new SQL.Database(buf)
    } else {
      this.db = new SQL.Database()
    }
    this.migrate()
    this.flushSync()
  }

  private migrate(): void {
    this.db.run(`
      CREATE TABLE IF NOT EXISTS local_folders (
        path TEXT PRIMARY KEY,
        added_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS local_tracks (
        id TEXT PRIMARY KEY,
        file_path TEXT UNIQUE NOT NULL,
        folder_path TEXT NOT NULL,
        mtime_ms REAL NOT NULL,
        title TEXT NOT NULL,
        artist TEXT NOT NULL,
        album_id TEXT NOT NULL,
        album_title TEXT NOT NULL,
        year INTEGER,
        genre TEXT,
        track_no INTEGER,
        duration REAL NOT NULL DEFAULT 0,
        cover_key TEXT,
        lrc_path TEXT,
        liked INTEGER NOT NULL DEFAULT 0
      );

      CREATE INDEX IF NOT EXISTS idx_local_tracks_folder ON local_tracks(folder_path);
      CREATE INDEX IF NOT EXISTS idx_local_tracks_album ON local_tracks(album_id);

      CREATE TABLE IF NOT EXISTS local_playlists (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS local_playlist_tracks (
        playlist_id TEXT NOT NULL,
        track_id TEXT NOT NULL,
        position INTEGER NOT NULL,
        PRIMARY KEY (playlist_id, track_id)
      );

      CREATE TABLE IF NOT EXISTS play_counts (
        source TEXT NOT NULL,
        track_id TEXT NOT NULL,
        count INTEGER NOT NULL DEFAULT 0,
        last_played_at INTEGER NOT NULL,
        PRIMARY KEY (source, track_id)
      );

      CREATE TABLE IF NOT EXISTS app_settings (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS track_notes (
        id TEXT PRIMARY KEY,
        source TEXT NOT NULL,
        track_id TEXT NOT NULL,
        content TEXT NOT NULL,
        timestamp_sec REAL,
        color TEXT NOT NULL DEFAULT 'parchment',
        created_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_track_notes_lookup ON track_notes(source, track_id);

      CREATE TABLE IF NOT EXISTS track_genres (
        source TEXT NOT NULL,
        track_id TEXT NOT NULL,
        genre_name TEXT NOT NULL,
        language TEXT,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (source, track_id)
      );

      CREATE TABLE IF NOT EXISTS listening_daily_tracks (
        source TEXT NOT NULL,
        date_key TEXT NOT NULL,
        track_id TEXT NOT NULL,
        title TEXT NOT NULL,
        artist TEXT NOT NULL,
        album_id TEXT NOT NULL,
        album_title TEXT NOT NULL,
        cover_url TEXT,
        duration_sec REAL NOT NULL DEFAULT 0,
        listened_sec INTEGER NOT NULL DEFAULT 0,
        play_events INTEGER NOT NULL DEFAULT 0,
        extra_json TEXT,
        last_played_at INTEGER NOT NULL,
        PRIMARY KEY (source, date_key, track_id)
      );

      CREATE INDEX IF NOT EXISTS idx_listening_daily_source_date
        ON listening_daily_tracks(source, date_key);
    `)
  }

  private schedulePersist(): void {
    this.dirty = true
    if (this.persistTimer) return
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null
      this.flushSync()
    }, 300)
  }

  flushSync(): void {
    if (!this.db) return
    if (this.persistTimer) {
      clearTimeout(this.persistTimer)
      this.persistTimer = null
    }
    mkdirSync(dirname(this.dbPath), { recursive: true })
    const data = this.db.export()
    const tmpPath = `${this.dbPath}.tmp`
    writeFileSync(tmpPath, Buffer.from(data))
    renameSync(tmpPath, this.dbPath)
    this.dirty = false
  }

  close(): void {
    if (this.dirty) {
      this.flushSync()
    }
    if (this.db) {
      this.db.close()
    }
  }

  // ---- Local Folders ----

  addLocalFolder(folderPath: string): void {
    this.db.run(
      'INSERT OR IGNORE INTO local_folders (path, added_at) VALUES (?, ?)',
      [folderPath, Date.now()]
    )
    this.schedulePersist()
  }

  removeLocalFolder(folderPath: string): void {
    this.db.run('DELETE FROM local_folders WHERE path = ?', [folderPath])
    this.db.run('DELETE FROM local_tracks WHERE folder_path = ?', [folderPath])
    this.schedulePersist()
  }

  getLocalFolders(): LocalFolderInfo[] {
    const stmt = this.db.prepare(`
      SELECT f.path, f.added_at, COUNT(t.id) AS track_count
      FROM local_folders f
      LEFT JOIN local_tracks t ON t.folder_path = f.path
      GROUP BY f.path
      ORDER BY f.added_at ASC
    `)
    const out: LocalFolderInfo[] = []
    while (stmt.step()) {
      const row = stmt.getAsObject()
      out.push({
        path: String(row.path),
        addedAt: Number(row.added_at),
        trackCount: Number(row.track_count ?? 0)
      })
    }
    stmt.free()
    return out
  }

  // ---- Local Tracks ----

  getTrackMtimeMap(folderPath: string): Map<string, number> {
    const stmt = this.db.prepare(
      'SELECT file_path, mtime_ms FROM local_tracks WHERE folder_path = ?'
    )
    stmt.bind([folderPath])
    const map = new Map<string, number>()
    while (stmt.step()) {
      const row = stmt.getAsObject()
      map.set(String(row.file_path), Number(row.mtime_ms))
    }
    stmt.free()
    return map
  }

  upsertLocalTracks(tracks: LocalTrackRow[]): void {
    if (tracks.length === 0) return
    this.db.run('BEGIN TRANSACTION')
    try {
      const stmt = this.db.prepare(`
        INSERT INTO local_tracks (
          id, file_path, folder_path, mtime_ms, title, artist, album_id, album_title,
          year, genre, track_no, duration, cover_key, lrc_path, liked
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(file_path) DO UPDATE SET
          folder_path = excluded.folder_path,
          mtime_ms = excluded.mtime_ms,
          title = excluded.title,
          artist = excluded.artist,
          album_id = excluded.album_id,
          album_title = excluded.album_title,
          year = excluded.year,
          genre = excluded.genre,
          track_no = excluded.track_no,
          duration = excluded.duration,
          cover_key = excluded.cover_key,
          lrc_path = excluded.lrc_path
      `)
      for (const t of tracks) {
        stmt.run([
          t.id,
          t.filePath,
          t.folderPath,
          t.mtimeMs,
          t.title,
          t.artist,
          t.albumId,
          t.albumTitle,
          t.year ?? null,
          t.genre ?? null,
          t.trackNo ?? null,
          t.duration,
          t.coverKey ?? null,
          t.lrcPath ?? null,
          t.liked ? 1 : 0
        ])
      }
      stmt.free()
      this.db.run('COMMIT')
    } catch (err) {
      this.db.run('ROLLBACK')
      throw err
    }
    this.schedulePersist()
  }

  deleteMissingFolderTracks(folderPath: string, existingFilePaths: Set<string>): void {
    const current = this.getTrackMtimeMap(folderPath)
    const toDelete: string[] = []
    for (const fp of current.keys()) {
      if (!existingFilePaths.has(fp)) {
        toDelete.push(fp)
      }
    }
    if (toDelete.length === 0) return
    this.db.run('BEGIN TRANSACTION')
    try {
      const stmt = this.db.prepare('DELETE FROM local_tracks WHERE file_path = ?')
      for (const fp of toDelete) {
        stmt.run([fp])
      }
      stmt.free()
      this.db.run('COMMIT')
    } catch (err) {
      this.db.run('ROLLBACK')
      throw err
    }
    this.schedulePersist()
  }

  getAllLocalTracks(): Track[] {
    const playCounts = this.getPlayCountMap('local')
    const stmt = this.db.prepare(`
      SELECT * FROM local_tracks
      ORDER BY album_title COLLATE NOCASE ASC, track_no ASC, title COLLATE NOCASE ASC
    `)
    const tracks: Track[] = []
    while (stmt.step()) {
      const row = stmt.getAsObject()
      const id = String(row.id)
      tracks.push({
        id,
        source: 'local',
        title: String(row.title),
        artist: String(row.artist),
        albumId: String(row.album_id),
        albumTitle: String(row.album_title),
        duration: Number(row.duration ?? 0),
        trackNo: row.track_no != null ? Number(row.track_no) : undefined,
        year: row.year != null ? Number(row.year) : undefined,
        genre: row.genre != null ? String(row.genre) : undefined,
        coverUrl: row.cover_key ? `vinyl-local://cover/${encodeURIComponent(String(row.cover_key))}` : undefined,
        filePath: String(row.file_path),
        lrcPath: row.lrc_path ? String(row.lrc_path) : undefined,
        liked: Number(row.liked ?? 0) === 1,
        playCount: playCounts.get(id) ?? 0
      })
    }
    stmt.free()
    return tracks
  }

  getLocalTrackById(id: string): Track | null {
    const stmt = this.db.prepare('SELECT * FROM local_tracks WHERE id = ? LIMIT 1')
    stmt.bind([id])
    let track: Track | null = null
    if (stmt.step()) {
      const row = stmt.getAsObject()
      track = {
        id: String(row.id),
        source: 'local',
        title: String(row.title),
        artist: String(row.artist),
        albumId: String(row.album_id),
        albumTitle: String(row.album_title),
        duration: Number(row.duration ?? 0),
        trackNo: row.track_no != null ? Number(row.track_no) : undefined,
        year: row.year != null ? Number(row.year) : undefined,
        genre: row.genre != null ? String(row.genre) : undefined,
        coverUrl: row.cover_key ? `vinyl-local://cover/${encodeURIComponent(String(row.cover_key))}` : undefined,
        filePath: String(row.file_path),
        lrcPath: row.lrc_path ? String(row.lrc_path) : undefined,
        liked: Number(row.liked ?? 0) === 1,
        playCount: this.getPlayCount('local', String(row.id))
      }
    }
    stmt.free()
    return track
  }

  toggleLocalTrackLike(trackId: string): boolean {
    const stmt = this.db.prepare('SELECT liked FROM local_tracks WHERE id = ? LIMIT 1')
    stmt.bind([trackId])
    let next = false
    if (stmt.step()) {
      const current = Number(stmt.getAsObject().liked ?? 0) === 1
      next = !current
    }
    stmt.free()
    this.db.run('UPDATE local_tracks SET liked = ? WHERE id = ?', [next ? 1 : 0, trackId])
    this.schedulePersist()
    return next
  }

  // ---- Local Playlists ----

  createLocalPlaylist(id: string, title: string): void {
    this.db.run(
      'INSERT INTO local_playlists (id, title, created_at) VALUES (?, ?, ?)',
      [id, title, Date.now()]
    )
    this.schedulePersist()
  }

  deleteLocalPlaylist(id: string): void {
    this.db.run('DELETE FROM local_playlist_tracks WHERE playlist_id = ?', [id])
    this.db.run('DELETE FROM local_playlists WHERE id = ?', [id])
    this.schedulePersist()
  }

  addTrackToLocalPlaylist(playlistId: string, trackId: string): void {
    const stmt = this.db.prepare(
      'SELECT COALESCE(MAX(position), -1) AS max_pos FROM local_playlist_tracks WHERE playlist_id = ?'
    )
    stmt.bind([playlistId])
    let pos = 0
    if (stmt.step()) {
      pos = Number(stmt.getAsObject().max_pos ?? -1) + 1
    }
    stmt.free()
    this.db.run(
      'INSERT OR IGNORE INTO local_playlist_tracks (playlist_id, track_id, position) VALUES (?, ?, ?)',
      [playlistId, trackId, pos]
    )
    this.schedulePersist()
  }

  getLocalPlaylists(): LocalPlaylistRow[] {
    const stmt = this.db.prepare('SELECT * FROM local_playlists ORDER BY created_at DESC')
    const list: LocalPlaylistRow[] = []
    while (stmt.step()) {
      const row = stmt.getAsObject()
      const id = String(row.id)
      const trackStmt = this.db.prepare(
        'SELECT track_id FROM local_playlist_tracks WHERE playlist_id = ? ORDER BY position ASC'
      )
      trackStmt.bind([id])
      const trackIds: string[] = []
      while (trackStmt.step()) {
        trackIds.push(String(trackStmt.getAsObject().track_id))
      }
      trackStmt.free()
      list.push({
        id,
        title: String(row.title),
        createdAt: Number(row.created_at),
        trackIds
      })
    }
    stmt.free()
    return list
  }

  // ---- Play Counts ----

  incrementPlayCount(source: MusicSource, trackId: string): number {
    const now = Date.now()
    this.db.run(
      `
        INSERT INTO play_counts (source, track_id, count, last_played_at)
        VALUES (?, ?, 1, ?)
        ON CONFLICT(source, track_id) DO UPDATE SET
          count = count + 1,
          last_played_at = excluded.last_played_at
      `,
      [source, trackId, now]
    )
    this.schedulePersist()
    return this.getPlayCount(source, trackId)
  }

  getPlayCount(source: MusicSource, trackId: string): number {
    const stmt = this.db.prepare(
      'SELECT count FROM play_counts WHERE source = ? AND track_id = ? LIMIT 1'
    )
    stmt.bind([source, trackId])
    let count = 0
    if (stmt.step()) {
      count = Number(stmt.getAsObject().count ?? 0)
    }
    stmt.free()
    return count
  }

  getPlayCountMap(source: MusicSource): Map<string, number> {
    const stmt = this.db.prepare(
      'SELECT track_id, count FROM play_counts WHERE source = ?'
    )
    stmt.bind([source])
    const map = new Map<string, number>()
    while (stmt.step()) {
      const row = stmt.getAsObject()
      map.set(String(row.track_id), Number(row.count ?? 0))
    }
    stmt.free()
    return map
  }

  getRecentPlayCounts(
    source: MusicSource,
    days = 30
  ): Array<{ trackId: string; count: number; lastPlayedAt: number }> {
    const cutoff = Date.now() - Math.max(1, days) * 24 * 60 * 60 * 1000
    const stmt = this.db.prepare(
      `SELECT track_id, count, last_played_at
       FROM play_counts
       WHERE source = ? AND last_played_at >= ?
       ORDER BY count DESC, last_played_at DESC
       LIMIT 60`
    )
    stmt.bind([source, cutoff])
    const rows: Array<{ trackId: string; count: number; lastPlayedAt: number }> = []
    while (stmt.step()) {
      const row = stmt.getAsObject()
      rows.push({
        trackId: String(row.track_id),
        count: Number(row.count ?? 0),
        lastPlayedAt: Number(row.last_played_at ?? 0)
      })
    }
    stmt.free()
    return rows
  }

  // ---- Settings ----

  getSettings(): AppSettings {
    const stmt = this.db.prepare('SELECT value_json FROM app_settings WHERE key = ? LIMIT 1')
    stmt.bind(['app_settings'])
    let parsed: Partial<AppSettings> = {}
    if (stmt.step()) {
      try {
        parsed = JSON.parse(String(stmt.getAsObject().value_json))
      } catch {
        parsed = {}
      }
    }
    stmt.free()
    return {
      ...DEFAULT_APP_SETTINGS,
      ...parsed,
      sfx: {
        ...DEFAULT_APP_SETTINGS.sfx,
        ...(parsed.sfx ?? {})
      },
      audioDsp: {
        ...DEFAULT_AUDIO_DSP,
        ...(parsed.audioDsp ?? {})
      },
      desktopLyrics: {
        ...DEFAULT_DESKTOP_LYRICS,
        ...(parsed.desktopLyrics ?? {})
      },
      hotkeys: {
        ...DEFAULT_APP_SETTINGS.hotkeys,
        // Avoid taking Finder's Spotlight shortcut and the browser's tab shortcuts.
        ...(process.platform === 'darwin'
          ? {
              playPause: 'Control+Command+P',
              nextTrack: 'Control+Command+Right',
              prevTrack: 'Control+Command+Left'
            }
          : {}),
        ...(parsed.hotkeys ?? {})
      }
    }
  }

  saveSettings(partial: Partial<AppSettings>): AppSettings {
    const current = this.getSettings()
    const merged: AppSettings = {
      ...current,
      ...partial,
      sfx: {
        ...current.sfx,
        ...(partial.sfx ?? {})
      },
      audioDsp: {
        ...(current.audioDsp ?? DEFAULT_AUDIO_DSP),
        ...(partial.audioDsp ?? {})
      },
      desktopLyrics: {
        ...(current.desktopLyrics ?? DEFAULT_DESKTOP_LYRICS),
        ...(partial.desktopLyrics ?? {})
      },
      hotkeys: {
        ...current.hotkeys,
        ...(partial.hotkeys ?? {})
      }
    }
    this.db.run(
      `
        INSERT INTO app_settings (key, value_json) VALUES ('app_settings', ?)
        ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json
      `,
      [JSON.stringify(merged)]
    )
    this.schedulePersist()
    return merged
  }

  // ---- Vinyl Track Notes (Persistent Sticky Notes & Timestamps) ----

  getTrackNotes(source: MusicSource, trackId: string): TrackNote[] {
    const stmt = this.db.prepare(
      'SELECT * FROM track_notes WHERE source = ? AND track_id = ? ORDER BY COALESCE(timestamp_sec, -1) ASC, created_at DESC'
    )
    stmt.bind([source, trackId])
    const rows: TrackNote[] = []
    while (stmt.step()) {
      const r = stmt.getAsObject()
      rows.push({
        id: String(r.id),
        source: String(r.source) as MusicSource,
        trackId: String(r.track_id),
        content: String(r.content),
        timestampSec:
          r.timestamp_sec === null || r.timestamp_sec === undefined ? null : Number(r.timestamp_sec),
        color: (String(r.color || 'parchment') as TrackNoteColor) || 'parchment',
        createdAt: Number(r.created_at ?? 0)
      })
    }
    stmt.free()
    return rows
  }

  addTrackNote(input: {
    source: MusicSource
    trackId: string
    content: string
    timestampSec: number | null
    color: TrackNoteColor
  }): TrackNote {
    const id = `note-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
    const createdAt = Date.now()
    const cleanContent = input.content.trim().slice(0, 280)
    const ts =
      typeof input.timestampSec === 'number' && Number.isFinite(input.timestampSec) && input.timestampSec >= 0
        ? Math.round(input.timestampSec * 10) / 10
        : null
    const color: TrackNoteColor = input.color || 'parchment'
    this.db.run(
      'INSERT INTO track_notes (id, source, track_id, content, timestamp_sec, color, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [id, input.source, input.trackId, cleanContent, ts, color, createdAt]
    )
    this.schedulePersist()
    return {
      id,
      source: input.source,
      trackId: input.trackId,
      content: cleanContent,
      timestampSec: ts,
      color,
      createdAt
    }
  }

  deleteTrackNote(noteId: string): void {
    this.db.run('DELETE FROM track_notes WHERE id = ?', [noteId])
    this.schedulePersist()
  }

  // ---- Daily Listening Duration Calendar (strictly isolated per source) ----

  recordListeningProgress(input: RecordListeningInput): void {
    const track = input.track
    if (!track || !track.id || !track.source) return
    const delta = Math.round(Number(input.deltaSec) || 0)
    const incEvent = input.incrementPlayEvent ? 1 : 0
    if (delta <= 0 && incEvent <= 0) return
    const safeDelta = Math.max(0, Math.min(300, delta))
    const dateKey =
      input.dateKey && /^\d{4}-\d{2}-\d{2}$/.test(input.dateKey)
        ? input.dateKey
        : formatLocalDateKey(new Date())
    const now = Date.now()
    const extraJson = track.extra ? JSON.stringify(track.extra) : null

    this.db.run(
      `INSERT INTO listening_daily_tracks (
        source, date_key, track_id, title, artist, album_id, album_title,
        cover_url, duration_sec, listened_sec, play_events, extra_json, last_played_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(source, date_key, track_id) DO UPDATE SET
        title = excluded.title,
        artist = excluded.artist,
        album_id = excluded.album_id,
        album_title = excluded.album_title,
        cover_url = COALESCE(excluded.cover_url, listening_daily_tracks.cover_url),
        duration_sec = CASE WHEN excluded.duration_sec > 0 THEN excluded.duration_sec ELSE listening_daily_tracks.duration_sec END,
        listened_sec = listening_daily_tracks.listened_sec + excluded.listened_sec,
        play_events = listening_daily_tracks.play_events + excluded.play_events,
        extra_json = COALESCE(excluded.extra_json, listening_daily_tracks.extra_json),
        last_played_at = excluded.last_played_at`,
      [
        track.source,
        dateKey,
        track.id,
        track.title || '未知歌曲',
        track.artist || '未知艺术家',
        track.albumId || `al-${track.id}`,
        track.albumTitle || '未知专辑',
        track.coverUrl ?? null,
        Number(track.duration) || 0,
        safeDelta,
        incEvent,
        extraJson,
        now
      ]
    )
    this.schedulePersist()
  }

  getListeningCalendarSummary(
    source: MusicSource,
    todayKeyOverride?: string
  ): ListeningCalendarSummary {
    const stmt = this.db.prepare(
      `SELECT date_key, album_id, album_title, artist, cover_url, listened_sec, last_played_at
       FROM listening_daily_tracks
       WHERE source = ? AND listened_sec > 0
       ORDER BY date_key ASC, last_played_at DESC`
    )
    stmt.bind([source])

    interface AlbumAgg {
      id: string
      title: string
      artist: string
      coverUrl?: string
      listenedSec: number
      lastPlayedAt: number
    }
    interface DayAgg {
      dateKey: string
      listenedSec: number
      trackCount: number
      albums: Map<string, AlbumAgg>
    }

    const dayMap = new Map<string, DayAgg>()
    while (stmt.step()) {
      const row = stmt.getAsObject()
      const dk = String(row.date_key)
      const sec = Number(row.listened_sec ?? 0)
      if (!dk || sec <= 0) continue

      let day = dayMap.get(dk)
      if (!day) {
        day = { dateKey: dk, listenedSec: 0, trackCount: 0, albums: new Map() }
        dayMap.set(dk, day)
      }
      day.listenedSec += sec
      day.trackCount += 1

      const albId = String(row.album_id ?? '')
      const albTitle = String(row.album_title ?? '未知专辑')
      const albKey = albId || `title:${albTitle.toLowerCase()}`
      const coverUrl = row.cover_url ? String(row.cover_url) : undefined
      const lastAt = Number(row.last_played_at ?? 0)

      const existingAlb = day.albums.get(albKey)
      if (existingAlb) {
        existingAlb.listenedSec += sec
        if (!existingAlb.coverUrl && coverUrl) existingAlb.coverUrl = coverUrl
        if (lastAt > existingAlb.lastPlayedAt) existingAlb.lastPlayedAt = lastAt
      } else {
        day.albums.set(albKey, {
          id: albId,
          title: albTitle,
          artist: String(row.artist ?? '未知艺术家'),
          coverUrl,
          listenedSec: sec,
          lastPlayedAt: lastAt
        })
      }
    }
    stmt.free()

    const days: ListeningDaySummary[] = []
    let totalListenedSec = 0
    for (const day of dayMap.values()) {
      totalListenedSec += day.listenedSec
      let topAlb: AlbumAgg | null = null
      for (const alb of day.albums.values()) {
        if (
          !topAlb ||
          alb.listenedSec > topAlb.listenedSec ||
          (alb.listenedSec === topAlb.listenedSec &&
            Boolean(alb.coverUrl) &&
            !topAlb.coverUrl) ||
          (alb.listenedSec === topAlb.listenedSec && alb.lastPlayedAt > topAlb.lastPlayedAt)
        ) {
          topAlb = alb
        }
      }
      days.push({
        dateKey: day.dateKey,
        listenedSec: day.listenedSec,
        trackCount: day.trackCount,
        topAlbumId: topAlb?.id,
        topAlbumTitle: topAlb?.title,
        topAlbumArtist: topAlb?.artist,
        topCoverUrl: topAlb?.coverUrl
      })
    }

    days.sort((a, b) => a.dateKey.localeCompare(b.dateKey))

    // Compute longest consecutive streak & active current streak (alive up to today or yesterday)
    let longestStreak = 0
    let run = 0
    let prevKey = ''
    for (const d of days) {
      if (prevKey && shiftDateKey(prevKey, 1) === d.dateKey) {
        run += 1
      } else {
        run = 1
      }
      if (run > longestStreak) longestStreak = run
      prevKey = d.dateKey
    }

    const activeSet = new Set(days.map((d) => d.dateKey))
    const todayKey =
      todayKeyOverride && /^\d{4}-\d{2}-\d{2}$/.test(todayKeyOverride)
        ? todayKeyOverride
        : formatLocalDateKey(new Date())
    let currentStreak = 0
    let cursor = activeSet.has(todayKey)
      ? todayKey
      : activeSet.has(shiftDateKey(todayKey, -1))
        ? shiftDateKey(todayKey, -1)
        : ''
    while (cursor && activeSet.has(cursor)) {
      currentStreak += 1
      cursor = shiftDateKey(cursor, -1)
    }

    return {
      source,
      totalListenedSec,
      activeDays: days.length,
      currentStreak,
      longestStreak,
      days
    }
  }

  getListeningDayDetail(source: MusicSource, dateKey: string): ListeningDayDetail {
    const stmt = this.db.prepare(
      `SELECT track_id, title, artist, album_id, album_title, cover_url,
              duration_sec, listened_sec, play_events, extra_json, last_played_at
       FROM listening_daily_tracks
       WHERE source = ? AND date_key = ? AND listened_sec > 0
       ORDER BY listened_sec DESC, last_played_at DESC`
    )
    stmt.bind([source, dateKey])

    const tracks: ListeningDayTrack[] = []
    let totalSec = 0
    const albumMap = new Map<
      string,
      {
        id: string
        title: string
        artist: string
        coverUrl?: string
        listenedSec: number
        trackCount: number
        lastPlayedAt: number
      }
    >()

    while (stmt.step()) {
      const row = stmt.getAsObject()
      const listenedSec = Number(row.listened_sec ?? 0)
      if (listenedSec <= 0) continue
      totalSec += listenedSec

      let extra: Record<string, string> | undefined
      if (row.extra_json) {
        try {
          extra = JSON.parse(String(row.extra_json)) as Record<string, string>
        } catch {
          extra = undefined
        }
      }

      const track: Track = {
        id: String(row.track_id),
        source,
        title: String(row.title ?? '未知歌曲'),
        artist: String(row.artist ?? '未知艺术家'),
        albumId: String(row.album_id ?? ''),
        albumTitle: String(row.album_title ?? '未知专辑'),
        duration: Number(row.duration_sec ?? 0),
        coverUrl: row.cover_url ? String(row.cover_url) : undefined,
        extra
      }
      const playEvents = Number(row.play_events ?? 0)
      const lastPlayedAt = Number(row.last_played_at ?? 0)
      tracks.push({ track, listenedSec, playEvents, lastPlayedAt })

      const albKey = track.albumId || `title:${track.albumTitle.toLowerCase()}`
      const existing = albumMap.get(albKey)
      if (existing) {
        existing.listenedSec += listenedSec
        existing.trackCount += 1
        if (!existing.coverUrl && track.coverUrl) existing.coverUrl = track.coverUrl
        if (lastPlayedAt > existing.lastPlayedAt) existing.lastPlayedAt = lastPlayedAt
      } else {
        albumMap.set(albKey, {
          id: track.albumId,
          title: track.albumTitle,
          artist: track.artist,
          coverUrl: track.coverUrl,
          listenedSec,
          trackCount: 1,
          lastPlayedAt
        })
      }
    }
    stmt.free()

    let topAlbum: ListeningDayDetail['topAlbum'] = null
    let bestLastPlayed = 0
    for (const alb of albumMap.values()) {
      if (
        !topAlbum ||
        alb.listenedSec > topAlbum.listenedSec ||
        (alb.listenedSec === topAlbum.listenedSec && alb.lastPlayedAt > bestLastPlayed)
      ) {
        topAlbum = {
          id: alb.id,
          title: alb.title,
          artist: alb.artist,
          coverUrl: alb.coverUrl,
          listenedSec: alb.listenedSec,
          trackCount: alb.trackCount
        }
        bestLastPlayed = alb.lastPlayedAt
      }
    }

    return {
      source,
      dateKey,
      listenedSec: totalSec,
      trackCount: tracks.length,
      topAlbum,
      tracks
    }
  }

  // ---- Historical play_counts -> listening_daily_tracks One-Time Backfill ----

  private getMetaValue(key: string): string | null {
    const stmt = this.db.prepare('SELECT value_json FROM app_settings WHERE key = ? LIMIT 1')
    stmt.bind([key])
    let val: string | null = null
    if (stmt.step()) {
      const row = stmt.getAsObject()
      if (row.value_json !== null && row.value_json !== undefined) {
        val = String(row.value_json)
      }
    }
    stmt.free()
    return val
  }

  private setMetaValue(key: string, valueJson: string, immediate = false): void {
    this.db.run(
      `INSERT INTO app_settings (key, value_json) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json`,
      [key, valueJson]
    )
    if (immediate) {
      this.flushSync()
    } else {
      this.schedulePersist()
    }
  }

  isListeningBackfillDone(source: MusicSource): boolean {
    return this.getMetaValue(`listening_backfill_v1:${source}`) !== null
  }

  markListeningBackfillDone(
    source: MusicSource,
    stats: { imported: number; unresolved: number; completedAt: number }
  ): void {
    this.setMetaValue(`listening_backfill_v1:${source}`, JSON.stringify(stats), true)
  }

  /**
   * Returns legacy play_counts rows recorded strictly before live duration tracking started
   * for `source`, excluding any (source, date_key, track_id) already present in listening_daily_tracks.
   */
  getPendingHistoricalPlays(source: MusicSource): {
    cutoffMs: number
    rows: Array<{ trackId: string; count: number; lastPlayedAt: number; dateKey: string }>
  } {
    const cutoffKey = `listening_backfill_cutoff:${source}`
    const storedCutoff = this.getMetaValue(cutoffKey)
    let cutoffMs = storedCutoff ? Number(storedCutoff) : 0

    if (!Number.isFinite(cutoffMs) || cutoffMs <= 0) {
      const minStmt = this.db.prepare(
        `SELECT MIN(last_played_at) AS min_ts
         FROM listening_daily_tracks
         WHERE source = ? AND listened_sec > 0`
      )
      minStmt.bind([source])
      let minLiveTs = 0
      if (minStmt.step()) {
        minLiveTs = Number(minStmt.getAsObject().min_ts ?? 0)
      }
      minStmt.free()
      cutoffMs = minLiveTs > 0 ? Math.max(0, minLiveTs - 1000) : Date.now()
      this.setMetaValue(cutoffKey, String(cutoffMs), true)
    }

    const existing = new Set<string>()
    const exStmt = this.db.prepare(
      'SELECT date_key, track_id FROM listening_daily_tracks WHERE source = ?'
    )
    exStmt.bind([source])
    while (exStmt.step()) {
      const r = exStmt.getAsObject()
      existing.add(`${String(r.date_key)}::${String(r.track_id)}`)
    }
    exStmt.free()

    const stmt = this.db.prepare(
      `SELECT track_id, count, last_played_at
       FROM play_counts
       WHERE source = ? AND count > 0 AND last_played_at > 0 AND last_played_at <= ?
       ORDER BY last_played_at ASC`
    )
    stmt.bind([source, cutoffMs])
    const rows: Array<{ trackId: string; count: number; lastPlayedAt: number; dateKey: string }> = []
    while (stmt.step()) {
      const row = stmt.getAsObject()
      const trackId = String(row.track_id ?? '').trim()
      const count = Number(row.count ?? 0)
      const lastPlayedAt = Number(row.last_played_at ?? 0)
      if (!trackId || count <= 0 || lastPlayedAt <= 0) continue
      const dateKey = formatLocalDateKey(new Date(lastPlayedAt))
      if (existing.has(`${dateKey}::${trackId}`)) continue
      rows.push({ trackId, count, lastPlayedAt, dateKey })
    }
    stmt.free()

    return { cutoffMs, rows }
  }

  /**
   * Idempotently inserts backfilled historical listening entries without ever touching
   * or double-counting existing live-tracked rows (uses INSERT OR IGNORE).
   */
  insertHistoricalListeningRows(
    rows: Array<{
      track: Track
      dateKey: string
      listenedSec: number
      playEvents: number
      lastPlayedAt: number
    }>
  ): number {
    if (rows.length === 0) return 0
    let inserted = 0
    this.db.run('BEGIN TRANSACTION')
    try {
      const stmt = this.db.prepare(
        `INSERT OR IGNORE INTO listening_daily_tracks (
          source, date_key, track_id, title, artist, album_id, album_title,
          cover_url, duration_sec, listened_sec, play_events, extra_json, last_played_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      for (const item of rows) {
        const track = item.track
        if (!track || !track.id || !track.source) continue
        if (!/^\d{4}-\d{2}-\d{2}$/.test(item.dateKey)) continue
        const listenedSec = Math.max(1, Math.round(item.listenedSec))
        const playEvents = Math.max(1, Math.round(item.playEvents))
        const extraJson = track.extra ? JSON.stringify(track.extra) : null
        stmt.run([
          track.source,
          item.dateKey,
          track.id,
          track.title || '未知歌曲',
          track.artist || '未知艺术家',
          track.albumId || `al-${track.id}`,
          track.albumTitle || '未知专辑',
          track.coverUrl ?? null,
          Number(track.duration) || 0,
          listenedSec,
          playEvents,
          extraJson,
          Math.max(1, Math.round(item.lastPlayedAt))
        ])
        inserted += 1
      }
      stmt.free()
      this.db.run('COMMIT')
    } catch (err) {
      this.db.run('ROLLBACK')
      throw err
    }
    this.flushSync()
    return inserted
  }
}
