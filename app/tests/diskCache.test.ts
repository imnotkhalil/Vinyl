import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterEach, describe, expect, it } from 'vitest'
import { DiskCache } from '../src/main/storage/diskCache'

const dirs: string[] = []

afterEach(() => {
  while (dirs.length > 0) {
    rmSync(dirs.pop()!, { recursive: true, force: true })
  }
})

describe('DiskCache', () => {
  it('stores covers/lyrics, reports stats, and evicts oldest files above maxBytes', () => {
    const dir = mkdtempSync(join(tmpdir(), 'vinyl-cache-test-'))
    dirs.push(dir)
    const cache = new DiskCache(dir, 1024)

    const coverFile = cache.putCover('c1', Buffer.alloc(400, 1), 'jpg')
    expect(cache.getCoverPath(coverFile)).not.toBeNull()
    cache.putLyric('song-1', '[00:01.00]Hello')
    expect(cache.getLyric('song-1')).toBe('[00:01.00]Hello')

    // Trigger eviction
    cache.putCover('c2', Buffer.alloc(700, 2), 'jpg')
    const stats = cache.getStats()
    expect(stats.totalBytes).toBeLessThanOrEqual(1024)

    const cleared = cache.clear()
    expect(cleared.totalBytes).toBe(0)
  })
})
