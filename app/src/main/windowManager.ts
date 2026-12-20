import { existsSync } from 'fs'
import { deflateSync } from 'zlib'
import { join } from 'path'
import {
  app,
  BrowserWindow,
  globalShortcut,
  Menu,
  nativeImage,
  nativeTheme,
  screen,
  Tray,
  type NativeImage
} from 'electron'
import { islandBounds, menuBarDisc } from './macOS'
import type { VinylDatabase } from './storage/database'
import {
  DEFAULT_APP_SETTINGS,
  DEFAULT_DESKTOP_LYRICS,
  DEFAULT_PALETTE,
  type AppSettings,
  type DesktopLyricsSettings,
  type DesktopLyricsSnapshot,
  type LyricLine,
  type MusicSource,
  type PlayerSnapshot,
  type ScanProgressEvent
} from '../shared/types'

/**
 * Loads our high-resolution luxury Vinyl app icon (build/icon.png), falling back to a matching
 * obsidian + champagne-gold procedural vinyl disc so Tray and Window icons always render cleanly.
 */
function createVinylIconImage(): NativeImage {
  const candidates = [
    join(app.getAppPath(), 'build', 'icon.png'),
    join(process.resourcesPath, 'icon.png'),
    join(process.resourcesPath, 'build', 'icon.png'),
    join(__dirname, '../../build/icon.png')
  ]
  for (const p of candidates) {
    if (existsSync(p)) {
      const img = nativeImage.createFromPath(p)
      if (!img.isEmpty()) return img
    }
  }

  const size = 32
  const raw = Buffer.alloc(size * (size * 4 + 1))
  const cx = (size - 1) / 2
  const cy = (size - 1) / 2

  for (let y = 0; y < size; y++) {
    const rowStart = y * (size * 4 + 1)
    raw[rowStart] = 0 // filter byte
    for (let x = 0; x < size; x++) {
      const dx = x - cx
      const dy = y - cy
      const r = Math.sqrt(dx * dx + dy * dy)
      const px = rowStart + 1 + x * 4

      if (r > 15.2) {
        raw[px] = 0
        raw[px + 1] = 0
        raw[px + 2] = 0
        raw[px + 3] = 0
      } else if (r < 2.2) {
        raw[px] = 14
        raw[px + 1] = 15
        raw[px + 2] = 19
        raw[px + 3] = 255
      } else if (r < 5.8) {
        // Brushed champagne center label
        raw[px] = 222
        raw[px + 1] = 194
        raw[px + 2] = 146
        raw[px + 3] = 255
      } else {
        // Satin obsidian vinyl body with micro-grooves + platinum sheen
        const groove = Math.sin(r * 4.5) * 6
        const angle = Math.atan2(dy, dx)
        const sheen = Math.pow(Math.max(0, Math.cos(angle * 2 + 1.15)), 4) * 42
        raw[px] = Math.min(255, Math.max(0, Math.round(18 + groove + sheen)))
        raw[px + 1] = Math.min(255, Math.max(0, Math.round(19 + groove + sheen * 0.96)))
        raw[px + 2] = Math.min(255, Math.max(0, Math.round(23 + groove + sheen * 0.92)))
        raw[px + 3] = 255
      }
    }
  }

  const crcTable = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
    crcTable[n] = c >>> 0
  }
  const crc32 = (buf: Buffer): number => {
    let c = 0xffffffff
    for (let i = 0; i < buf.length; i++) {
      c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
    }
    return (c ^ 0xffffffff) >>> 0
  }
  const makeChunk = (type: string, data: Buffer): Buffer => {
    const len = Buffer.alloc(4)
    len.writeUInt32BE(data.length, 0)
    const typeBuf = Buffer.from(type, 'ascii')
    const crcBuf = Buffer.alloc(4)
    crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0)
    return Buffer.concat([len, typeBuf, data, crcBuf])
  }

  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 6 // RGBA
  ihdr[10] = 0
  ihdr[11] = 0
  ihdr[12] = 0

  const png = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', deflateSync(raw)),
    makeChunk('IEND', Buffer.alloc(0))
  ])
  return nativeImage.createFromBuffer(png)
}

export type RemotePlayerCommand =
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

export interface IslandLyricsPayload {
  lines: LyricLine[]
  showTranslation: boolean
  lyricOffsetSec: number
}

export interface IslandDockState {
  docked: boolean
  magnetPreview: boolean
  justSnapped?: boolean
}

interface SmtcSink {
  updateSnapshot: (snapshot: PlayerSnapshot) => void
}

