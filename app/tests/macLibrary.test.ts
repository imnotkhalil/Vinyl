import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { LocalProvider } from '../src/main/providers/localProvider'
import { VinylDatabase } from '../src/main/storage/database'
import { DiskCache } from '../src/main/storage/diskCache'
import { CredentialVault } from '../src/main/storage/credentialVault'

vi.mock('electron', () => ({ safeStorage: { isEncryptionAvailable: () => false } }))
const roots: string[] = []

function temporaryDirectory() {
  const dir = mkdtempSync(join(tmpdir(), 'vinyl-mac-'))
  roots.push(dir)
  return dir
}

afterEach(() => {
  vi.unstubAllGlobals()
  while (roots.length) rmSync(roots.pop()!, { recursive: true, force: true })
})

it('imports music and sidecar lyrics without indexing Finder AppleDouble files as songs', async () => {
  const dir = temporaryDirectory()
  const folder = join(dir, '唱片 #1')
  mkdirSync(folder)
  writeFileSync(join(folder, '夜 色.WAV'), Buffer.alloc(64))
  writeFileSync(join(folder, '夜 色.lrc'), '[00:01.00]第一句')
  writeFileSync(join(folder, '._夜 色.WAV'), Buffer.from('00051607', 'hex'))
  const db = new VinylDatabase(join(dir, 'vinyl.sqlite'))
  await db.init()
  const local = new LocalProvider({
    db, vault: new CredentialVault(join(dir, 'vault.json')), cache: new DiskCache(join(dir, 'cache')),
    getMainWindow: () => null, emitScanProgress: () => {}, emitLibraryChanged: () => {}
  })
  try {
    await local.scanFolder(folder)
    const tracks = db.getAllLocalTracks()
    expect(tracks.map(t => t.title)).toEqual(['夜 色'])
    expect((await local.getLyrics(tracks[0])).lines[0].text).toBe('第一句')
  } finally {
    local.dispose()
    db.close()
  }
})

it('keeps login usable in memory without writing a recoverable cookie when Keychain is unavailable', () => {
  vi.stubGlobal('process', { ...process, platform: 'darwin' })
  const file = join(temporaryDirectory(), 'vault.json')
  const vault = new CredentialVault(file)
  vault.set({ source: 'qq', loginMethod: 'qr', cookie: 'test-session', updatedAt: 1 })
  expect(vault.get('qq')?.cookie).toBe('test-session')
  expect(new CredentialVault(file).get('qq')).toBeUndefined()
})
