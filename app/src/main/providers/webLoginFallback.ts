import { BrowserWindow, session } from 'electron'
import type { OnlineSource } from '../../shared/types'

export interface WebLoginConfig {
  source: OnlineSource
  title: string
  url: string
  cookieDomains: string[]
  isAuthenticated: (cookieMap: Map<string, string>) => boolean
  parent?: BrowserWindow | null
}

export interface WebLoginCapture {
  cookieHeader: string
  cookieMap: Map<string, string>
}

export function openWebLoginWindow(config: WebLoginConfig): Promise<WebLoginCapture> {
  return new Promise((resolve, reject) => {
    const partition = `${process.platform === 'darwin' ? '' : 'persist:'}vinyl-login-${config.source}`
    const ses = session.fromPartition(partition)

    const loginWin = new BrowserWindow({
      width: 1280,
      height: 840,
      show: false,
      resizable: true,
      maximizable: true,
      title: config.title,
      parent: config.parent ?? undefined,
      modal: false,
      autoHideMenuBar: true,
      backgroundColor: '#12151a',
      webPreferences: {
        partition,
        nodeIntegration: false,
        contextIsolation: true
      }
    })

    // Always open official web login full-screen (maximized) for clean QR / OAuth visibility
    loginWin.maximize()
    loginWin.show()

    // Keep OAuth popups inside the maximized login window so cookies are always captured
    loginWin.webContents.setWindowOpenHandler(({ url }) => {
      if (url && /^https?:\/\//i.test(url)) {
        void loginWin.loadURL(url)
      }
      return { action: 'deny' }
    })

    let settled = false
    const finish = (cb: () => void) => {
      if (settled) return
      settled = true
      clearInterval(timer)
      cb()
    }

    const collectCookies = async (): Promise<WebLoginCapture> => {
      const cookieMap = new Map<string, string>()
      for (const domain of config.cookieDomains) {
        const list = await ses.cookies.get({ domain })
        for (const c of list) {
          cookieMap.set(c.name, c.value)
        }
      }
      const cookieHeader = Array.from(cookieMap.entries())
        .map(([k, v]) => `${k}=${v}`)
        .join('; ')
      return { cookieHeader, cookieMap }
    }

    const timer = setInterval(async () => {
      if (settled || loginWin.isDestroyed()) return
      try {
        const captured = await collectCookies()
        if (config.isAuthenticated(captured.cookieMap)) {
          finish(() => {
            if (!loginWin.isDestroyed()) loginWin.close()
            resolve(captured)
          })
        }
      } catch {
        // ignore transient errors while page navigates
      }
    }, 1200)

    loginWin.on('closed', async () => {
      if (settled) return
      try {
        const captured = await collectCookies()
        if (config.isAuthenticated(captured.cookieMap)) {
          finish(() => resolve(captured))
          return
        }
      } catch {
        // ignore
      }
      finish(() => reject(new Error('登录窗口已关闭，未检测到有效登录状态')))
    })

    // Clear stale cookies so user gets a fresh login prompt
    ses.clearStorageData({ storages: ['cookies'] }).finally(() => {
      if (!loginWin.isDestroyed()) {
        loginWin.loadURL(config.url).catch((err) => {
          finish(() => reject(err))
        })
      }
    })
  })
}
