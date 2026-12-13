import { spawn, type ChildProcessByStdio } from 'child_process'
import { existsSync, mkdirSync } from 'fs'
import { dirname, join } from 'path'
import type { Readable, Writable } from 'stream'
import { app, shell } from 'electron'
import type { PlayerSnapshot } from '../shared/types'
import { DiskCache } from './storage/diskCache'
import type { RemotePlayerCommand } from './windowManager'

interface SmtcCallbacks {
  onCommand: (cmd: RemotePlayerCommand) => void
  onSeek?: (positionSec: number) => void
}

function buildHdCoverCandidates(url: string): string[] {
  const out: string[] = []
  if (url.includes('y.gtimg.cn/music/photo_new/T002R')) {
    out.push(url.replace(/T002R\d+x\d+M000/, 'T002R1200x1200M000'))
    out.push(url.replace(/T002R\d+x\d+M000/, 'T002R800x800M000'))
    out.push(url.replace(/T002R\d+x\d+M000/, 'T002R500x500M000'))
  } else if (url.includes('music.126.net')) {
    if (url.includes('?param=')) {
      out.push(url.replace(/\?param=\d+y\d+/, '?param=1400y1400'))
      out.push(url.replace(/\?param=\d+y\d+/, '?param=800y800'))
    } else {
      out.push(`${url}?param=1400y1400`)
    }
  } else if (url.includes('{size}')) {
    out.push(url.replace('{size}', '480'))
  } else if (/\/\d+x\d+bb\./i.test(url)) {
    out.push(url.replace(/\/\d+x\d+bb\./i, '/1000x1000bb.'))
  }
  out.push(url)
  return Array.from(new Set(out))
}

function resolveBridgeBinaryPath(): string | null {
  const candidates = [
    join(process.resourcesPath, 'VinylSmtcBridge.exe'),
    join(app.getAppPath(), 'build', 'VinylSmtcBridge.exe'),
    join(__dirname, '../../build/VinylSmtcBridge.exe')
  ]
  for (const p of candidates) {
    if (existsSync(p)) return p
  }
  return null
}

function resolveBrandIconIcoPath(): string {
  const candidates = [
    join(process.resourcesPath, 'icon.ico'),
    join(app.getAppPath(), 'build', 'icon.ico'),
    join(__dirname, '../../build/icon.ico')
  ]
  for (const p of candidates) {
    if (existsSync(p)) return p
  }
  return process.execPath
}

/**
 * Windows 11 Quick Settings / SMTC resolves unpackaged Win32 app names & icons via a Start Menu
 * shortcut stamped with matching System.AppUserModel.ID ("com.vinyl.desktop").
 */
function ensureStartMenuAumidShortcut(aumid: string): void {
  if (process.platform !== 'win32') return
  try {
    const programsDir = join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs')
    mkdirSync(programsDir, { recursive: true })
    const shortcutPath = join(programsDir, 'Vinyl.lnk')
    const icoPath = resolveBrandIconIcoPath()
    const op = existsSync(shortcutPath) ? 'replace' : 'create'
    const ok = shell.writeShortcutLink(shortcutPath, op, {
      target: process.execPath,
      cwd: dirname(process.execPath),
      appUserModelId: aumid,
      description: 'Vinyl',
      icon: icoPath,
      iconIndex: 0
    })
    if (!ok) {
      shell.writeShortcutLink(shortcutPath, 'create', {
        target: process.execPath,
        cwd: dirname(process.execPath),
        appUserModelId: aumid,
        description: 'Vinyl',
        icon: icoPath,
        iconIndex: 0
      })
    }
  } catch {
    // non-fatal if Start Menu folder is restricted
  }
}

function resolveBrandIconPath(): string {
  const candidates = [
    join(process.resourcesPath, 'icon.png'),
    join(app.getAppPath(), 'build', 'icon.png'),
    join(__dirname, '../../build/icon.png'),
    join(process.resourcesPath, 'icon.ico'),
    join(app.getAppPath(), 'build', 'icon.ico')
  ]
  for (const p of candidates) {
    if (existsSync(p)) return p
  }
  return ''
}

/**
 * Native Windows 11 System Media Transport Controls (SMTC) publisher:
 * - Bypasses Chromium's hardcoded 200x200 MediaSession artwork cap by handing Windows WinRT
 *   the raw local 1200x1200 / 800x800 HD cover file via RandomAccessStreamReference.CreateFromFile.
 * - Registers HKCU\Software\Classes\AppUserModelId\com.vinyl.desktop ("Vinyl" + icon.png)
 *   so Windows 11 Control Center displays crisp "Vinyl" branding instead of "未知应用".
 */
