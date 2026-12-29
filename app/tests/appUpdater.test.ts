import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  app: {
    getVersion: () => '1.4.6',
    getPath: () => '.',
    quit: vi.fn()
  },
  shell: {
    openPath: vi.fn(),
    openExternal: vi.fn(),
    showItemInFolder: vi.fn()
  }
}))

import {
  buildWorkerDownloadUrl,
  compareSemver,
  detectRuntimeKind,
  selectReleaseAsset
} from '../src/main/domain/appUpdater'

describe('appUpdater helpers', () => {
  it('compares semantic versions accurately including v prefixes and prereleases', () => {
    expect(compareSemver('v1.4.7', '1.4.6')).toBe(1)
    expect(compareSemver('1.10.0', '1.9.9')).toBe(1)
    expect(compareSemver('1.4.6', 'v1.4.6')).toBe(0)
    expect(compareSemver('1.4.5', '1.4.6')).toBe(-1)
    expect(compareSemver('1.5.0', '1.5.0-beta.1')).toBe(1)
    expect(compareSemver('1.5.0-beta.2', '1.5.0-beta.1')).toBe(1)
  })

  it('selects matching Setup or Portable exe asset and builds Worker passthrough URL', () => {
    const assets = [
      {
        name: 'Vinyl-1.4.7-x64-Setup.exe.blockmap',
        size: 4096,
        browser_download_url:
          'https://github.com/imnotkhalil/Vinyl/releases/download/v1.4.7/Vinyl-1.4.7-x64-Setup.exe.blockmap'
      },
      {
        name: 'Vinyl-1.4.7-x64-Setup.exe',
        size: 98_000_000,
        browser_download_url:
          'https://github.com/imnotkhalil/Vinyl/releases/download/v1.4.7/Vinyl-1.4.7-x64-Setup.exe'
      },
      {
        name: 'Vinyl-1.4.7-x64-Portable.exe',
        size: 97_500_000,
        browser_download_url:
          'https://github.com/imnotkhalil/Vinyl/releases/download/v1.4.7/Vinyl-1.4.7-x64-Portable.exe'
      }
    ]

    const setupPick = selectReleaseAsset(assets, 'v1.4.7', 'installer', 'x64', 'win32')
    expect(setupPick?.name).toBe('Vinyl-1.4.7-x64-Setup.exe')
    expect(setupPick?.directUrl).toBe(
      'https://github.com/imnotkhalil/Vinyl/releases/download/v1.4.7/Vinyl-1.4.7-x64-Setup.exe'
    )
    expect(setupPick?.proxyUrl).toBe(
      buildWorkerDownloadUrl('v1.4.7', 'Vinyl-1.4.7-x64-Setup.exe')
    )
    expect(setupPick?.proxyUrl).toBe(
      'https://update.vinylplayer.top/download/v1.4.7/Vinyl-1.4.7-x64-Setup.exe'
    )

    const portablePick = selectReleaseAsset(assets, 'v1.4.7', 'portable', 'x64', 'win32')
    expect(portablePick?.name).toBe('Vinyl-1.4.7-x64-Portable.exe')
    expect(portablePick?.runtimeKind).toBe('portable')

    const macPick = selectReleaseAsset(
      [
        ...assets,
        {
          name: 'Vinyl-1.4.7-mac-universal.dmg',
          size: 268_000_000,
          browser_download_url:
            'https://github.com/imnotkhalil/Vinyl/releases/download/v1.4.7/Vinyl-1.4.7-mac-universal.dmg'
        }
      ],
      'v1.4.7',
      'installer',
      'arm64',
      'darwin'
    )
    expect(macPick?.name).toBe('Vinyl-1.4.7-mac-universal.dmg')
  })

  it('detects portable vs installer runtime from environment variables', () => {
    expect(detectRuntimeKind({})).toBe('installer')
    expect(detectRuntimeKind({ PORTABLE_EXECUTABLE_FILE: 'D:\\Vinyl-Portable.exe' })).toBe(
      'portable'
    )
  })
})
