import http from 'http'
import { join } from 'path'
import { BrowserWindow, session } from 'electron'

export interface AppleBridgeStateEvent {
  currentTime: number
  duration: number
  isPlaying: boolean
  ended?: boolean
  error?: string
}

export interface AppleMusicKitPlayParams {
  developerToken: string
  musicUserToken: string
  storefront: string
  catalogId?: string
  libraryId?: string
  volume: number
}

export interface AppleMusicKitPlayResult {
  ok: boolean
  duration?: number
  error?: string
}

const MUSICKIT_PARTITION = 'persist:vinyl-apple-musickit'
const APPLE_ORIGIN = 'https://music.apple.com'

function buildMusicKitBridgeHtml(): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>Vinyl Apple MusicKit Bridge</title>
  <script src="https://js-cdn.music.apple.com/musickit/v3/musickit.js" async></script>
</head>
<body>
<script>
(function () {
  let configuredKey = '';
  let musicInstance = null;
  let lastReportedPlaying = false;
  let lastReportedTime = 0;
  let lastReportedDuration = 0;
  let playWatchdog = null;

  function report(payload) {
    try {
      if (window.vinylAPI && window.vinylAPI.reportAppleBridgeState) {
        window.vinylAPI.reportAppleBridgeState(payload);
      }
    } catch (_) {}
  }

  function waitForMusicKit(timeoutMs) {
    return new Promise((resolve, reject) => {
      if (window.MusicKit) return resolve(window.MusicKit);
      const timer = setTimeout(() => reject(new Error('MusicKit JS 加载超时')), timeoutMs || 12000);
      document.addEventListener('musickitloaded', () => {
        clearTimeout(timer);
        resolve(window.MusicKit);
      }, { once: true });
      const iv = setInterval(() => {
        if (window.MusicKit) {
          clearInterval(iv);
          clearTimeout(timer);
          resolve(window.MusicKit);
        }
      }, 120);
    });
  }

  function bindMusicEvents(music) {
    const pushSnapshot = (extra) => {
      const cur = Number(music.currentPlaybackTime || 0);
      const dur = Number(music.currentPlaybackDuration || 0);
      const playing = Boolean(music.isPlaying);
      lastReportedTime = cur;
      lastReportedDuration = dur;
      lastReportedPlaying = playing;
      report(Object.assign({ currentTime: cur, duration: dur, isPlaying: playing }, extra || {}));
    };

    music.addEventListener('playbackTimeDidChange', () => pushSnapshot());
    music.addEventListener('playbackDurationDidChange', () => pushSnapshot());
    music.addEventListener('playbackStateDidChange', (ev) => {
      const stateVal = ev && typeof ev.state !== 'undefined' ? ev.state : music.playbackState;
      // MusicKit v3 PlaybackStates: 0=none, 1=loading, 2=playing, 3=paused, 4=stopped, 5=ended, 6=seeking, 8=waiting, 10=completed
      const ended = stateVal === 5 || stateVal === 10;
      pushSnapshot(ended ? { isPlaying: false, ended: true } : undefined);
    });
    music.addEventListener('mediaPlaybackError', (err) => {
      const msg = (err && (err.message || err.errorCode || String(err))) || 'Apple Music DRM 播放错误';
      report({
        currentTime: lastReportedTime,
        duration: lastReportedDuration,
        isPlaying: false,
        error: String(msg)
      });
    });
  }

  async function ensureConfigured(devToken, userToken, storefront) {
    const key = devToken.slice(0, 24) + '|' + userToken.slice(0, 24) + '|' + (storefront || 'cn');
    if (musicInstance && configuredKey === key) return musicInstance;

    const MK = await waitForMusicKit(12000);

    // Seed localStorage keys that MusicKit JS v3 checks for existing media-user-token
    try {
      const prefix = devToken.split('.')[0] || 'am';
      localStorage.setItem('music.' + prefix + '.media-user-token', userToken);
      localStorage.setItem('music.media-user-token', userToken);
    } catch (_) {}

    let music;
    try {
      music = await MK.configure({
        developerToken: devToken,
        musicUserToken: userToken,
        storefrontId: storefront || 'cn',
        bitrate: MK.PlaybackBitrate ? MK.PlaybackBitrate.HIGH : 256,
        app: { name: 'Vinyl', build: '1.4.0' }
      });
    } catch (_) {
      music = MK.getInstance();
    }

    if (!music) throw new Error('MusicKit 实例初始化失败');

    // Inject authenticated Media-User-Token directly into StoreKit internals
    try {
      if (music.storekit) {
        music.storekit.userToken = userToken;
        if (typeof music.storekit.infoRefresh === 'function') {
          await Promise.race([
            music.storekit.infoRefresh().catch(() => {}),
            new Promise((r) => setTimeout(r, 3500))
          ]);
        }
      }
      if ('musicUserToken' in music) {
        try { music.musicUserToken = userToken; } catch (_) {}
      }
    } catch (_) {}

    if (!musicInstance) {
      bindMusicEvents(music);
    }
    musicInstance = music;
    configuredKey = key;
    return music;
  }

  window.__vinylMusicKit = {
    async checkWidevine() {
      try {
        if (!navigator.requestMediaKeySystemAccess) return { ok: false, reason: 'no-eme' };
        await navigator.requestMediaKeySystemAccess('com.widevine.alpha', [{
          initDataTypes: ['cenc'],
          audioCapabilities: [{ contentType: 'audio/mp4; codecs="mp4a.40.2"' }]
        }]);
        return { ok: true };
      } catch (e) {
        return { ok: false, reason: e && e.message ? e.message : String(e) };
      }
    },

    async playTrack(params) {
      try {
        if (playWatchdog) { clearTimeout(playWatchdog); playWatchdog = null; }
        const music = await ensureConfigured(params.developerToken, params.musicUserToken, params.storefront);
        if (typeof params.volume === 'number') {
          music.volume = Math.max(0, Math.min(1, params.volume));
        }

        const queueSpec = params.catalogId && !String(params.catalogId).startsWith('i.')
          ? { song: String(params.catalogId), startPlaying: true }
          : { librarySong: String(params.libraryId || params.catalogId || ''), startPlaying: true };

        try {
          await music.setQueue(queueSpec);
        } catch (firstErr) {
          if (params.libraryId && queueSpec.song) {
            await music.setQueue({ librarySong: String(params.libraryId), startPlaying: true });
          } else {
            throw firstErr;
          }
        }

        if (!music.isPlaying) {
          await music.play();
        }

        // Wait up to 5.5s for DRM license acquisition & playback start
        const startTs = Date.now();
        while (Date.now() - startTs < 5500) {
          const dur = Number(music.currentPlaybackDuration || 0);
          const cur = Number(music.currentPlaybackTime || 0);
          if (music.isPlaying && (dur > 35 || cur > 0.25)) {
            return { ok: true, duration: dur };
          }
          await new Promise((r) => setTimeout(r, 150));
        }

        const finalDur = Number(music.currentPlaybackDuration || 0);
        if (music.isPlaying && finalDur > 0) {
          return { ok: true, duration: finalDur };
        }
        try { await music.stop(); } catch (_) {}
        return { ok: false, error: 'Apple Music 完整流未能起播（可能需要有效的 Apple Music 会员订阅）' };
      } catch (e) {
        return { ok: false, error: e && e.message ? e.message : String(e) };
      }
    },

    async resume() {
      if (!musicInstance) return false;
      await musicInstance.play();
      return true;
    },

    async pause() {
      if (!musicInstance) return false;
      musicInstance.pause();
      return true;
    },

    async seek(sec) {
      if (!musicInstance) return false;
      await musicInstance.seekToTime(Math.max(0, Number(sec) || 0));
      return true;
    },

    setVolume(vol) {
      if (!musicInstance) return false;
      musicInstance.volume = Math.max(0, Math.min(1, Number(vol) || 0));
      return true;
    },

    async stop() {
      if (!musicInstance) return false;
      try { await musicInstance.stop(); } catch (_) {}
      return true;
    }
  };
})();
</script>
</body>
</html>`
}

/**
 * Lazy hidden BrowserWindow host running official Apple MusicKit JS v3 on a localhost
 * Secure Context (`http://127.0.0.1:<port>/musickit`) so CastLabs Widevine CDM can decrypt
 * full-length Apple Music streams cleanly with 0 MB overhead when not using Apple Music.
 */
