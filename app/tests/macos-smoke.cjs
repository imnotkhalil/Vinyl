// Run inside Electron, against the production bundle and a disposable, offline library.
const assert = require('node:assert/strict')
const { mkdirSync, mkdtempSync, writeFileSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')
const { app, BrowserWindow, Menu, dialog, net, screen } = require('electron')

assert.equal(process.platform, 'darwin')
const root = mkdtempSync(join(tmpdir(), 'vinyl-smoke-'))
const album = join(root, '唱片 #1')
mkdirSync(album)
app.setPath('appData', root)
app.setPath('sessionData', root)
app.commandLine.appendSwitch('mute-audio')
const requests = []
global.fetch = net.fetch = async url => {
  requests.push(new URL(url).hostname)
  throw new Error('Offline smoke test')
}
dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [album] })

// Two 15 s mono PCM files keep the test independent of external media and codecs.
const wav = Buffer.alloc(44 + 8000 * 2 * 15)
wav.write('RIFF')
wav.writeUInt32LE(wav.length - 8, 4)
wav.write('WAVEfmt ', 8)
wav.writeUInt32LE(16, 16)
wav.writeUInt16LE(1, 20)
wav.writeUInt16LE(1, 22)
wav.writeUInt32LE(8000, 24)
wav.writeUInt32LE(16000, 28)
wav.writeUInt16LE(2, 32)
wav.writeUInt16LE(16, 34)
wav.write('data', 36)
wav.writeUInt32LE(wav.length - 44, 40)
for (let i = 44; i < wav.length; i += 2) wav.writeInt16LE(500 * Math.sin(i / 6), i)
for (const name of ['01 晨光', '02 星夜']) {
  writeFileSync(join(album, name + '.wav'), wav)
  writeFileSync(join(album, name + '.lrc'), '[00:00.10]A short line for offline playback')
}

async function until(label, check) {
  const deadline = Date.now() + (process.arch === 'x64' ? 30000 : 10000)
  while (Date.now() < deadline) {
    const result = await check()
    if (result) return result
    await delay(100)
  }
  throw new Error('Timed out: ' + label)
}