export class WindowsSmtcService {
  private proc: ChildProcessByStdio<Writable, Readable, null> | null = null
  private ready = false
  private disposed = false
  private stdoutBuffer = ''
  private lastMetaSig = ''
  private lastTimelineSentMs = 0
  private resolveSeq = 0
  private coverPathMemo = new Map<string, string>()
  private pendingUpdate: Record<string, unknown> | null = null

  constructor(
    private readonly cache: DiskCache,
    private readonly callbacks: SmtcCallbacks
  ) {}

  start(): void {
    if (process.platform !== 'win32' || this.proc || this.disposed) return
    const binPath = resolveBridgeBinaryPath()
    if (!binPath) return

    ensureStartMenuAumidShortcut('com.vinyl.app')

    const iconPath = resolveBrandIconPath()
    const args = ['--aumid', 'com.vinyl.app', '--name', 'Vinyl']
    if (iconPath) {
      args.push('--icon', iconPath)
    }

    try {
      const child = spawn(binPath, args, {
        stdio: ['pipe', 'pipe', 'ignore'],
        windowsHide: true
      })
      this.proc = child

      child.stdout.on('data', (chunk: Buffer) => {
        this.stdoutBuffer += chunk.toString('utf-8')
        let nl = this.stdoutBuffer.indexOf('\n')
        while (nl >= 0) {
          const line = this.stdoutBuffer.slice(0, nl).trim()
          this.stdoutBuffer = this.stdoutBuffer.slice(nl + 1)
          if (line) this.handleBridgeLine(line)
          nl = this.stdoutBuffer.indexOf('\n')
        }
      })

      child.on('exit', () => {
        if (this.proc === child) {
          this.proc = null
          this.ready = false
        }
      })
      child.on('error', () => {
        if (this.proc === child) {
          this.proc = null
          this.ready = false
        }
      })
    } catch {
      this.proc = null
    }
  }

  private handleBridgeLine(line: string): void {
    try {
      const msg = JSON.parse(line) as { event?: string; detail?: string }
      if (msg.event === 'ready') {
        this.ready = true
        if (this.pendingUpdate) {
          this.sendJson(this.pendingUpdate)
          this.pendingUpdate = null
        }
        return
      }
      if (msg.event === 'play') this.callbacks.onCommand('play')
      else if (msg.event === 'pause') this.callbacks.onCommand('pause')
      else if (msg.event === 'next') this.callbacks.onCommand('next')
      else if (msg.event === 'prev') this.callbacks.onCommand('prev')
      else if (msg.event === 'focus') this.callbacks.onCommand('openMain')
      else if (msg.event === 'seek' && msg.detail && this.callbacks.onSeek) {
        const sec = Number(msg.detail)
        if (Number.isFinite(sec) && sec >= 0) {
          this.callbacks.onSeek(sec)
        }
      }
    } catch {
      // ignore malformed bridge output
    }
  }

  private sendJson(obj: Record<string, unknown>): void {
    if (!this.proc || this.proc.killed || !this.proc.stdin.writable) {
      if (obj.cmd === 'update') this.pendingUpdate = obj
      return
    }
    if (!this.ready) {
      if (obj.cmd === 'update') this.pendingUpdate = obj
      return
    }
    try {
      this.proc.stdin.write(JSON.stringify(obj) + '\n')
    } catch {
      // ignore closed pipe
    }
  }