export class WindowManager {
  private mainWindow: BrowserWindow | null = null
  private miniWindow: BrowserWindow | null = null
  private islandWindow: BrowserWindow | null = null
  private lyricsWindow: BrowserWindow | null = null
  private tray: Tray | null = null
  private smtc: SmtcSink | null = null
  private isQuitting = false
  private minimizeToTray = true
  private miniWidgetSize = 220
  private miniResizeSession: { cx: number; cy: number } | null = null
  private lastHotkeysJson = ''
  private lastTraySig = ''
  private lyricsLocked = false
  private lastSettings: AppSettings = DEFAULT_APP_SETTINGS
  private lastIslandPos: { x: number; y: number } | null = null
  private islandDocked = true
  private islandMagnetPreview = false
  private islandSnapTimer: NodeJS.Timeout | null = null
  private islandDragTimer: NodeJS.Timeout | null = null
  private islandDragOffset: { x: number; y: number } | null = null
  private remoteNavSeq = 0
  private pendingRemoteNav: {
    seq: number
    reveal: () => void
    timer: NodeJS.Timeout
  } | null = null
  private lastIslandLyrics: IslandLyricsPayload = {
    lines: [],
    showTranslation: true,
    lyricOffsetSec: 0
  }
  private readonly icon: NativeImage
  private lastSnapshot: PlayerSnapshot = {
    track: null,
    isPlaying: false,
    currentTime: 0,
    duration: 0,
    vinylMaterial: 'tinted',
    palette: DEFAULT_PALETTE
  }
  private lastLyricsSnapshot: DesktopLyricsSnapshot = {
    track: null,
    isPlaying: false,
    currentTime: 0,
    duration: 0,
    syncedAt: Date.now(),
    lines: [],
    lyricOffsetSec: 0,
    streamOffsetSec: 0,
    palette: DEFAULT_PALETTE,
    settings: DEFAULT_DESKTOP_LYRICS
  }

  constructor(private readonly preferences: Pick<VinylDatabase, 'getSettings' | 'saveSettings'>) {
    this.icon = createVinylIconImage()
  }

  setQuitting(value: boolean): void {
    this.isQuitting = value
  }

  attachSmtc(smtc: SmtcSink): void {
    this.smtc = smtc
    this.smtc.updateSnapshot(this.lastSnapshot)
  }

  getMainWindow(): BrowserWindow | null {
    return this.mainWindow
  }

  getSnapshot(): PlayerSnapshot {
    return this.lastSnapshot
  }

  private getRendererUrl(hash = ''): string | null {
    const devUrl = process.env['ELECTRON_RENDERER_URL']
    if (devUrl) {
      return hash ? `${devUrl}#${hash}` : devUrl
    }
    return null
  }