async function smoke() {
  await app.whenReady()
  const win = await until('main window', () => BrowserWindow.getAllWindows().find(w => w.isVisible()))
  const render = code => win.webContents.executeJavaScript(code, true)
  const snapshot = () => render('window.vinylAPI.getPlayerSnapshot()')
  const invoke = id => {
    const item = Menu.getApplicationMenu()?.getMenuItemById(id)
    assert.ok(item?.enabled, 'Missing menu action: ' + id)
    item.click()
  }
  await until('launch splash', () => render('!!document.querySelector(".launch-enter-btn:enabled")'))
  assert.ok(win.getWindowButtonPosition(), 'Expected native macOS window controls')
  assert.equal(await render('document.querySelectorAll(".tb-icon-btn.close").length'), 0)
  await render('document.querySelector(".launch-enter-btn").click()')
  await until('local onboarding', () => render('!document.querySelector(".launch-splash-overlay") && document.body.innerText.includes("添加你的本地音乐库")'))
  await render('document.querySelector(".source-hub-pill").click()')
  await until('source selector', () => render('!!document.querySelector(".source-hub-nav-item")'))
  const sources = await render('Array.from(document.querySelectorAll(".source-hub-nav-item"), e => e.innerText)')
  assert.equal(sources.length, 10)
  for (const label of ['QQ音乐', '网易云', '酷狗', '酷狗概念版', 'Spotify', '汽水音乐', '波点音乐', 'Apple Music', '自定义音源', '本地音乐']) {
    assert.ok(sources.some(text => text.includes(label)), 'Missing source: ' + label)
  }
  await render('window.dispatchEvent(new KeyboardEvent("keydown", {key:"Escape"}))')
  invoke('settings')
  await until('settings panel', () => render('document.body.innerText.includes("设置与偏好")'))
  await render('Array.from(document.querySelectorAll("button")).find(b => b.innerText.trim() === "关于")?.click()')
  await until('about tab', () => render('document.body.innerText.includes("@lil-finger")'))
  await render('window.dispatchEvent(new KeyboardEvent("keydown", {key:"Escape"}))')
  invoke('import-folder')
  await until('local shelf', () => render('!!document.querySelector(".cf-center-play")'))
  dialog.showOpenDialog = async () => ({ canceled: true, filePaths: [] })
  assert.equal(await render('window.vinylAPI.pickAndAddLocalFolder()'), null, 'A canceled picker must not trigger a source change')
  assert.equal((await render('window.vinylAPI.getLocalFolders()')).length, 1)
  await render('document.querySelector(".cf-center-play").click()')
  await until('audio progression', async () => {
    const s = await snapshot()
    return s.isPlaying && s.currentTime > 0.15 && s.duration > 14
  })
  const first = (await snapshot()).track.title
  assert.deepEqual(requests, [], 'Local-only playback should not contact cover or translation services')
  const localLyrics = await render('window.vinylAPI.getPlayerSnapshot().then(s => window.vinylAPI.getLyrics(s.track))')
  assert.equal(localLyrics.lines[0].text, 'A short line for offline playback')
  await render('window.vinylAPI.saveSettings({localOnlineLookup:true})')
  await render('window.vinylAPI.getPlayerSnapshot().then(s => window.vinylAPI.getLyrics(s.track))')
  assert.ok(requests.includes('translate.googleapis.com'), 'Opting in should enable online translation')
  await render('window.vinylAPI.saveSettings({localOnlineLookup:false})')
  assert.equal(await render('navigator.mediaSession.metadata.title'), first)
  invoke('next-track')
  await until('skip', async () => {
    const s = await snapshot()
    return s.isPlaying && s.track?.title && s.track.title !== first
  })
  console.log('PASS: folder import, local playback, Media Session, next track')
  win.close()
  await until('hide on close', () => !win.isVisible())
  const t = (await snapshot()).currentTime
  await until('background playback', async () => (await snapshot()).currentTime > t + 0.3)
  invoke('play-pause')
  await until('pause while hidden', async () => !(await snapshot()).isPlaying)
  app.emit('activate', {}, false)
  await until('Dock restore', () => win.isVisible())
  assert.equal(BrowserWindow.getAllWindows().length, 1)
  for (const [id, hash] of [['mini', 'mini'], ['desktop-lyrics', 'lyrics'], ['island', 'island']]) {
    invoke(id)
    const widget = await until(id, () => BrowserWindow.getAllWindows().find(w => w.webContents.getURL().endsWith('#' + hash)))
    await until('widget mounted', () => widget.webContents.executeJavaScript('!!document.querySelector("#root > *")'))
    if (id === 'desktop-lyrics') {
      await render('window.vinylAPI.setDesktopLyricsLocked(true)')
      await render('window.vinylAPI.setDesktopLyricsLocked(false)')
      assert.equal(await render('window.vinylAPI.getSettings().then(s => s.desktopLyrics.locked)'), false)
    }
    if (id === 'island') {
      assert.equal(await render('window.vinylAPI.getSettings().then(s => s.dynamicIslandEnabled)'), true)
      const display = screen.getDisplayMatching(widget.getBounds())
      assert.ok(widget.getBounds().y >= display.workArea.y, 'Widget covers the macOS menu bar')
    }
    invoke(id)
    await until('close ' + id, () => widget.isDestroyed())
  }
  assert.equal(await render('window.vinylAPI.getSettings().then(s => s.dynamicIslandEnabled)'), false)
  console.log('PASS: native menu, settings, hide, background playback, Dock, three widgets')
  await render('window.vinylAPI.saveSettings({minimizeToTray:false})')
  clearTimeout(timeout)
  timeout = setTimeout(() => { console.error('Close did not quit'); app.exit(1) }, 10000)
  win.close()
}

// Rosetta may need to translate each new renderer on a cold start.
let timeout = setTimeout(() => { console.error('Smoke test timed out'); app.exit(1) }, 150000)
app.once('quit', () => {
  clearTimeout(timeout)
  rmSync(root, { recursive: true, force: true })
})
const entry = process.argv.includes('--packaged')
  ? '../dist/mac-universal/Vinyl.app/Contents/Resources/app.asar/out/main/index.js'
  : '../out/main/index.js'
console.log('Testing', process.arch, entry)
require(entry)
smoke().catch(err => {
  console.error(err)
  app.exit(1)
})
