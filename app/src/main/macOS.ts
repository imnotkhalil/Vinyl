import { app, Menu, nativeImage, type Display, type NativeImage } from 'electron'
import type { WindowManager } from './windowManager'
import type { LibraryMenuAction } from '../shared/types'

// The Dock and the menu bar (including the camera housing) occupy part of bounds.
export function islandBounds(display: Display) {
  return process.platform === 'darwin' ? display.workArea : display.bounds
}

// Monochrome disc with a transparent spindle and groove. macOS tints template images.
export function menuBarDisc(): NativeImage {
  const size = 36
  const pixels = Buffer.alloc(size * size * 4)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const r = Math.hypot(x - 17.5, y - 17.5)
      const coverage = Math.min(16.5 - r, r - 2, Math.abs(r - 7) - 0.65)
      pixels[(y * size + x) * 4 + 3] = Math.round(Math.max(0, Math.min(1, coverage)) * 255)
    }
  }
  const icon = nativeImage.createFromBitmap(pixels, { width: size, height: size, scaleFactor: 2 })
  icon.setTemplateImage(true)
  return icon
}

export function installMacMenu(windows: WindowManager): void {
  const library = (action: LibraryMenuAction) => {
    windows.showMainWindow()
    windows.getMainWindow()?.webContents.send('library:menu', action)
  }
  const playback: Electron.MenuItemConstructorOptions[] = [
    { id: 'play-pause', label: '播放或暂停', accelerator: 'Cmd+P', click: () => windows.dispatchRemoteCommand('toggle') },
    { id: 'prev-track', label: '上一曲', accelerator: 'Cmd+[', click: () => windows.dispatchRemoteCommand('prev') },
    { id: 'next-track', label: '下一曲', accelerator: 'Cmd+]', click: () => windows.dispatchRemoteCommand('next') }
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    {
      label: app.name,
      submenu: [
        { role: 'about', label: '关于 Vinyl' },
        { type: 'separator' },
        { id: 'settings', label: '设置…', accelerator: 'Cmd+,', click: () => library('settings') },
        { type: 'separator' },
        { role: 'services', label: '服务' },
        { type: 'separator' },
        { role: 'hide', label: '隐藏 Vinyl' },
        { role: 'hideOthers', label: '隐藏其他应用' },
        { role: 'unhide', label: '全部显示' },
        { type: 'separator' },
        { role: 'quit', label: '退出 Vinyl' }
      ]
    },
    {
      label: '文件',
      submenu: [
        { id: 'import-folder', label: '添加音乐文件夹…', accelerator: 'Cmd+O', click: () => library('import') },
        { role: 'close', label: '关闭窗口' }
      ]
    },
    { role: 'editMenu', label: '编辑' },
    { label: '播放', submenu: playback },
    {
      label: '显示',
      submenu: [
        { label: '搜索音乐', accelerator: 'Cmd+K', click: () => library('search') },
        { type: 'separator' },
        { id: 'mini', label: '切换迷你唱片', accelerator: 'Cmd+Shift+M', click: () => windows.toggleMiniWidget() },
        { id: 'desktop-lyrics', label: '切换桌面歌词', accelerator: 'Cmd+Shift+L', click: () => windows.toggleDesktopLyrics() },
        { id: 'island', label: '切换灵动岛', accelerator: 'Cmd+Shift+I', click: () => windows.toggleDynamicIsland() },
        { type: 'separator' },
        { role: 'togglefullscreen', label: '切换全屏', accelerator: 'Ctrl+Cmd+F' }
      ]
    },
    {
      role: 'windowMenu', label: '窗口',
      submenu: [
        { role: 'minimize', label: '最小化' },
        { role: 'zoom', label: '缩放' },
        { label: '显示主窗口', accelerator: 'Cmd+1', click: () => windows.showMainWindow() },
        { type: 'separator' },
        { role: 'front', label: '前置全部窗口' }
      ]
    }
  ]))
  app.dock?.setMenu(Menu.buildFromTemplate([
    ...playback.map(({ label, click }) => ({ label, click })),
    { type: 'separator' },
    { label: '显示主窗口', click: () => windows.showMainWindow() }
  ]))
  app.on('activate', () => windows.showMainWindow())
}
