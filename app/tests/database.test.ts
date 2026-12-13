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
})