  private async resolveHdLocalCoverPath(coverUrl?: string): Promise<string> {
    if (!coverUrl) return ''
    const trimmed = coverUrl.trim()
    if (!trimmed) return ''

    const memo = this.coverPathMemo.get(trimmed)
    if (memo && existsSync(memo)) return memo

    // Local cover cached via custom protocol: vinyl-local://cover/<fileName>
    if (trimmed.startsWith('vinyl-local://cover/')) {
      const fileName = decodeURIComponent(trimmed.slice('vinyl-local://cover/'.length).replace(/^\/+/, ''))
      const localPath = this.cache.getCoverPath(fileName)
      if (localPath && existsSync(localPath)) {
        this.rememberCoverPath(trimmed, localPath)
        return localPath
      }
      return ''
    }

    if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
      const candidates = buildHdCoverCandidates(trimmed)
      for (const candidate of candidates) {
        const hash = DiskCache.hashKey(`smtc-hd:${candidate}`)
        for (const ext of ['jpg', 'png', 'webp']) {
          const existing = this.cache.getCoverPath(`${hash}.${ext}`)
          if (existing && existsSync(existing)) {
            this.rememberCoverPath(trimmed, existing)
            return existing
          }
        }
        try {
          const headers: Record<string, string> = {
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36'
          }
          if (candidate.includes('gtimg.cn') || candidate.includes('qq.com')) {
            headers.Referer = 'https://y.qq.com/'
          } else if (candidate.includes('126.net') || candidate.includes('163.com')) {
            headers.Referer = 'https://music.163.com/'
          }
          const resp = await fetch(candidate, { headers })
          if (!resp.ok) continue
          const buf = Buffer.from(await resp.arrayBuffer())
          // Guard against tiny error placeholder images (< 4 KB)
          if (buf.length < 4096) continue
          const ct = (resp.headers.get('content-type') || '').toLowerCase()
          const ext = ct.includes('png') ? 'png' : ct.includes('webp') ? 'webp' : 'jpg'
          const savedName = this.cache.putCover(hash, buf, ext)
          const savedPath = this.cache.getCoverPath(savedName)
          if (savedPath && existsSync(savedPath)) {
            this.rememberCoverPath(trimmed, savedPath)
            return savedPath
          }
        } catch {
          // try next resolution candidate
        }
      }
    }

    return ''
  }

  private rememberCoverPath(key: string, fullPath: string): void {
    if (this.coverPathMemo.size >= 80) {
      const oldest = this.coverPathMemo.keys().next().value
      if (oldest) this.coverPathMemo.delete(oldest)
    }
    this.coverPathMemo.set(key, fullPath)
  }

  updateSnapshot(snapshot: PlayerSnapshot): void {
    if (process.platform !== 'win32' || this.disposed) return
    if (!this.proc) this.start()

    const track = snapshot.track
    if (!track) {
      if (this.lastMetaSig !== '__EMPTY__') {
        this.lastMetaSig = '__EMPTY__'
        this.sendJson({ cmd: 'update', clear: true })
      }
      return
    }

    const status = snapshot.isPlaying ? 'playing' : 'paused'
    const coverUrl = track.coverUrl?.trim() || ''
    const cachedCoverPath = coverUrl ? this.coverPathMemo.get(coverUrl) ?? '' : ''
    const sig = `${track.id}|${track.title}|${track.artist}|${track.albumTitle}|${coverUrl}|${status}`

    if (sig !== this.lastMetaSig) {
      this.lastMetaSig = sig
      const seq = ++this.resolveSeq

      this.sendJson({
        cmd: 'update',
        title: track.title || 'Vinyl',
        artist: track.artist || '未知艺人',
        album: track.albumTitle || '',
        status,
        coverPath: cachedCoverPath && existsSync(cachedCoverPath) ? cachedCoverPath : ''
      })

      if (coverUrl && (!cachedCoverPath || !existsSync(cachedCoverPath))) {
        void this.resolveHdLocalCoverPath(coverUrl).then((hdPath) => {
          if (!hdPath || this.resolveSeq !== seq || this.disposed) return
          this.sendJson({
            cmd: 'update',
            title: track.title || 'Vinyl',
            artist: track.artist || '未知艺人',
            album: track.albumTitle || '',
            status,
            coverPath: hdPath
          })
        })
      }
    }

    const now = Date.now()
    if (snapshot.duration > 0 && now - this.lastTimelineSentMs >= 1800) {
      this.lastTimelineSentMs = now
      this.sendJson({
        cmd: 'timeline',
        duration: snapshot.duration,
        position: Math.max(0, Math.min(snapshot.duration, snapshot.currentTime || 0))
      })
    }
  }

  dispose(): void {
    this.disposed = true
    if (!this.proc) return
    const p = this.proc
    this.proc = null
    this.ready = false
    try {
      if (p.stdin.writable) {
        p.stdin.write('{"cmd":"quit"}\n')
        p.stdin.end()
      }
    } catch {
      // ignore
    }
    setTimeout(() => {
      try {
        if (!p.killed) p.kill()
      } catch {
        // ignore
      }
    }, 300)
  }
}