  createMainWindow(settings: AppSettings): BrowserWindow {
    this.lastSettings = settings
    this.lyricsLocked = settings.desktopLyrics?.locked ?? false
    this.minimizeToTray = settings.minimizeToTray
    this.miniWidgetSize = Math.max(140, Math.min(360, settings.miniWidgetSize || 220))
    const themeMode = settings.themeMode ?? 'dark'
    nativeTheme.themeSource = themeMode
    const initialBg = nativeTheme.shouldUseDarkColors ? '#14181f' : '#f3f4f7'
    const win = new BrowserWindow({
      width: 1280,
      height: 800,
      minWidth: 960,
      minHeight: 620,
      ...(process.platform === 'darwin'
        ? { titleBarStyle: 'hidden' as const, trafficLightPosition: { x: 16, y: 15 } }
        : { frame: false }),
      title: 'Vinyl',
      icon: this.icon,
      backgroundColor: initialBg,
      show: false,
      webPreferences: {
        preload: join(__dirname, '../preload/index.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false
      }
    })

    this.mainWindow = win

    win.once('ready-to-show', () => {
      win.show()
      if (process.platform === 'darwin' && settings.dynamicIslandEnabled) this.setDynamicIslandOpen(true)
    })

    win.on('maximize', () => {
      win.webContents.send('window:maximized-changed', true)
    })
    win.on('unmaximize', () => {
      win.webContents.send('window:maximized-changed', false)
    })
    win.on('minimize', () => {
      win.webContents.send('window:background-changed', true)
    })
    win.on('hide', () => {
      win.webContents.send('window:background-changed', true)
    })
    win.on('restore', () => {
      win.webContents.send('window:background-changed', false)
    })
    win.on('show', () => {
      win.webContents.send('window:background-changed', false)
    })
    win.on('enter-full-screen', () => {
      win.webContents.send('window:fullscreen-changed', true)
    })
    win.on('leave-full-screen', () => {
      win.webContents.send('window:fullscreen-changed', false)
    })

    win.on('close', (event) => {
      if (!this.isQuitting && this.minimizeToTray) {
        event.preventDefault()
        win.hide()
      }
    })

    win.on('closed', () => {
      this.mainWindow = null
      if (process.platform === 'darwin' && !this.isQuitting) app.quit()
    })

    const devUrl = this.getRendererUrl()
    if (devUrl) {
      win.loadURL(devUrl)
    } else {
      win.loadFile(join(__dirname, '../renderer/index.html'))
    }

    this.ensureTray()
    this.applyHotkeys(settings)
    return win
  }

  showMainWindow(): void {
    if (!this.mainWindow || this.mainWindow.isDestroyed()) return
    if (this.mainWindow.isMinimized()) this.mainWindow.restore()
    this.mainWindow.show()
    if (this.mainWindow.getOpacity() < 1) this.mainWindow.setOpacity(1)
    this.mainWindow.focus()
  }

  confirmRemoteNavReady(seq: number): void {
    const pending = this.pendingRemoteNav
    if (!pending) return
    if (seq > 0 && seq !== pending.seq) return
    this.pendingRemoteNav = null
    clearTimeout(pending.timer)
    pending.reveal()
  }

  toggleMiniWidget(): boolean {
    if (this.miniWindow && !this.miniWindow.isDestroyed()) {
      this.miniWindow.close()
      this.miniWindow = null
      this.mainWindow?.webContents.send('mini:visibility-changed', false)
      return false
    }

    const workArea = screen.getPrimaryDisplay().workArea
    const discSize = Math.max(140, Math.min(360, this.miniWidgetSize || 220))
    // Add transparent padding margin around the circular CD so its soft drop-shadow never clips into a square box
    const size = discSize + 40
    const mini = new BrowserWindow({
      width: size,
      height: size,
      x: workArea.x + workArea.width - size - 36,
      y: workArea.y + workArea.height - size - 36,
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      alwaysOnTop: true,
      resizable: false,
      maximizable: false,
      minimizable: false,
      skipTaskbar: true,
      hasShadow: false,
      icon: this.icon,
      webPreferences: {
        preload: join(__dirname, '../preload/index.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false
      }
    })

    this.miniWindow = mini
    mini.setAlwaysOnTop(true, 'floating')

    mini.on('closed', () => {
      this.miniWindow = null
      this.miniResizeSession = null
      this.mainWindow?.webContents.send('mini:visibility-changed', false)
    })

    const devUrl = this.getRendererUrl('mini')
    if (devUrl) {
      mini.loadURL(devUrl)
    } else {
      mini.loadFile(join(__dirname, '../renderer/index.html'), { hash: 'mini' })
    }

    mini.webContents.once('did-finish-load', () => {
      mini.webContents.send('player:snapshot', this.lastSnapshot)
      mini.webContents.send('mini:size-sync', {
        committedSize: discSize,
        previewSize: discSize,
        resizing: false
      })
    })

    this.mainWindow?.webContents.send('mini:visibility-changed', true)
    return true
  }

  isMiniOpen(): boolean {
    return Boolean(this.miniWindow && !this.miniWindow.isDestroyed())
  }

  toggleDynamicIsland(): boolean {
    const open = this.setDynamicIslandOpen(!this.isDynamicIslandOpen())
    this.preferences.saveSettings({ dynamicIslandEnabled: open })
    return open
  }

  setDynamicIslandOpen(open: boolean): boolean {
    if (!open) {
      if (this.islandWindow && !this.islandWindow.isDestroyed()) {
        this.islandWindow.close()
        this.islandWindow = null
      }
      this.mainWindow?.webContents.send('island:visibility-changed', false)
      this.refreshTrayMenu()
      return false
    }

    if (this.islandWindow && !this.islandWindow.isDestroyed()) {
      this.islandWindow.showInactive()
      this.mainWindow?.webContents.send('island:visibility-changed', true)
      this.refreshTrayMenu()
      return true
    }

    const bounds = islandBounds(screen.getPrimaryDisplay())
    const winW = 560
    const winH = 200
    const initX = this.lastIslandPos
      ? this.lastIslandPos.x | 0
      : Math.round(bounds.x + (bounds.width - winW) / 2) | 0
    const initY = this.lastIslandPos ? this.lastIslandPos.y | 0 : bounds.y | 0
    const island = new BrowserWindow({
      width: winW,
      height: winH,
      x: initX,
      y: initY,
      frame: false,
      thickFrame: false,
      roundedCorners: false,
      transparent: true,
      backgroundColor: '#00000000',
      alwaysOnTop: true,
      focusable: false,
      resizable: false,
      maximizable: false,
      minimizable: false,
      skipTaskbar: true,
      hasShadow: false,
      icon: this.icon,
      webPreferences: {
        preload: join(__dirname, '../preload/index.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false
      }
    })

    this.islandWindow = island
    island.setAlwaysOnTop(true, 'screen-saver')
    island.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
    island.setIgnoreMouseEvents(true, { forward: true })

    island.on('closed', () => {
      if (this.islandSnapTimer) {
        clearInterval(this.islandSnapTimer)
        this.islandSnapTimer = null
      }
      if (this.islandDragTimer) {
        clearInterval(this.islandDragTimer)
        this.islandDragTimer = null
      }
      this.islandWindow = null
      this.islandDragOffset = null
      this.islandMagnetPreview = false
      this.mainWindow?.webContents.send('island:visibility-changed', false)
      this.refreshTrayMenu()
    })

    const devUrl = this.getRendererUrl('island')
    if (devUrl) {
      island.loadURL(devUrl)
    } else {
      island.loadFile(join(__dirname, '../renderer/index.html'), { hash: 'island' })
    }

    island.webContents.once('did-finish-load', () => {
      island.webContents.send('player:snapshot', this.lastSnapshot)
      island.webContents.send('island:settings-sync', this.lastSettings)
      island.webContents.send('island:lyrics-sync', this.lastIslandLyrics)
      island.webContents.send('island:dock-state', {
        docked: this.islandDocked,
        magnetPreview: false
      })
    })

    this.mainWindow?.webContents.send('island:visibility-changed', true)
    this.refreshTrayMenu()
    return true
  }

  isDynamicIslandOpen(): boolean {
    return Boolean(this.islandWindow && !this.islandWindow.isDestroyed())
  }

  setIslandMouseIgnore(ignore: boolean): void {
    if (!this.islandWindow || this.islandWindow.isDestroyed()) return
    this.islandWindow.setIgnoreMouseEvents(Boolean(ignore), { forward: true })
  }

  private emitIslandDockState(state: IslandDockState): void {
    if (this.islandWindow && !this.islandWindow.isDestroyed()) {
      this.islandWindow.webContents.send('island:dock-state', state)
    }
  }

  beginIslandDrag(): void {
    if (!this.islandWindow || this.islandWindow.isDestroyed()) return
    if (this.islandSnapTimer) {
      clearInterval(this.islandSnapTimer)
      this.islandSnapTimer = null
    }
    if (this.islandDragTimer) {
      clearInterval(this.islandDragTimer)
      this.islandDragTimer = null
    }
    // Use native OS DIP cursor coordinates directly (100% immune to Windows DPI scaling & feedback drift!)
    const cursor = screen.getCursorScreenPoint()
    const [wx, wy] = this.islandWindow.getPosition()
    this.islandDragOffset = { x: (wx - cursor.x) | 0, y: (wy - cursor.y) | 0 }

    let lastX = wx | 0
    let lastY = wy | 0
    this.islandDragTimer = setInterval(() => {
      if (!this.islandWindow || this.islandWindow.isDestroyed() || !this.islandDragOffset) {
        if (this.islandDragTimer) {
          clearInterval(this.islandDragTimer)
          this.islandDragTimer = null
        }
        return
      }
      const pt = screen.getCursorScreenPoint()
      const display = screen.getDisplayNearestPoint(pt)
      const topEdge = Math.round(islandBounds(display).y) | 0
      const FLOAT_PAD = 22

      const nx = Math.round(pt.x + this.islandDragOffset.x) | 0
      let ny = Math.round(pt.y + this.islandDragOffset.y) | 0

      if (this.islandDocked) {
        if (ny > topEdge + 32) {
          this.islandDocked = false
          this.islandMagnetPreview = false
          this.islandDragOffset.y = (this.islandDragOffset.y - FLOAT_PAD) | 0
          ny = (ny - FLOAT_PAD) | 0
          this.emitIslandDockState({ docked: false, magnetPreview: false })
        } else {
          ny = topEdge
        }
      } else {
        const pillTopY = ny + FLOAT_PAD
        if (pillTopY < topEdge) {
          ny = (topEdge - FLOAT_PAD) | 0
        }
        const nextPreview = ny + FLOAT_PAD <= topEdge + 40
        if (nextPreview !== this.islandMagnetPreview) {
          this.islandMagnetPreview = nextPreview
          this.emitIslandDockState({ docked: false, magnetPreview: nextPreview })
        }
      }

      if (nx !== lastX || ny !== lastY) {
        lastX = nx
        lastY = ny
        this.islandWindow.setPosition(nx, ny, false)
        this.lastIslandPos = { x: nx, y: ny }
      }
    }, 8)
  }

  previewIslandScale(scale: number): void {
    if (!this.islandWindow || this.islandWindow.isDestroyed()) return
    const clamped = Math.max(50, Math.min(120, Math.round(scale)))
    this.islandWindow.webContents.send('island:scale-preview', clamped)
  }

  centerDynamicIsland(): boolean {
    if (this.islandDragTimer) {
      clearInterval(this.islandDragTimer)
      this.islandDragTimer = null
    }
    if (this.islandSnapTimer) {
      clearInterval(this.islandSnapTimer)
      this.islandSnapTimer = null
    }
    this.islandDragOffset = null
    this.islandMagnetPreview = false

    const display =
      this.mainWindow && !this.mainWindow.isDestroyed()
        ? screen.getDisplayMatching(this.mainWindow.getBounds())
        : screen.getPrimaryDisplay()
    const bounds = islandBounds(display)

    if (!this.islandWindow || this.islandWindow.isDestroyed()) {
      this.lastIslandPos = null
      this.islandDocked = true
      return false
    }

    const [winW] = this.islandWindow.getSize()
    const [rawStartX, rawStartY] = this.islandWindow.getPosition()
    const startX = Math.round(rawStartX) | 0
    const startY = Math.round(rawStartY) | 0
    const targetX = Math.round(bounds.x + (bounds.width - winW) / 2) | 0
    const targetY = Math.round(bounds.y) | 0

    const finishCenter = () => {
      if (this.islandSnapTimer) {
        clearInterval(this.islandSnapTimer)
        this.islandSnapTimer = null
      }
      if (!this.islandWindow || this.islandWindow.isDestroyed()) return
      this.islandDocked = true
      this.lastIslandPos = { x: targetX, y: targetY }
      this.islandWindow.setPosition(targetX, targetY, false)
      this.emitIslandDockState({ docked: true, magnetPreview: false, justSnapped: true })
    }

    if (Math.abs(startX - targetX) <= 2 && Math.abs(startY - targetY) <= 2) {
      finishCenter()
      return true
    }

    const startTime = Date.now()
    const durationMs = 190
    this.islandSnapTimer = setInterval(() => {
      if (!this.islandWindow || this.islandWindow.isDestroyed()) {
        if (this.islandSnapTimer) clearInterval(this.islandSnapTimer)
        this.islandSnapTimer = null
        return
      }
      const t = Math.min(1, (Date.now() - startTime) / durationMs)
      const ease = 1 - Math.pow(1 - t, 3)
      const curX = Math.round(startX + (targetX - startX) * ease) | 0
      const curY = Math.round(startY + (targetY - startY) * ease) | 0
      this.islandWindow.setPosition(curX, curY, false)
      if (t >= 1) {
        finishCenter()
      }
    }, 12)
    return true
  }

  endIslandDrag(): void {
    if (this.islandDragTimer) {
      clearInterval(this.islandDragTimer)
      this.islandDragTimer = null
    }
    this.islandDragOffset = null
    if (!this.islandWindow || this.islandWindow.isDestroyed()) return

    const [rawWx, rawWy] = this.islandWindow.getPosition()
    const wx = Math.round(rawWx) | 0
    const wy = Math.round(rawWy) | 0
    const [ww] = this.islandWindow.getSize()
    const display = screen.getDisplayNearestPoint({ x: Math.round(wx + ww / 2) | 0, y: wy })
    const topEdge = Math.round(islandBounds(display).y) | 0
    const FLOAT_PAD = 22

    if (!this.islandDocked && wy + FLOAT_PAD <= topEdge + 44) {
      // Glide pill visually UP to flush y = topEdge (window y = topEdge - FLOAT_PAD), then atomically switch to docked mode!
      const startY = wy
      const glideTargetY = (topEdge - FLOAT_PAD) | 0
      const startTime = Date.now()
      const durationMs = 135
      this.islandMagnetPreview = false

      const finishDock = () => {
        if (this.islandSnapTimer) {
          clearInterval(this.islandSnapTimer)
          this.islandSnapTimer = null
        }
        if (!this.islandWindow || this.islandWindow.isDestroyed()) return
        this.islandDocked = true
        this.lastIslandPos = { x: wx, y: topEdge }
        this.islandWindow.setPosition(wx, topEdge, false)
        this.emitIslandDockState({ docked: true, magnetPreview: false, justSnapped: true })
      }

      if (Math.abs(startY - glideTargetY) <= 2) {
        finishDock()
        return
      }

      if (this.islandSnapTimer) clearInterval(this.islandSnapTimer)
      this.islandSnapTimer = setInterval(() => {
        if (!this.islandWindow || this.islandWindow.isDestroyed()) {
          if (this.islandSnapTimer) clearInterval(this.islandSnapTimer)
          this.islandSnapTimer = null
          return
        }
        const t = Math.min(1, (Date.now() - startTime) / durationMs)
        const ease = 1 - Math.pow(1 - t, 3)
        // `| 0` guarantees a V8 Smi Int32 and prevents `-0` from throwing Gin Int32 conversion error!
        const curY = Math.round(startY + (glideTargetY - startY) * ease) | 0
        this.islandWindow.setPosition(wx, curY, false)
        if (t >= 1) {
          finishDock()
        }
      }, 12)
    } else if (this.islandMagnetPreview) {
      this.islandMagnetPreview = false
      this.emitIslandDockState({ docked: this.islandDocked, magnetPreview: false })
    }
  }

  updateIslandLyrics(payload: IslandLyricsPayload): void {
    this.lastIslandLyrics = payload
    if (this.islandWindow && !this.islandWindow.isDestroyed()) {
      this.islandWindow.webContents.send('island:lyrics-sync', payload)
    }
  }

  dispatchRemoteSeek(sec: number): void {
    if (!Number.isFinite(sec) || sec < 0) return
    this.mainWindow?.webContents.send('player:remote-seek', sec)
  }

  /**
   * Smooth zero-stutter Mini CD Widget resize lifecycle:
   * - beginMiniWidgetResize(): expands the transparent HWND ONCE to the 400x400 max bounding canvas
   *   centered on the CD's exact screen center so subsequent drag ticks need ZERO DWM swapchain resizes.
   * - previewMiniWidgetSize(): streams target disc size over IPC so MiniWidget GPU-scales at 120fps.
   * - endMiniWidgetResize(): commits final disc size and snaps the HWND ONCE back to tight bounds.
   */
  beginMiniWidgetResize(): void {
    if (!this.miniWindow || this.miniWindow.isDestroyed()) return
    if (this.miniResizeSession) return
    const bounds = this.miniWindow.getBounds()
    const cx = bounds.x + bounds.width / 2
    const cy = bounds.y + bounds.height / 2
    this.miniResizeSession = { cx, cy }

    const maxCanvas = 400 // max discSize (360) + 40px shadow margin
    if (bounds.width !== maxCanvas || bounds.height !== maxCanvas) {
      this.miniWindow.setResizable(true)
      this.miniWindow.setBounds(
        {
          x: Math.round(cx - maxCanvas / 2),
          y: Math.round(cy - maxCanvas / 2),
          width: maxCanvas,
          height: maxCanvas
        },
        false
      )
      this.miniWindow.setResizable(false)
    }

    this.miniWindow.webContents.send('mini:size-sync', {
      committedSize: this.miniWidgetSize,
      previewSize: this.miniWidgetSize,
      resizing: true
    })
  }

  previewMiniWidgetSize(size: number): void {
    const nextDisc = Math.max(140, Math.min(360, Math.round(size || 220)))
    if (!this.miniWindow || this.miniWindow.isDestroyed()) return
    if (!this.miniResizeSession) {
      this.beginMiniWidgetResize()
    }
    this.miniWindow.webContents.send('mini:size-sync', {
      committedSize: this.miniWidgetSize,
      previewSize: nextDisc,
      resizing: true
    })
  }

  endMiniWidgetResize(size: number): void {
    const nextDisc = Math.max(140, Math.min(360, Math.round(size || 220)))
    this.miniWidgetSize = nextDisc
    if (!this.miniWindow || this.miniWindow.isDestroyed()) {
      this.miniResizeSession = null
      return
    }

    const bounds = this.miniWindow.getBounds()
    const cx = this.miniResizeSession ? this.miniResizeSession.cx : bounds.x + bounds.width / 2
    const cy = this.miniResizeSession ? this.miniResizeSession.cy : bounds.y + bounds.height / 2
    this.miniResizeSession = null

    const nextWin = nextDisc + 40
    this.miniWindow.webContents.send('mini:size-sync', {
      committedSize: nextDisc,
      previewSize: nextDisc,
      resizing: false
    })

    if (bounds.width !== nextWin || bounds.height !== nextWin) {
      this.miniWindow.setResizable(true)
      this.miniWindow.setBounds(
        {
          x: Math.round(cx - nextWin / 2),
          y: Math.round(cy - nextWin / 2),
          width: nextWin,
          height: nextWin
        },
        false
      )
      this.miniWindow.setResizable(false)
    }
  }

  toggleDesktopLyrics(): boolean {
    if (this.lyricsWindow && !this.lyricsWindow.isDestroyed()) {
      this.lyricsWindow.close()
      this.lyricsWindow = null
      this.mainWindow?.webContents.send('lyrics:visibility-changed', false)
      this.refreshTrayMenu()
      return false
    }

    const workArea = screen.getPrimaryDisplay().workArea
    const width = Math.min(860, Math.max(540, Math.round(workArea.width * 0.56)))
    const height = 148
    const lyricsWin = new BrowserWindow({
      width,
      height,
      minWidth: 460,
      minHeight: 108,
      maxHeight: 240,
      x: Math.round(workArea.x + (workArea.width - width) / 2),
      y: Math.round(workArea.y + workArea.height - height - 24),
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      alwaysOnTop: true,
      resizable: true,
      maximizable: false,
      minimizable: false,
      skipTaskbar: true,
      hasShadow: false,
      icon: this.icon,
      webPreferences: {
        preload: join(__dirname, '../preload/index.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false
      }
    })

    this.lyricsWindow = lyricsWin
    lyricsWin.setAlwaysOnTop(true, 'screen-saver')
    if (this.lyricsLocked) {
      lyricsWin.setIgnoreMouseEvents(true, { forward: true })
    }

    lyricsWin.on('closed', () => {
      this.lyricsWindow = null
      this.mainWindow?.webContents.send('lyrics:visibility-changed', false)
      this.refreshTrayMenu()
    })

    const devUrl = this.getRendererUrl('lyrics')
    if (devUrl) {
      lyricsWin.loadURL(devUrl)
    } else {
      lyricsWin.loadFile(join(__dirname, '../renderer/index.html'), { hash: 'lyrics' })
    }

    lyricsWin.webContents.once('did-finish-load', () => {
      lyricsWin.webContents.send('lyrics:snapshot', this.lastLyricsSnapshot)
      lyricsWin.webContents.send('lyrics:lock-changed', this.lyricsLocked)
    })

    this.mainWindow?.webContents.send('lyrics:visibility-changed', true)
    this.refreshTrayMenu()
    return true
  }

  isDesktopLyricsOpen(): boolean {
    return Boolean(this.lyricsWindow && !this.lyricsWindow.isDestroyed())
  }

  isDesktopLyricsLocked(): boolean {
    return this.lyricsLocked
  }

  setDesktopLyricsLocked(locked: boolean): boolean {
    this.lyricsLocked = Boolean(locked)
    const { desktopLyrics } = this.preferences.getSettings()
    if (desktopLyrics && desktopLyrics.locked !== this.lyricsLocked) {
      this.preferences.saveSettings({ desktopLyrics: { ...desktopLyrics, locked: this.lyricsLocked } })
    }
    if (this.lyricsWindow && !this.lyricsWindow.isDestroyed()) {
      this.lyricsWindow.setIgnoreMouseEvents(this.lyricsLocked, { forward: true })
      this.lyricsWindow.webContents.send('lyrics:lock-changed', this.lyricsLocked)
    }
    this.lastLyricsSnapshot = {
      ...this.lastLyricsSnapshot,
      settings: {
        ...this.lastLyricsSnapshot.settings,
        locked: this.lyricsLocked
      }
    }
    this.mainWindow?.webContents.send('lyrics:lock-changed', this.lyricsLocked)
    this.refreshTrayMenu()
    return this.lyricsLocked
  }

  getDesktopLyricsSnapshot(): DesktopLyricsSnapshot {
    return this.lastLyricsSnapshot
  }

  updateDesktopLyricsSnapshot(snapshot: DesktopLyricsSnapshot): void {
    this.lastLyricsSnapshot = {
      ...snapshot,
      settings: {
        ...snapshot.settings,
        locked: this.lyricsLocked
      }
    }
    if (this.lyricsWindow && !this.lyricsWindow.isDestroyed()) {
      this.lyricsWindow.webContents.send('lyrics:snapshot', this.lastLyricsSnapshot)
    }
  }

  broadcastDesktopLyricsSettings(settings: DesktopLyricsSettings): void {
    this.lyricsLocked = Boolean(settings.locked)
    if (this.lyricsWindow && !this.lyricsWindow.isDestroyed()) {
      this.lyricsWindow.setIgnoreMouseEvents(this.lyricsLocked, { forward: true })
      this.lyricsWindow.webContents.send('lyrics:lock-changed', this.lyricsLocked)
    }
    this.lastLyricsSnapshot = {
      ...this.lastLyricsSnapshot,
      settings
    }
    if (this.lyricsWindow && !this.lyricsWindow.isDestroyed()) {
      this.lyricsWindow.webContents.send('lyrics:snapshot', this.lastLyricsSnapshot)
    }
    this.mainWindow?.webContents.send('lyrics:settings-updated', settings)
    this.mainWindow?.webContents.send('lyrics:lock-changed', this.lyricsLocked)
    this.refreshTrayMenu()
  }

  updateSnapshot(snapshot: PlayerSnapshot): void {
    this.lastSnapshot = snapshot
    if (this.miniWindow && !this.miniWindow.isDestroyed()) {
      this.miniWindow.webContents.send('player:snapshot', snapshot)
    }
    if (this.islandWindow && !this.islandWindow.isDestroyed()) {
      this.islandWindow.webContents.send('player:snapshot', snapshot)
    }
    this.smtc?.updateSnapshot(snapshot)
    this.refreshTrayMenu()
  }

  dispatchRemoteCommand(cmd: RemotePlayerCommand): void {
    if (cmd === 'openMain') {
      this.showMainWindow()
      return
    }
    if (cmd === 'openAlbum' || cmd === 'openPlayer' || cmd === 'openArtist') {
      const win = this.mainWindow
      if (!win || win.isDestroyed()) return

      if (this.pendingRemoteNav) {
        clearTimeout(this.pendingRemoteNav.timer)
        this.pendingRemoteNav = null
      }

      const wasHiddenOrMinimized = !win.isVisible() || win.isMinimized()
      const wasUnfocused = !win.isFocused()

      if (wasHiddenOrMinimized) {
        const seq = ++this.remoteNavSeq
        const reveal = () => {
          if (!this.mainWindow || this.mainWindow.isDestroyed()) return
          this.mainWindow.setOpacity(1)
          this.mainWindow.show()
          this.mainWindow.focus()
        }
        win.setOpacity(0)
        if (win.isMinimized()) win.restore()
        win.showInactive()
        win.webContents.send('player:remote-command', { cmd, navSeq: seq })
        const timer = setTimeout(() => {
          if (this.pendingRemoteNav?.seq === seq) {
            this.pendingRemoteNav = null
            reveal()
          }
        }, 420)
        this.pendingRemoteNav = { seq, reveal, timer }
      } else if (wasUnfocused) {
        const seq = ++this.remoteNavSeq
        const reveal = () => {
          this.showMainWindow()
        }
        win.webContents.send('player:remote-command', { cmd, navSeq: seq })
        const timer = setTimeout(() => {
          if (this.pendingRemoteNav?.seq === seq) {
            this.pendingRemoteNav = null
            reveal()
          }
        }, 240)
        this.pendingRemoteNav = { seq, reveal, timer }
      } else {
        win.webContents.send('player:remote-command', { cmd, navSeq: 0 })
      }
      return
    }
    this.mainWindow?.webContents.send('player:remote-command', cmd)
  }

  emitScanProgress(event: ScanProgressEvent): void {
    this.mainWindow?.webContents.send('local:scan-progress', event)
  }

  emitLibraryChanged(source: MusicSource): void {
    this.mainWindow?.webContents.send('library:changed', source)
  }

  applySettings(settings: AppSettings): void {
    this.lastSettings = settings
    this.minimizeToTray = settings.minimizeToTray
    if (this.islandWindow && !this.islandWindow.isDestroyed()) {
      this.islandWindow.webContents.send('island:settings-sync', settings)
    }
    const themeMode = settings.themeMode ?? 'dark'
    if (nativeTheme.themeSource !== themeMode) {
      nativeTheme.themeSource = themeMode
    }
    if (this.mainWindow && !this.mainWindow.isDestroyed()) {
      this.mainWindow.setBackgroundColor(nativeTheme.shouldUseDarkColors ? '#14181f' : '#f3f4f7')
    }
    const nextDisc = Math.max(140, Math.min(360, Math.round(settings.miniWidgetSize || 220)))
    if (nextDisc !== this.miniWidgetSize || this.miniResizeSession) {
      this.endMiniWidgetResize(nextDisc)
    }
    if (settings.desktopLyrics && settings.desktopLyrics.locked !== this.lyricsLocked) {
      this.setDesktopLyricsLocked(settings.desktopLyrics.locked)
    }
    if (typeof settings.dynamicIslandEnabled === 'boolean') {
      if (settings.dynamicIslandEnabled && !this.isDynamicIslandOpen()) {
        this.setDynamicIslandOpen(true)
      } else if (!settings.dynamicIslandEnabled && this.isDynamicIslandOpen()) {
        this.setDynamicIslandOpen(false)
      }
    }
    this.applyHotkeys(settings)
  }

  applyHotkeys(settings: AppSettings): void {
    const nextJson = JSON.stringify(settings.hotkeys)
    if (nextJson === this.lastHotkeysJson) return
    this.lastHotkeysJson = nextJson

    globalShortcut.unregisterAll()
    const registerSafe = (accel: string | undefined, fn: () => void) => {
      if (!accel || !accel.trim()) return
      try {
        globalShortcut.register(accel, fn)
      } catch {
        // ignore conflicting OS shortcuts
      }
    }

    registerSafe(settings.hotkeys.playPause, () => this.dispatchRemoteCommand('toggle'))
    registerSafe(settings.hotkeys.nextTrack, () => this.dispatchRemoteCommand('next'))
    registerSafe(settings.hotkeys.prevTrack, () => this.dispatchRemoteCommand('prev'))
  }

  private ensureTray(): void {
    if (this.tray) return
    const mac = process.platform === 'darwin'
    this.tray = new Tray(mac ? menuBarDisc() : this.icon)
    this.tray.setToolTip('Vinyl')
    if (!mac) {
      this.tray.on('click', () => this.showMainWindow())
      this.tray.on('double-click', () => this.showMainWindow())
    }
    this.refreshTrayMenu()
  }

  private refreshTrayMenu(): void {
    if (!this.tray) return
    const trackLabel = this.lastSnapshot.track
      ? `${this.lastSnapshot.track.title} - ${this.lastSnapshot.track.artist}`
      : '未在播放'
    const sig = [trackLabel, this.lastSnapshot.isPlaying, this.isDynamicIslandOpen(),
      this.isDesktopLyricsOpen(), this.lyricsLocked].join('|')
    if (sig === this.lastTraySig) return
    this.lastTraySig = sig
    const menu = Menu.buildFromTemplate([
      { label: trackLabel, enabled: false },
      { type: 'separator' },
      {
        label: this.lastSnapshot.isPlaying ? '暂停' : '播放',
        click: () => this.dispatchRemoteCommand('toggle')
      },
      { label: '上一曲', click: () => this.dispatchRemoteCommand('prev') },
      { label: '下一曲', click: () => this.dispatchRemoteCommand('next') },
      { type: 'separator' },
      {
        label: this.isDynamicIslandOpen() ? '关闭顶部灵动岛' : '打开顶部灵动岛',
        click: () => this.toggleDynamicIsland()
      },
      {
        label: this.isDesktopLyricsOpen() ? '关闭桌面歌词' : '打开桌面歌词',
        click: () => this.toggleDesktopLyrics()
      },
      {
        label: '解锁桌面歌词',
        visible: this.isDesktopLyricsOpen() && this.lyricsLocked,
        click: () => this.setDesktopLyricsLocked(false)
      },
      { label: '显示主窗口', click: () => this.showMainWindow() },
      { type: 'separator' },
      {
        label: '退出 Vinyl',
        click: () => {
          this.isQuitting = true
          app.quit()
        }
      }
    ])
    this.tray.setContextMenu(menu)
  }

  dispose(): void {
    globalShortcut.unregisterAll()
    if (this.islandWindow && !this.islandWindow.isDestroyed()) {
      this.islandWindow.close()
      this.islandWindow = null
    }
    if (this.tray) {
      this.tray.destroy()
      this.tray = null
    }
  }
}