export class AppleMusicKitBridge {
  private server: http.Server | null = null
  private port = 0
  private win: BrowserWindow | null = null
  private hooksInstalled = false
  private readyPromise: Promise<BrowserWindow> | null = null

  private ensureServer(): Promise<number> {
    if (this.server && this.port > 0) return Promise.resolve(this.port)
    return new Promise((resolve, reject) => {
      const html = buildMusicKitBridgeHtml()
      const srv = http.createServer((req, res) => {
        if (req.url && req.url.startsWith('/musickit')) {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
          res.end(html)
          return
        }
        res.writeHead(404)
        res.end('Not Found')
      })
      srv.on('error', reject)
      srv.listen(0, '127.0.0.1', () => {
        const addr = srv.address()
        if (addr && typeof addr === 'object') {
          this.server = srv
          this.port = addr.port
          resolve(addr.port)
        } else {
          reject(new Error('Failed to bind local MusicKit bridge server'))
        }
      })
    })
  }

  private installSessionHooks(port: number): void {
    if (this.hooksInstalled) return
    this.hooksInstalled = true
    const ses = session.fromPartition(MUSICKIT_PARTITION)
    const localOrigin = `http://127.0.0.1:${port}`

    ses.webRequest.onBeforeSendHeaders(
      { urls: ['https://*.apple.com/*', 'https://*.mzstatic.com/*'] },
      (details, callback) => {
        const headers = { ...details.requestHeaders }
        headers['Origin'] = APPLE_ORIGIN
        headers['Referer'] = `${APPLE_ORIGIN}/`
        callback({ requestHeaders: headers })
      }
    )

    ses.webRequest.onHeadersReceived(
      { urls: ['https://*.apple.com/*', 'https://*.mzstatic.com/*'] },
      (details, callback) => {
        const headers = { ...(details.responseHeaders ?? {}) }
        for (const k of Object.keys(headers)) {
          const low = k.toLowerCase()
          if (
            low === 'access-control-allow-origin' ||
            low === 'access-control-allow-credentials' ||
            low === 'access-control-allow-headers'
          ) {
            delete headers[k]
          }
        }
        headers['Access-Control-Allow-Origin'] = [localOrigin]
        headers['Access-Control-Allow-Credentials'] = ['true']
        headers['Access-Control-Allow-Headers'] = [
          'Authorization, Media-User-Token, Music-User-Token, Content-Type, X-Apple-Music-User-Token, X-Requested-With'
        ]
        callback({ responseHeaders: headers })
      }
    )
  }

