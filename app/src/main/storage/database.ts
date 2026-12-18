import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'fs'
import { dirname, join } from 'path'
import initSqlJs, { type Database, type SqlJsStatic } from 'sql.js'
import {
  DEFAULT_APP_SETTINGS,
  DEFAULT_AUDIO_DSP,
  DEFAULT_DESKTOP_LYRICS,
  type AppSettings,
  type LocalFolderInfo,
  type MusicSource,
  type Track,
  type TrackNote,
  type TrackNoteColor
} from '../../shared/types'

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
        ...(process.platform === 'darwin' ? {
          playPause: 'Control+Command+P',
          nextTrack: 'Control+Command+Right',
          prevTrack: 'Control+Command+Left'
        } : {}),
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
}
