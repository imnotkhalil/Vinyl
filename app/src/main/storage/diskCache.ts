import { createHash } from 'crypto'
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  unlinkSync,
  utimesSync,
  writeFileSync
} from 'fs'
import { join } from 'path'
import type { CacheStats } from '../../shared/types'

export class DiskCache {
  private readonly coversDir: string
  private readonly lyricsDir: string
  private readonly maxBytes: number

  constructor(baseDir: string, maxBytes = 250 * 1024 * 1024) {
    this.coversDir = join(baseDir, 'covers')
    this.lyricsDir = join(baseDir, 'lyrics')
    this.maxBytes = maxBytes
    mkdirSync(this.coversDir, { recursive: true })
    mkdirSync(this.lyricsDir, { recursive: true })
  }

  static hashKey(input: string): string {
    return createHash('sha256').update(input).digest('hex').slice(0, 24)
  }

  putCover(key: string, data: Buffer, ext = 'jpg'): string {
    const safeExt = ext.replace(/[^a-z0-9]/gi, '').toLowerCase() || 'jpg'
    const fileName = `${key}.${safeExt}`
    const fullPath = join(this.coversDir, fileName)
    if (!existsSync(fullPath)) {
      writeFileSync(fullPath, data)
      this.evictIfNeeded()
    } else {
      this.touch(fullPath)
    }
    return fileName
  }

  getCoverPath(fileName: string): string | null {
    const safeName = fileName.replace(/[\\/]/g, '')
    const fullPath = join(this.coversDir, safeName)
    if (existsSync(fullPath)) {
      this.touch(fullPath)
      return fullPath
    }
    return null
  }

  putLyric(key: string, content: string): void {
    const filePath = join(this.lyricsDir, `${DiskCache.hashKey(key)}.lrc`)
    writeFileSync(filePath, content, 'utf-8')
    this.evictIfNeeded()
  }

  getLyric(key: string): string | null {
    const filePath = join(this.lyricsDir, `${DiskCache.hashKey(key)}.lrc`)
    if (!existsSync(filePath)) return null
    this.touch(filePath)
    return readFileSync(filePath, 'utf-8')
  }

  getStats(): CacheStats {
    const coverFiles = this.listFiles(this.coversDir)
    const lyricFiles = this.listFiles(this.lyricsDir)
    const totalBytes =
      coverFiles.reduce((acc, f) => acc + f.size, 0) +
      lyricFiles.reduce((acc, f) => acc + f.size, 0)
    return {
      coverCount: coverFiles.length,
      lyricCount: lyricFiles.length,
      totalBytes
    }
  }

  clear(): CacheStats {
    for (const f of [...this.listFiles(this.coversDir), ...this.listFiles(this.lyricsDir)]) {
      try {
        unlinkSync(f.path)
      } catch {
        // ignore locked files
      }
    }
    return this.getStats()
  }

  private touch(filePath: string): void {
    try {
      const now = new Date()
      utimesSync(filePath, now, now)
    } catch {
      // ignore
    }
  }

  private listFiles(dir: string): Array<{ path: string; size: number; mtimeMs: number }> {
    if (!existsSync(dir)) return []
    const out: Array<{ path: string; size: number; mtimeMs: number }> = []
    for (const name of readdirSync(dir)) {
      const full = join(dir, name)
      try {
        const st = statSync(full)
        if (st.isFile()) {
          out.push({ path: full, size: st.size, mtimeMs: st.mtimeMs })
        }
      } catch {
        // ignore
      }
    }
    return out
  }

  private evictIfNeeded(): void {
    const all = [...this.listFiles(this.coversDir), ...this.listFiles(this.lyricsDir)]
    let total = all.reduce((sum, f) => sum + f.size, 0)
    if (total <= this.maxBytes) return

    all.sort((a, b) => a.mtimeMs - b.mtimeMs)
    const target = Math.floor(this.maxBytes * 0.8)
    for (const file of all) {
      if (total <= target) break
      try {
        unlinkSync(file.path)
        total -= file.size
      } catch {
        // ignore
      }
    }
  }
}