  private async ensureWindow(): Promise<BrowserWindow> {
    if (this.win && !this.win.isDestroyed()) return this.win
    if (this.readyPromise) return this.readyPromise

    this.readyPromise = (async () => {
      const port = await this.ensureServer()
      this.installSessionHooks(port)

      const win = new BrowserWindow({
        show: false,
        width: 320,
        height: 240,
        skipTaskbar: true,
        webPreferences: {
          partition: MUSICKIT_PARTITION,
          preload: join(__dirname, '../preload/index.js'),
          contextIsolation: true,
          nodeIntegration: false,
          backgroundThrottling: false
        }
      })

      win.on('closed', () => {
        this.win = null
        this.readyPromise = null
      })

      await win.loadURL(`http://127.0.0.1:${port}/musickit`)
      this.win = win
      return win
    })()

    try {
      return await this.readyPromise
    } catch (err) {
      this.readyPromise = null
      throw err
    }
  }

  async playTrack(params: AppleMusicKitPlayParams): Promise<AppleMusicKitPlayResult> {
    try {
      const win = await this.ensureWindow()
      const res = (await win.webContents.executeJavaScript(
        `window.__vinylMusicKit.playTrack(${JSON.stringify(params)})`,
        true
      )) as AppleMusicKitPlayResult
      return res ?? { ok: false, error: 'MusicKit 未返回结果' }
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Apple MusicKit 启动失败'
      }
    }
  }

  async resume(): Promise<void> {
    if (!this.win || this.win.isDestroyed()) return
    await this.win.webContents.executeJavaScript('window.__vinylMusicKit?.resume()', true).catch(() => {})
  }

  async pause(): Promise<void> {
    if (!this.win || this.win.isDestroyed()) return
    await this.win.webContents.executeJavaScript('window.__vinylMusicKit?.pause()', true).catch(() => {})
  }

  async seek(timeSec: number): Promise<void> {
    if (!this.win || this.win.isDestroyed()) return
    await this.win.webContents
      .executeJavaScript(`window.__vinylMusicKit?.seek(${Number(timeSec) || 0})`, true)
      .catch(() => {})
  }

  async setVolume(volume: number): Promise<void> {
    if (!this.win || this.win.isDestroyed()) return
    await this.win.webContents
      .executeJavaScript(`window.__vinylMusicKit?.setVolume(${Number(volume) || 0})`, true)
      .catch(() => {})
  }

  async stop(): Promise<void> {
    if (!this.win || this.win.isDestroyed()) return
    await this.win.webContents.executeJavaScript('window.__vinylMusicKit?.stop()', true).catch(() => {})
  }

  dispose(): void {
    if (this.win && !this.win.isDestroyed()) {
      try {
        this.win.destroy()
      } catch {
        // ignore
      }
    }
    this.win = null
    this.readyPromise = null
    if (this.server) {
      try {
        this.server.close()
      } catch {
        // ignore
      }
      this.server = null
      this.port = 0
    }
  }
}
