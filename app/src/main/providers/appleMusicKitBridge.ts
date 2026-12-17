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

// Share the exact authenticated partition created by openWebLoginWindow('apple') so all Apple ID
// session cookies (myacinfo, itspod, media-user-token, pldfltcid) are natively present!
const APPLE_SESSION_PARTITION = 'persist:vinyl-login-apple'
const BRIDGE_URL = 'https://music.apple.com/__vinyl_musickit_bridge__'
const BRIDGE_CHROME_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36'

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
  let lastReportedTime = 0;
  let lastReportedDuration = 0;
  let lastPlaybackError = '';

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
      const timer = setTimeout(() => reject(new Error('MusicKit JS 加载超时')), timeoutMs || 15000);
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
      }, 100);
    });
  }

  function bindMusicEvents(music) {
    const pushSnapshot = (extra) => {
      const cur = Number(music.currentPlaybackTime || 0);
      const dur = Number(music.currentPlaybackDuration || 0);
      const playing = Boolean(music.isPlaying);
      lastReportedTime = cur;
      lastReportedDuration = dur;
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
      lastPlaybackError = String(msg);
      report({
        currentTime: lastReportedTime,
        duration: lastReportedDuration,
        isPlaying: false,
        error: String(msg)
      });
    });
  }

  async function waitForAuthorized(music, timeoutMs) {
    if (music.isAuthorized) return true;
    const deadline = Date.now() + (timeoutMs || 4500);
    while (Date.now() < deadline) {
      if (music.isAuthorized) return true;
      await new Promise((r) => setTimeout(r, 120));
    }
    return Boolean(music.isAuthorized);
  }

  async function ensureConfigured(devToken, userToken, storefront) {
    const key = devToken.slice(0, 24) + '|' + userToken.slice(0, 24) + '|' + (storefront || 'cn');
    if (musicInstance && configuredKey === key) {
      if (!musicInstance.isAuthorized && musicInstance.storekit) {
        try {
          musicInstance.storekit.userToken = userToken;
          await waitForAuthorized(musicInstance, 3500);
        } catch (_) {}
      }
      return musicInstance;
    }

    const MK = await waitForMusicKit(15000);

    // Seed storage & cookie keys that StoreKit reads during initialization
    try {
      const prefix = devToken.split('.')[0] || 'am';
      localStorage.setItem('music.' + prefix + '.media-user-token', userToken);
      localStorage.setItem('music.media-user-token', userToken);
      localStorage.setItem('media-user-token', userToken);
    } catch (_) {}

    let music;
    try {
      music = await MK.configure({
        developerToken: devToken,
        storefrontId: storefront || 'cn',
        bitrate: MK.PlaybackBitrate ? MK.PlaybackBitrate.HIGH : 256,
        app: { name: 'Vinyl', build: '1.4.3' }
      });
    } catch (_) {
      music = MK.getInstance();
    }

    if (!music) throw new Error('MusicKit 实例初始化失败');

    // Inject authenticated Media-User-Token into StoreKit and wait for async runTokenValidations()
    // so music.isAuthorized flips to true BEFORE setQueue() requests the stream manifest!
    try {
      if (music.storekit) {
        music.storekit.userToken = userToken;
        if (typeof music.storekit.updateUserTokenFromStorage === 'function' && !music.storekit.userToken) {
          music.storekit.updateUserTokenFromStorage();
        }
        await waitForAuthorized(music, 4500);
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
        lastPlaybackError = '';
        const music = await ensureConfigured(params.developerToken, params.musicUserToken, params.storefront);
        if (typeof params.volume === 'number') {
          music.volume = Math.max(0, Math.min(1, params.volume));
        }

        try {
          if (music.isPlaying) await music.stop();
        } catch (_) {}

        const catalogId = params.catalogId && !String(params.catalogId).startsWith('i.')
          ? String(params.catalogId)
          : '';
        const libraryId = params.libraryId ? String(params.libraryId) : '';

        const queueCandidates = [];
        if (catalogId) queueCandidates.push({ song: catalogId, startPlaying: true });
        if (libraryId && libraryId !== catalogId) {
          queueCandidates.push(
            libraryId.startsWith('i.')
              ? { librarySong: libraryId, startPlaying: true }
              : { song: libraryId, startPlaying: true }
          );
        }
        if (queueCandidates.length === 0) {
          return { ok: false, error: '缺少可播放的 Apple Music 曲目 ID' };
        }

        let queued = false;
        let lastQueueErr = null;
        for (const qSpec of queueCandidates) {
          try {
            await music.setQueue(qSpec);
            queued = true;
            break;
          } catch (qErr) {
            lastQueueErr = qErr;
          }
        }
        if (!queued) {
          throw lastQueueErr || new Error('Apple Music 队列加载失败');
        }

        if (!music.isPlaying) {
          await music.play();
        }

        // Wait up to 9s for Widevine CDM license acquisition & full-length HLS playback start
        const startTs = Date.now();
        let sawPreviewOnly = false;
        const isFullTrack = (dur, cur) =>
          dur > 35 || (music.isAuthorized && dur > 0 && dur < 29 && cur > 0.35);

        while (Date.now() - startTs < 9000) {
          const dur = Number(music.currentPlaybackDuration || 0);
          const cur = Number(music.currentPlaybackTime || 0);
          if (music.isPlaying && isFullTrack(dur, cur)) {
            return { ok: true, duration: dur };
          }
          if (music.isPlaying && dur >= 29 && dur <= 35 && cur > 0.45) {
            sawPreviewOnly = true;
            break;
          }
          if (lastPlaybackError && Date.now() - startTs > 1500) {
            break;
          }
          await new Promise((r) => setTimeout(r, 150));
        }

        const finalDur = Number(music.currentPlaybackDuration || 0);
        if (music.isPlaying && isFullTrack(finalDur, Number(music.currentPlaybackTime || 0))) {
          return { ok: true, duration: finalDur };
        }

        try { await music.stop(); } catch (_) {}
        if (sawPreviewOnly) {
          return {
            ok: false,
            error: '当前 Apple ID 仅返回 30 秒试听片段（请确认订阅有效或重新登录 Apple Music）'
          };
        }
        return {
          ok: false,
          error: lastPlaybackError || 'Apple Music 完整流未能起播（请确认已开通有效订阅且网络可连接 DRM 许可服务）'
        };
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
 * Lazy hidden BrowserWindow host running official Apple MusicKit JS v3 directly on the authentic
 * `https://music.apple.com` origin inside `persist:vinyl-login-apple` (sharing the user's real
 * Apple ID login cookies) so CastLabs Widevine CDM decrypts full-length Apple Music streams cleanly
 * on Windows with ZERO CORS conflicts and 0 MB overhead when not using Apple Music.
 */
export class AppleMusicKitBridge {
  private win: BrowserWindow | null = null
  private protocolInstalled = false
  private readyPromise: Promise<BrowserWindow> | null = null

  private ensureProtocolHandler(): void {
    if (this.protocolInstalled) return
    this.protocolInstalled = true
    const ses = session.fromPartition(APPLE_SESSION_PARTITION)
    const html = buildMusicKitBridgeHtml()

    ses.protocol.handle('https', (req) => {
      if (req.url === BRIDGE_URL) {
        return new Response(html, {
          status: 200,
          headers: { 'content-type': 'text/html; charset=utf-8' }
        })
      }
      return ses.fetch(req, { bypassCustomProtocolHandlers: true })
    })
  }

  private async syncUserTokenCookie(musicUserToken: string): Promise<void> {
    if (!musicUserToken) return
    const ses = session.fromPartition(APPLE_SESSION_PARTITION)
    try {
      await ses.cookies.set({
        url: 'https://music.apple.com',
        name: 'media-user-token',
        value: musicUserToken,
        domain: '.apple.com',
        path: '/',
        secure: true,
        sameSite: 'no_restriction'
      })
    } catch {
      // ignore if cookie already set
    }
  }

  private async ensureWindow(musicUserToken?: string): Promise<BrowserWindow> {
    if (musicUserToken) {
      await this.syncUserTokenCookie(musicUserToken)
    }
    if (this.win && !this.win.isDestroyed()) return this.win
    if (this.readyPromise) return this.readyPromise

    this.readyPromise = (async () => {
      this.ensureProtocolHandler()

      const win = new BrowserWindow({
        show: false,
        width: 360,
        height: 240,
        skipTaskbar: true,
        webPreferences: {
          partition: APPLE_SESSION_PARTITION,
          preload: join(__dirname, '../preload/index.js'),
          contextIsolation: true,
          nodeIntegration: false,
          backgroundThrottling: false
        }
      })

      win.webContents.setUserAgent(BRIDGE_CHROME_UA)
      win.webContents.setAudioMuted(false)

      win.on('closed', () => {
        this.win = null
        this.readyPromise = null
      })

      await win.loadURL(BRIDGE_URL)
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
      const win = await this.ensureWindow(params.musicUserToken)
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
      this.win.destroy()
      this.win = null
    }
    this.readyPromise = null
  }
}
