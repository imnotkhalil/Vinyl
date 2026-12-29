import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterEach, describe, expect, it } from 'vitest'
import { VinylDatabase } from '../src/main/storage/database'

const tempDirs: string[] = []

function makeTempDbPath(): string {
  const dir = mkdtempSync(join(tmpdir(), 'vinyl-db-test-'))
  tempDirs.push(dir)
  return join(dir, 'vinyl.sqlite')
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop()!
    rmSync(d, { recursive: true, force: true })
  }
})

describe('VinylDatabase (sql.js)', () => {
  it('persists folders, tracks, play counts, and custom settings across reloads', async () => {
    const dbPath = makeTempDbPath()
    const db = new VinylDatabase(dbPath)
    await db.init()

    db.addLocalFolder('D:\\Music')
    db.upsertLocalTracks([
      {
        id: 't1',
        filePath: 'D:\\Music\\Style.flac',
        folderPath: 'D:\\Music',
        mtimeMs: 123456,
        title: 'Style',
        artist: 'Taylor Swift',
        albumId: 'al-1989',
        albumTitle: '1989',
        year: 2023,
        genre: 'Pop',
        trackNo: 3,
        duration: 231,
        liked: false
      }
    ])

    expect(db.incrementPlayCount('local', 't1')).toBe(1)
    expect(db.incrementPlayCount('local', 't1')).toBe(2)
    db.saveSettings({ audioQuality: 'hires', vinylMaterial: 'frosted', lastSource: 'qq' })
    db.flushSync()
    db.close()

    // Reload from disk
    const db2 = new VinylDatabase(dbPath)
    await db2.init()
    expect(db2.getLocalFolders()).toHaveLength(1)
    const tracks = db2.getAllLocalTracks()
    expect(tracks).toHaveLength(1)
    expect(tracks[0].playCount).toBe(2)
    expect(db2.getSettings().audioQuality).toBe('hires')
    expect(db2.getSettings().vinylMaterial).toBe('frosted')
    expect(db2.getSettings().lastSource).toBe('qq')
    db2.close()
  })

  it('tracks per-source daily listening duration, streaks, top album, and day track archive', async () => {
    const dbPath = makeTempDbPath()
    const db = new VinylDatabase(dbPath)
    await db.init()

    const qqTrackA = {
      id: 'qq-1',
      source: 'qq' as const,
      title: '晴天',
      artist: '周杰伦',
      albumId: 'al-yhm',
      albumTitle: '叶惠美',
      duration: 269,
      coverUrl: 'https://example.com/yhm.jpg',
      extra: { songmid: '0039MnYb0qxYhV' }
    }
    const qqTrackB = {
      id: 'qq-2',
      source: 'qq' as const,
      title: '以父之名',
      artist: '周杰伦',
      albumId: 'al-yhm',
      albumTitle: '叶惠美',
      duration: 342,
      coverUrl: 'https://example.com/yhm.jpg'
    }
    const qqTrackC = {
      id: 'qq-3',
      source: 'qq' as const,
      title: '夜曲',
      artist: '周杰伦',
      albumId: 'al-sy',
      albumTitle: '十一月的萧邦',
      duration: 226,
      coverUrl: 'https://example.com/sy.jpg'
    }
    const appleTrack = {
      id: 'i.am1',
      source: 'apple' as const,
      title: 'Cruel Summer',
      artist: 'Taylor Swift',
      albumId: 'am-lover',
      albumTitle: 'Lover',
      duration: 178,
      coverUrl: 'https://example.com/lover.jpg'
    }

    // 3 consecutive days on QQ Music + 1 day on Apple Music (strict isolation)
    db.recordListeningProgress({ track: qqTrackC, deltaSec: 200, dateKey: '2026-12-23', incrementPlayEvent: true })
    db.recordListeningProgress({ track: qqTrackA, deltaSec: 180, dateKey: '2026-12-24', incrementPlayEvent: true })
    db.recordListeningProgress({ track: qqTrackC, deltaSec: 240, dateKey: '2026-12-25', incrementPlayEvent: true })
    db.recordListeningProgress({ track: qqTrackA, deltaSec: 150, dateKey: '2026-12-25', incrementPlayEvent: true })
    db.recordListeningProgress({ track: qqTrackB, deltaSec: 160, dateKey: '2026-12-25', incrementPlayEvent: true })
    db.recordListeningProgress({ track: appleTrack, deltaSec: 300, dateKey: '2026-12-25', incrementPlayEvent: true })

    const qqCal = db.getListeningCalendarSummary('qq', '2026-12-25')
    expect(qqCal.totalListenedSec).toBe(930)
    expect(qqCal.activeDays).toBe(3)
    expect(qqCal.currentStreak).toBe(3)
    expect(qqCal.longestStreak).toBe(3)

    // On 2026-12-25, 叶惠美 (150 + 160 = 310s) beats 十一月的萧邦 (240s) as top album!
    const day25Summary = qqCal.days.find((d) => d.dateKey === '2026-12-25')
    expect(day25Summary?.topAlbumId).toBe('al-yhm')
    expect(day25Summary?.topCoverUrl).toBe('https://example.com/yhm.jpg')

    const day25Detail = db.getListeningDayDetail('qq', '2026-12-25')
    expect(day25Detail.listenedSec).toBe(550)
    expect(day25Detail.topAlbum?.title).toBe('叶惠美')
    expect(day25Detail.topAlbum?.listenedSec).toBe(310)
    expect(day25Detail.tracks[0].track.id).toBe('qq-3') // single track with highest duration (240s)
    expect(day25Detail.tracks.find((t) => t.track.id === 'qq-1')?.track.extra?.songmid).toBe(
      '0039MnYb0qxYhV'
    )

    // Verify Apple Music calendar is strictly isolated from QQ Music
    const amCal = db.getListeningCalendarSummary('apple', '2026-12-25')
    expect(amCal.totalListenedSec).toBe(300)
    expect(amCal.activeDays).toBe(1)
    expect(amCal.days[0].topAlbumTitle).toBe('Lover')
    db.close()
  })

  it('backfills legacy play_counts before live cutoff without overwriting live tracked rows', async () => {
    const dbPath = makeTempDbPath()
    const db = new VinylDatabase(dbPath)
    await db.init()

    // Seed live tracked row on 2026-12-26 first (simulates real-time playback after upgrade)
    const liveTrack = {
      id: 'qq-live',
      source: 'qq' as const,
      title: '我不配',
      artist: '周杰伦',
      albumId: 'al-whm',
      albumTitle: '我很忙',
      duration: 288,
      coverUrl: 'https://example.com/whm.jpg'
    }
    db.recordListeningProgress({
      track: liveTrack,
      deltaSec: 120,
      dateKey: '2026-12-26',
      incrementPlayEvent: true
    })

    // Seed legacy play_counts strictly before live cutoff (2026-12-24 & 2026-12-25) plus one after cutoff
    const dec24Ms = new Date(2026, 11, 24, 21, 0, 0).getTime()
    const dec25Ms = new Date(2026, 11, 25, 22, 0, 0).getTime()
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const rawDb = (db as any).db
    rawDb.run(
      'INSERT INTO play_counts (source, track_id, count, last_played_at) VALUES (?, ?, ?, ?)',
      ['qq', 'qq-old-1', 3, dec24Ms]
    )
    rawDb.run(
      'INSERT INTO play_counts (source, track_id, count, last_played_at) VALUES (?, ?, ?, ?)',
      ['qq', 'qq-old-2', 2, dec25Ms]
    )
    // Also insert a play_count with timestamp AFTER live tracking began — must NOT be picked up!
    rawDb.run(
      'INSERT INTO play_counts (source, track_id, count, last_played_at) VALUES (?, ?, ?, ?)',
      ['qq', 'qq-live', 5, Date.now() + 60_000]
    )

    expect(db.isListeningBackfillDone('qq')).toBe(false)
    const pending = db.getPendingHistoricalPlays('qq')
    expect(pending.rows.map((r) => r.trackId)).toEqual(['qq-old-1', 'qq-old-2'])
    expect(pending.rows[0].dateKey).toBe('2026-12-24')
    expect(pending.rows[1].dateKey).toBe('2026-12-25')

    const inserted = db.insertHistoricalListeningRows([
      {
        track: {
          id: 'qq-old-1',
          source: 'qq',
          title: '晴天',
          artist: '周杰伦',
          albumId: 'al-yhm',
          albumTitle: '叶惠美',
          duration: 269,
          coverUrl: 'https://example.com/yhm.jpg'
        },
        dateKey: '2026-12-24',
        listenedSec: 269 * 3,
        playEvents: 3,
        lastPlayedAt: dec24Ms
      },
      {
        track: {
          id: 'qq-old-2',
          source: 'qq',
          title: '夜曲',
          artist: '周杰伦',
          albumId: 'al-sy',
          albumTitle: '十一月的萧邦',
          duration: 226,
          coverUrl: 'https://example.com/sy.jpg'
        },
        dateKey: '2026-12-25',
        listenedSec: 226 * 2,
        playEvents: 2,
        lastPlayedAt: dec25Ms
      },
      // Attempt to overwrite existing live row — INSERT OR IGNORE must preserve original 120s
      {
        track: liveTrack,
        dateKey: '2026-12-26',
        listenedSec: 9999,
        playEvents: 99,
        lastPlayedAt: dec25Ms
      }
    ])
    expect(inserted).toBe(3)
    db.markListeningBackfillDone('qq', { imported: 2, unresolved: 0, completedAt: Date.now() })
    expect(db.isListeningBackfillDone('qq')).toBe(true)

    const summary = db.getListeningCalendarSummary('qq', '2026-12-26')
    expect(summary.activeDays).toBe(3)
    expect(summary.currentStreak).toBe(3)
    expect(summary.totalListenedSec).toBe(269 * 3 + 226 * 2 + 120)
    expect(db.getListeningDayDetail('qq', '2026-12-26').listenedSec).toBe(120)

    // Re-running pending check returns empty since both historical rows now exist
    expect(db.getPendingHistoricalPlays('qq').rows).toHaveLength(0)
    db.close()
  })
})
