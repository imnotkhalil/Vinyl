import { join } from 'path'
import * as electron from 'electron'
import { app } from 'electron'
import { installMacMenu } from './macOS'
import { registerIpcHandlers } from './ipcHandlers'
import { AppUpdater } from './domain/appUpdater'
import { AppleMusicCompanion } from './providers/appleMusicCompanion'
import { AppleMusicKitBridge } from './providers/appleMusicKitBridge'
import {
  mountLocalStreamProtocol,
  registerPrivilegedSchemes
} from './protocol/localStreamProtocol'
import { ProviderRegistry } from './providers/registry'
import { CredentialVault } from './storage/credentialVault'
import { VinylDatabase } from './storage/database'
import { DiskCache } from './storage/diskCache'
import { WindowManager } from './windowManager'
import { WindowsSmtcService } from './windowsSmtc'

registerPrivilegedSchemes()

// Preserve existing %APPDATA%/vinyl-player data directory while displaying brand name "Vinyl" everywhere
const stableUserDataDir = join(app.getPath('appData'), 'vinyl-player')
app.setName('Vinyl')
app.setPath('userData', stableUserDataDir)

const UNUSED_CHROMIUM_FEATURES =
  'SpareRendererForSitePerProcess,BackForwardCache,Translate,MediaRouter,DialMediaRouteProvider,OptimizationHints'

if (process.platform === 'win32') {
  app.setAppUserModelId('com.vinyl.app')
  // Disable Chromium's 200x200 low-res MediaSession SMTC publisher (native WinRT HD bridge owns SMTC)
  // plus idle spare renderer & unused browser features to keep RAM footprint minimal
  app.commandLine.appendSwitch(
    'disable-features',
    `HardwareMediaKeyHandling,${UNUSED_CHROMIUM_FEATURES}`
  )
} else {
  app.commandLine.appendSwitch('enable-features', 'HardwareMediaKeyHandling,MediaSessionService')
  app.commandLine.appendSwitch('disable-features', UNUSED_CHROMIUM_FEATURES)
}

// Keep V8 young-gen nursery compact (zero JIT penalty) and avoid extra spare renderers
// (Do NOT cap force-gpu-mem-available-mb so D3D11 3D CoverFlow & backdrop-filter tiles never evict mid-frame!)
app.commandLine.appendSwitch('renderer-process-limit', '3')
app.commandLine.appendSwitch('js-flags', '--max-semi-space-size=8')
// Allow hidden Apple MusicKit JS v3 Widevine bridge window to start <audio> playback without transient gesture expiry
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required')

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
}

let db: VinylDatabase | null = null
let registry: ProviderRegistry | null = null
let windowManager: WindowManager | null = null
let windowsSmtc: WindowsSmtcService | null = null
let appleBridge: AppleMusicKitBridge | null = null
let appleCompanion: AppleMusicCompanion | null = null
let appUpdater: AppUpdater | null = null

app.on('second-instance', () => {
  windowManager?.showMainWindow()
})

app.whenReady().then(async () => {
  // Initialize CastLabs Widevine CDM component (cached after first launch; bounded wait so offline startup never stalls)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const comps = (electron as any).components
  if (comps && typeof comps.whenReady === 'function') {
    await Promise.race([
      comps.whenReady().catch(() => {}),
      new Promise<void>((r) => setTimeout(r, 4500))
    ])
  }

  const userData = app.getPath('userData')
  db = new VinylDatabase(join(userData, 'vinyl.sqlite'))
  await db.init()

  const vault = new CredentialVault(join(userData, 'credentials.vault.json'))
  const cache = new DiskCache(join(userData, 'cache'))
  windowManager = new WindowManager(db)
  if (process.platform === 'darwin') installMacMenu(windowManager)

  if (process.platform === 'win32') {
    windowsSmtc = new WindowsSmtcService(cache, {
      onCommand: (cmd) => windowManager?.dispatchRemoteCommand(cmd)
    })
    windowsSmtc.start()
    windowManager.attachSmtc(windowsSmtc)
  }

  appleCompanion = new AppleMusicCompanion()
  appleCompanion.setStateSink((payload) => {
    const mainWin = windowManager?.getMainWindow()
    if (mainWin && !mainWin.isDestroyed()) {
      mainWin.webContents.send('applePlayback:state', payload)
    }
  })

  registry = new ProviderRegistry(
    {
      db,
      vault,
      cache,
      getMainWindow: () => windowManager?.getMainWindow() ?? null,
      emitScanProgress: (ev) => windowManager?.emitScanProgress(ev),
      emitLibraryChanged: (src) => windowManager?.emitLibraryChanged(src)
    },
    appleCompanion
  )

  mountLocalStreamProtocol(db, cache)
  appleBridge = new AppleMusicKitBridge()
  appUpdater = new AppUpdater()
  appUpdater.setProgressSink((payload) => {
    const mainWin = windowManager?.getMainWindow()
    if (mainWin && !mainWin.isDestroyed()) {
      mainWin.webContents.send('updater:progress', payload)
    }
  })
  registerIpcHandlers({ db, cache, registry, windowManager, appleBridge, appleCompanion, appUpdater })

  const settings = db.getSettings()
  windowManager.createMainWindow(settings)
  registry.local.initWatchers()
})

app.on('before-quit', () => {
  windowManager?.setQuitting(true)
  appUpdater?.dispose()
  appleCompanion?.dispose()
  appleBridge?.dispose()
  windowsSmtc?.dispose()
  registry?.dispose()
  windowManager?.dispose()
})

app.on('will-quit', () => {
  db?.close()
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})
