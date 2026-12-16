import React, { useCallback, useEffect, useRef, useState } from 'react'
import {
  Disc3,
  ExternalLink,
  FolderPlus,
  Globe,
  HardDrive,
  Loader2,
  LogOut,
  RefreshCw,
  Server,
  Settings2,
  Trash2,
  X
} from 'lucide-react'
import type {
  CustomSourceProtocol,
  MusicSource,
  OnlineSource,
  QrLoginSession
} from '../../../shared/types'
import { useAppStore } from '../store/useAppStore'
import { SOURCE_META } from './SourceSwitcherBar'
import { VinylLogo } from './VinylLogo'

const ORDERED_SOURCES: MusicSource[] = [
  'qq',
  'netease',
  'kugou',
  'kugou_lite',
  'spotify',
  'qishui',
  'bodian',
  'apple',
  'custom',
  'local'
]

const QR_SUPPORTED_SOURCES = new Set<OnlineSource>(['qq', 'netease', 'kugou', 'kugou_lite'])

const WEB_LOGIN_COPY: Partial<
  Record<OnlineSource, { badge: string; title: string; subtitle: string; note: string }>
> = {
  spotify: {
    badge: '全屏官方网页登录',
    title: '登录 Spotify',
    subtitle: '点击下方按钮全屏打开 Spotify 官方登录页，完成认证后自动捕获会话并同步收藏与歌单。',
    note: '提示：请确保当前网络环境可正常访问 open.spotify.com，凭证仅使用 Windows DPAPI 加密存于本机。'
  },
  qishui: {
    badge: '全屏官方网页登录',
    title: '登录汽水音乐',
    subtitle: '点击下方按钮全屏打开汽水音乐官网，支持汽水音乐 / 抖音 App 扫码或手机号登录，完成后自动同步曲库。',
    note: '凭证仅使用 Windows DPAPI 加密保存在本机，不会上传至任何第三方服务器。'
  },
  apple: {
    badge: '全屏官方网页登录',
    title: '登录 Apple Music',
    subtitle: '点击下方按钮全屏打开 Apple Music 官网登录你的 Apple Account，自动同步资料库专辑、歌单与歌曲。',
    note: '凭证仅使用 Windows DPAPI 加密保存在本机，仅用于同步你的个人资料库与合法播放权限。'
  },
  bodian: {
    badge: '全屏官方网页登录',
    title: '登录波点音乐',
    subtitle: '点击下方按钮全屏打开波点音乐官方登录页（支持扫码或账号登录），完成后自动同步个人歌单。',
    note: '凭证仅使用 Windows DPAPI 加密保存在本机，不会上传至任何第三方服务器。'
  }
}

export const AuthModal: React.FC = () => {
  const showSourceHub = useAppStore((s) => s.showSourceHub)
  const isFirstRunLogin = useAppStore((s) => s.isFirstRunLogin)
  const selectedSource = useAppStore((s) => s.sourceHubTab)
  const activeSource = useAppStore((s) => s.activeSource)
  const authStatuses = useAppStore((s) => s.authStatuses)
  const localFolders = useAppStore((s) => s.localFolders)

  const closeSourceHub = useAppStore((s) => s.closeSourceHub)
  const setSourceHubTab = useAppStore((s) => s.setSourceHubTab)
  const setActiveSource = useAppStore((s) => s.setActiveSource)
  const refreshAuthStatuses = useAppStore((s) => s.refreshAuthStatuses)
  const refreshSource = useAppStore((s) => s.refreshSource)
  const pickAndAddLocalFolder = useAppStore((s) => s.pickAndAddLocalFolder)
  const removeLocalFolder = useAppStore((s) => s.removeLocalFolder)
  const rescanLocalFolders = useAppStore((s) => s.rescanLocalFolders)
  const showToast = useAppStore((s) => s.showToast)

  const [session, setSession] = useState<QrLoginSession | null>(null)
  const [wxSession, setWxSession] = useState<QrLoginSession | null>(null)
  const [qmAppSession, setQmAppSession] = useState<QrLoginSession | null>(null)
  const [statusText, setStatusText] = useState('正在生成二维码...')
  const [qrLoading, setQrLoading] = useState(false)
  const [fallbackBusy, setFallbackBusy] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const [expired, setExpired] = useState(false)
  const pollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const qrGenRef = useRef(0)
  const pollInFlightRef = useRef(false)

  // Custom source form state
  const [editingCustom, setEditingCustom] = useState(false)
  const [customName, setCustomName] = useState('我的自定义音源')
  const [customProtocol, setCustomProtocol] = useState<CustomSourceProtocol>('subsonic')
  const [customBaseUrl, setCustomBaseUrl] = useState('')
  const [customUsername, setCustomUsername] = useState('')
  const [customPassword, setCustomPassword] = useState('')
  const [customApiKey, setCustomApiKey] = useState('')
  const [customHeadersJson, setCustomHeadersJson] = useState('')
  const [customBusy, setCustomBusy] = useState(false)
  const [customFeedback, setCustomFeedback] = useState<{ ok: boolean; text: string } | null>(null)

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current) {
      clearInterval(pollTimerRef.current)
      pollTimerRef.current = null
    }
  }, [])

  const isOnline = selectedSource !== 'local'
  const isCustom = selectedSource === 'custom'
  const onlineAuth = isOnline ? authStatuses[selectedSource as OnlineSource] : null
  const isLoggedIn = Boolean(onlineAuth?.loggedIn)
  const supportsQr = isOnline && !isCustom && QR_SUPPORTED_SOURCES.has(selectedSource as OnlineSource)

  const initQr = useCallback(
    async (target: OnlineSource) => {
      stopPolling()
      const gen = ++qrGenRef.current
      pollInFlightRef.current = false
      setQrLoading(true)
      setExpired(false)
      setSession(null)
      setWxSession(null)
      setQmAppSession(null)
      setStatusText(
        target === 'qq'
          ? '正在同时生成 QQ / 微信 / QQ音乐 App 扫码二维码...'
          : '正在向平台请求登录二维码...'
      )
      try {
        if (target === 'qq') {
          const [qqRes, wxRes, appRes] = await Promise.allSettled([
            window.vinylAPI.startQrLogin('qq', 'qq'),
            window.vinylAPI.startQrLogin('qq', 'wechat'),
            window.vinylAPI.startQrLogin('qq', 'qqmusic')
          ])
          if (gen !== qrGenRef.current) return
          const qqQr = qqRes.status === 'fulfilled' ? qqRes.value : null
          const wxQr = wxRes.status === 'fulfilled' ? wxRes.value : null
          const appQr = appRes.status === 'fulfilled' ? appRes.value : null
          if (!qqQr && !wxQr && !appQr) {
            throw new Error('二维码暂不可用，请点击下方全屏官网登录')
          }
          setSession(qqQr)
          setWxSession(wxQr)
          setQmAppSession(appQr)
          setStatusText('支持手机 QQ / 微信 / QQ音乐 App 任一应用直接扫码登录')
          setQrLoading(false)

          let qqAlive = Boolean(qqQr)
          let wxAlive = Boolean(wxQr)
          let appAlive = Boolean(appQr)

          pollTimerRef.current = setInterval(async () => {
            if (pollInFlightRef.current || gen !== qrGenRef.current) return
            pollInFlightRef.current = true
            try {
              const tasks: Array<
                Promise<{
                  kind: 'qq' | 'wechat' | 'qqmusic'
                  res: Awaited<ReturnType<typeof window.vinylAPI.pollQrLogin>>
                }>
              > = []
              if (qqQr && qqAlive) {
                tasks.push(
                  window.vinylAPI.pollQrLogin('qq', qqQr.sessionId).then((res) => ({ kind: 'qq', res }))
                )
              }
              if (wxQr && wxAlive) {
                tasks.push(
                  window.vinylAPI.pollQrLogin('qq', wxQr.sessionId).then((res) => ({ kind: 'wechat', res }))
                )
              }
              if (appQr && appAlive) {
                tasks.push(
                  window.vinylAPI.pollQrLogin('qq', appQr.sessionId).then((res) => ({ kind: 'qqmusic', res }))
                )
              }
              const settled = await Promise.allSettled(tasks)
              if (gen !== qrGenRef.current) return
              for (const item of settled) {
                if (item.status !== 'fulfilled') continue
                const { kind, res } = item.value
                if (res.status === 'confirmed') {
                  stopPolling()
                  await refreshAuthStatuses()
                  await setActiveSource('qq')
                  await refreshSource('qq')
                  showToast(`${SOURCE_META.qq.label} 登录成功`)
                  closeSourceHub()
                  return
                }
                if (res.status === 'scanned') {
                  setStatusText(res.message)
                } else if (res.status === 'expired' || res.status === 'error') {
                  if (kind === 'qq') qqAlive = false
                  else if (kind === 'wechat') wxAlive = false
                  else appAlive = false
                  if (res.status === 'error' && res.message) {
                    setStatusText(res.message)
                  }
                }
              }
              if (!qqAlive && !wxAlive && !appAlive) {
                setExpired(true)
                setStatusText('二维码已过期，请点击刷新')
                stopPolling()
              }
            } finally {
              pollInFlightRef.current = false
            }
          }, 1600)
          return
        }

        const qr = await window.vinylAPI.startQrLogin(target)
        if (gen !== qrGenRef.current) return
        setSession(qr)
        setStatusText(qr.message ?? '请使用手机客户端扫码登录')
        setQrLoading(false)

        pollTimerRef.current = setInterval(async () => {
          if (pollInFlightRef.current || gen !== qrGenRef.current) return
          pollInFlightRef.current = true
          try {
            const res = await window.vinylAPI.pollQrLogin(target, qr.sessionId)
            if (gen !== qrGenRef.current) return
            setStatusText(res.message)
            if (res.status === 'expired' || res.status === 'error') {
              setExpired(true)
              stopPolling()
            } else if (res.status === 'confirmed') {
              stopPolling()
              await refreshAuthStatuses()
              await setActiveSource(target)
              await refreshSource(target)
              showToast(`${SOURCE_META[target].label} 登录成功`)
              closeSourceHub()
            }
          } catch {
            // keep polling unless expired
          } finally {
            pollInFlightRef.current = false
          }
        }, 1600)
      } catch (err) {
        if (gen !== qrGenRef.current) return
        setQrLoading(false)
        setExpired(true)
        setStatusText(err instanceof Error ? err.message : '原生二维码获取失败，可使用全屏官网登录')
      }
    },
    [closeSourceHub, refreshAuthStatuses, refreshSource, setActiveSource, showToast, stopPolling]
  )

  useEffect(() => {
    if (!showSourceHub || !isOnline || isLoggedIn || !supportsQr) {
      qrGenRef.current += 1
      stopPolling()
      setSession(null)
      setWxSession(null)
      setQmAppSession(null)
      setStatusText('')
      setQrLoading(false)
      setExpired(false)
      return
    }
    void initQr(selectedSource as OnlineSource)
    return () => {
      qrGenRef.current += 1
      stopPolling()
    }
  }, [showSourceHub, isOnline, isLoggedIn, supportsQr, selectedSource, initQr, stopPolling])

  useEffect(() => {
    if (!showSourceHub || selectedSource !== 'custom') return
    let active = true
    setCustomFeedback(null)
    void window.vinylAPI
      .getCustomSourceConfig()
      .then((cfg) => {
        if (!active || !cfg) return
        setCustomName(cfg.name || '我的自定义音源')
        setCustomProtocol(cfg.protocol === 'custom-json' ? 'custom-json' : 'subsonic')
        setCustomBaseUrl(cfg.baseUrl || '')
        setCustomUsername(cfg.username || '')
        setCustomPassword(cfg.password || '')
        setCustomApiKey(cfg.apiKey || '')
        setCustomHeadersJson(cfg.headersJson || '')
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [showSourceHub, selectedSource])

  if (!showSourceHub) return null

  const meta = SOURCE_META[selectedSource]

  const handleSelectSidebarSource = (src: MusicSource) => {
    setSourceHubTab(src)
    setEditingCustom(false)
    setCustomFeedback(null)
    const connected = src === 'local' || Boolean(authStatuses[src]?.loggedIn)
    if (connected && src !== activeSource) {
      void setActiveSource(src)
    }
  }

  const handleSaveCustomSource = async (e: React.FormEvent) => {
    e.preventDefault()
    const baseUrl = customBaseUrl.trim()
    if (!baseUrl) {
      setCustomFeedback({ ok: false, text: '请先填写服务端 Base URL（例如 https://music.example.com）' })
      return
    }
    setCustomBusy(true)
    setCustomFeedback(null)
    try {
      const res = await window.vinylAPI.saveCustomSourceConfig({
        name: customName.trim() || '自定义音源',
        protocol: customProtocol,
        baseUrl,
        username: customUsername.trim() || undefined,
        password: customPassword || undefined,
        apiKey: customApiKey.trim() || undefined,
        headersJson: customHeadersJson.trim() || undefined
      })
      if (!res.ok) {
        setCustomFeedback({ ok: false, text: res.message || '连接验证失败' })
        return
      }
      await refreshAuthStatuses()
      await setActiveSource('custom')
      await refreshSource('custom')
      showToast(res.message || '自定义音源已连接')
      setEditingCustom(false)
      closeSourceHub()
    } catch (err) {
      setCustomFeedback({
        ok: false,
        text: err instanceof Error ? err.message : '连接测试失败，请检查地址与凭据'
      })
    } finally {
      setCustomBusy(false)
    }
  }

  const handleWebFallback = async () => {
    if (!isOnline) return
    const target = selectedSource as OnlineSource
    stopPolling()
    setFallbackBusy(true)
    try {
      await window.vinylAPI.openWebLoginFallback(target)
      await refreshAuthStatuses()
      await setActiveSource(target)
      await refreshSource(target)
      showToast(`${SOURCE_META[target].label} 登录成功`)
      closeSourceHub()
    } catch (err) {
      setStatusText(err instanceof Error ? err.message : '官方窗口登录未完成')
    } finally {
      setFallbackBusy(false)
    }
  }

  const handleSyncData = async () => {
    setSyncing(true)
    try {
      if (selectedSource !== activeSource) {
        await setActiveSource(selectedSource)
      }
      if (selectedSource === 'local') {
        await rescanLocalFolders()
      } else {
        await refreshSource(selectedSource)
      }
      showToast(`已同步 ${meta.label} 曲库数据`)
    } finally {
      setSyncing(false)
    }
  }

  const handleLogout = async () => {
    if (!isOnline) return
    const target = selectedSource as OnlineSource
    await window.vinylAPI.logout(target)
    await refreshAuthStatuses()
    await refreshSource(target)
    showToast(`已退出 ${SOURCE_META[target].label}`)
  }

  return (
    <div className="modal-backdrop source-hub-backdrop" onClick={closeSourceHub}>
      <div
        className="source-hub-modal"
        style={{ '--hub-glow': meta.glowColor, '--hub-ring': meta.ringColor } as React.CSSProperties}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Left Studio Signal-Source Sidebar */}
        <aside className="source-hub-sidebar">
          {isFirstRunLogin ? (
            <div className="source-hub-welcome-brand">
              <VinylLogo size={24} showWordmark />
              <div className="source-hub-welcome-sub">首次使用 · 选择并登录你的音源</div>
            </div>
          ) : (
            <div className="source-hub-sidebar-eyebrow">AUDIO SOURCES</div>
          )}

          {ORDERED_SOURCES.map((src) => {
            const itemMeta = SOURCE_META[src]
            const selected = selectedSource === src
            const auth = src === 'local' ? null : authStatuses[src]
            const connected = src === 'local' ? localFolders.length > 0 : Boolean(auth?.loggedIn)
            const subtitle =
              src === 'local'
                ? localFolders.length > 0
                  ? `${localFolders.length} 个目录`
                  : '未关联'
                : auth?.loggedIn
                  ? auth.profile?.nickname || '已连接'
                  : src === 'custom'
                    ? '未配置'
                    : '未登录'

            return (
              <button
                key={src}
                className={`source-hub-nav-item ${selected ? 'selected' : ''}`}
                onClick={() => handleSelectSidebarSource(src)}
              >
                {selected && (
                  <span
                    className="source-hub-nav-accent"
                    style={{ background: itemMeta.badgeBg }}
                    aria-hidden="true"
                  />
                )}
                <span
                  className="source-hub-nav-icon"
                  style={{ background: itemMeta.badgeBg, color: itemMeta.badgeColor }}
                >
                  {itemMeta.badgeText}
                </span>
                <div className="source-hub-nav-text">
                  <div className="source-hub-nav-title">{itemMeta.label}</div>
                  <div className={`source-hub-nav-sub ${connected ? 'connected' : ''}`}>
                    <span className={`source-hub-green-dot ${connected ? 'on' : ''}`} />
                    <span>{subtitle}</span>
                  </div>
                </div>
                {auth?.loggedIn && auth.profile?.avatarUrl && (
                  <img
                    src={auth.profile.avatarUrl}
                    alt={auth.profile.nickname}
                    className="source-hub-nav-avatar"
                  />
                )}
              </button>
            )
          })}

          <div className="source-hub-sidebar-footer">
            {isFirstRunLogin ? (
              <button
                type="button"
                className="source-hub-skip-btn"
                onClick={closeSourceHub}
              >
                暂先跳过，进入主界面
              </button>
            ) : (
              <span>HI-FI ISOLATED SPACE</span>
            )}
          </div>
        </aside>

        {/* Right Smoked-Glass Turntable Account Stage */}
        <div className="source-hub-panel">
          <div
            className="source-hub-panel-glow"
            style={{
              background: `radial-gradient(ellipse 76% 68% at 92% 6%, ${meta.glowColor} 0%, transparent 70%)`
            }}
            aria-hidden="true"
          />
          <div className="source-hub-panel-grid" aria-hidden="true" />

          {/* Panel Header */}
          <div className="source-hub-header">
            <div className="source-hub-header-title">
              <span
                className="source-hub-header-badge"
                style={{ background: meta.badgeBg, color: meta.badgeColor }}
              >
                {meta.badgeText}
              </span>
              <div>
                <div className="source-hub-header-code">{meta.englishCode}</div>
                <h3>
                  {selectedSource === 'local'
                    ? '本地高解析曲库'
                    : selectedSource === 'custom'
                      ? '自定义音源接口'
                      : `连接至 ${meta.label}`}
                </h3>
              </div>
            </div>
            <button className="source-hub-close-btn" onClick={closeSourceHub} aria-label="关闭">
              <X size={15} />
            </button>
          </div>

          {/* Panel Content */}
          {selectedSource === 'local' ? (
            <div className="source-hub-content">
              <div className="source-hub-vinyl-stage">
                <div className="source-hub-vinyl-grooves" aria-hidden="true" />
                <div className="source-hub-profile-avatar-wrap">
                  <div className="source-hub-profile-avatar source-hub-profile-avatar-fallback">
                    <HardDrive size={34} strokeWidth={1.5} />
                  </div>
                  <span
                    className="source-hub-profile-badge"
                    style={{ background: meta.badgeBg, color: meta.badgeColor }}
                  >
                    {meta.badgeText}
                  </span>
                </div>
              </div>

              <div className="source-hub-info">
                <span className="source-hub-status-chip connected">
                  <i className="source-hub-led" />
                  本地直读 · 零转码无损
                </span>
                <div className="source-hub-nickname">本地无损曲库</div>
                <div className="source-hub-submeta">
                  已关联 {localFolders.length} 个目录 · FLAC / WAV / ALAC / MP3
                </div>

                {localFolders.length > 0 && (
                  <div className="source-hub-folder-list">
                    {localFolders.map((f) => (
                      <div key={f.path} className="source-hub-folder-row">
                        <span className="source-hub-folder-path" title={f.path}>
                          {f.path}
                        </span>
                        <button
                          className="source-hub-folder-del"
                          onClick={() => void removeLocalFolder(f.path)}
                          title="移除文件夹"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <div className="source-hub-actions">
                  <button
                    className="source-hub-btn primary"
                    onClick={async () => {
                      await pickAndAddLocalFolder()
                      await setActiveSource('local')
                    }}
                  >
                    <FolderPlus size={14} />
                    <span>添加目录</span>
                  </button>
                  <button
                    className="source-hub-btn"
                    disabled={syncing}
                    onClick={() => void handleSyncData()}
                  >
                    <RefreshCw size={14} className={syncing ? 'dock-mini-cover spinning' : ''} />
                    <span>{syncing ? '扫描中...' : '同步数据'}</span>
                  </button>
                </div>
              </div>
            </div>
          ) : isCustom && (!isLoggedIn || editingCustom) ? (
            <form className="custom-source-form" onSubmit={(e) => void handleSaveCustomSource(e)}>
              <div className="custom-source-proto-row" role="tablist" aria-label="音源协议">
                <button
                  type="button"
                  className={`custom-source-proto-btn ${customProtocol === 'subsonic' ? 'active' : ''}`}
                  onClick={() => setCustomProtocol('subsonic')}
                >
                  <Server size={13} />
                  <span>Subsonic / Navidrome</span>
                </button>
                <button
                  type="button"
                  className={`custom-source-proto-btn ${customProtocol === 'custom-json' ? 'active' : ''}`}
                  onClick={() => setCustomProtocol('custom-json')}
                >
                  <Globe size={13} />
                  <span>自定义 JSON API</span>
                </button>
              </div>

              <div className="custom-source-grid">
                <label className="custom-source-field">
                  <span>音源名称</span>
                  <input
                    className="custom-source-input"
                    value={customName}
                    onChange={(e) => setCustomName(e.target.value)}
                    placeholder="例如：家用 Navidrome"
                  />
                </label>

                <label className="custom-source-field">
                  <span>服务地址 (Base URL)</span>
                  <input
                    className="custom-source-input"
                    value={customBaseUrl}
                    onChange={(e) => setCustomBaseUrl(e.target.value)}
                    placeholder={
                      customProtocol === 'subsonic'
                        ? 'https://music.example.com'
                        : 'https://api.example.com/music'
                    }
                    required
                  />
                </label>

                {customProtocol === 'subsonic' ? (
                  <>
                    <label className="custom-source-field">
                      <span>用户名</span>
                      <input
                        className="custom-source-input"
                        value={customUsername}
                        onChange={(e) => setCustomUsername(e.target.value)}
                        placeholder="Subsonic / Navidrome 账号"
                        autoComplete="username"
                      />
                    </label>
                    <label className="custom-source-field">
                      <span>密码</span>
                      <input
                        className="custom-source-input"
                        type="password"
                        value={customPassword}
                        onChange={(e) => setCustomPassword(e.target.value)}
                        placeholder="登录密码（MD5 Salt 握手）"
                        autoComplete="current-password"
                      />
                    </label>
                  </>
                ) : (
                  <>
                    <label className="custom-source-field">
                      <span>API Key / Bearer Token（可选）</span>
                      <input
                        className="custom-source-input"
                        type="password"
                        value={customApiKey}
                        onChange={(e) => setCustomApiKey(e.target.value)}
                        placeholder="自动以 Authorization: Bearer 发送"
                      />
                    </label>
                    <label className="custom-source-field">
                      <span>附加请求头 JSON（可选）</span>
                      <input
                        className="custom-source-input"
                        value={customHeadersJson}
                        onChange={(e) => setCustomHeadersJson(e.target.value)}
                        placeholder='{"X-Client":"Vinyl"}'
                      />
                    </label>
                  </>
                )}
              </div>

              <div className="custom-source-api-hint">
                {customProtocol === 'subsonic'
                  ? '兼容 Navidrome、Jellyfin-Subsonic、Airsonic、Gonic 等 OpenSubsonic 服务，支持专辑墙、歌单、搜索、无损直连与歌词。'
                  : 'JSON 接口需支持 /albums、/playlists、/search?q=、/stream/:id（返回 { url }）及可选 /lyrics/:id。'}
              </div>

              {customFeedback && (
                <div className={`custom-source-feedback ${customFeedback.ok ? 'ok' : 'err'}`}>
                  {customFeedback.text}
                </div>
              )}

              <div className="source-hub-actions">
                <button type="submit" className="source-hub-btn primary" disabled={customBusy}>
                  {customBusy ? (
                    <Loader2 size={14} className="dock-mini-cover spinning" />
                  ) : (
                    <Server size={14} />
                  )}
                  <span>{customBusy ? '连接测试中...' : '测试并连接'}</span>
                </button>
                {editingCustom && (
                  <button
                    type="button"
                    className="source-hub-btn"
                    onClick={() => setEditingCustom(false)}
                  >
                    <span>取消</span>
                  </button>
                )}
              </div>
            </form>
          ) : isLoggedIn && onlineAuth?.profile ? (
            <div className="source-hub-content">
              <div className="source-hub-vinyl-stage">
                <div className="source-hub-vinyl-grooves spinning-slow" aria-hidden="true" />
                <div className="source-hub-profile-avatar-wrap">
                  {onlineAuth.profile.avatarUrl ? (
                    <img
                      src={onlineAuth.profile.avatarUrl}
                      alt={onlineAuth.profile.nickname}
                      className="source-hub-profile-avatar"
                    />
                  ) : (
                    <div className="source-hub-profile-avatar source-hub-profile-avatar-fallback">
                      {isCustom ? <Server size={34} /> : <Disc3 size={36} />}
                    </div>
                  )}
                  <span
                    className="source-hub-profile-badge"
                    style={{ background: meta.badgeBg, color: meta.badgeColor }}
                  >
                    {meta.badgeText}
                  </span>
                </div>
              </div>

              <div className="source-hub-info">
                <span className="source-hub-status-chip connected">
                  <i className="source-hub-led" />
                  {isCustom ? '已连接 · 自定义曲库服务' : '已连接 · 个人云端曲库'}
                </span>
                <div className="source-hub-nickname">{onlineAuth.profile.nickname}</div>
                <div className="source-hub-submeta">
                  {meta.label} · {isCustom ? onlineAuth.profile.userId : `UID ${onlineAuth.profile.userId}`}
                </div>

                <div className="source-hub-actions">
                  <button
                    className="source-hub-btn primary"
                    disabled={syncing}
                    onClick={() => void handleSyncData()}
                  >
                    <RefreshCw size={14} className={syncing ? 'dock-mini-cover spinning' : ''} />
                    <span>{syncing ? '同步中...' : '同步数据'}</span>
                  </button>
                  {isCustom && (
                    <button
                      className="source-hub-btn"
                      onClick={() => setEditingCustom(true)}
                    >
                      <Settings2 size={14} />
                      <span>修改配置</span>
                    </button>
                  )}
                  <button className="source-hub-btn danger" onClick={() => void handleLogout()}>
                    <LogOut size={14} />
                    <span>{isCustom ? '断开连接' : '退出登录'}</span>
                  </button>
                </div>
              </div>
            </div>
          ) : !supportsQr ? (
            <div className="source-hub-content">
              <div className="source-hub-vinyl-stage">
                <div className="source-hub-vinyl-grooves" aria-hidden="true" />
                <div className="source-hub-profile-avatar-wrap">
                  <div
                    className="source-hub-profile-avatar source-hub-profile-avatar-fallback"
                    style={{
                      background: meta.badgeBg,
                      color: meta.badgeColor,
                      fontSize: 30,
                      fontWeight: 800
                    }}
                  >
                    {meta.badgeText}
                  </div>
                </div>
              </div>

              <div className="source-hub-info">
                <span className="source-hub-status-chip">
                  {WEB_LOGIN_COPY[selectedSource as OnlineSource]?.badge || '官方网页授权'}
                </span>
                <div className="source-hub-nickname">
                  {WEB_LOGIN_COPY[selectedSource as OnlineSource]?.title || `登录 ${meta.label}`}
                </div>
                <div className="source-hub-submeta">
                  {statusText && statusText !== '正在生成二维码...'
                    ? statusText
                    : WEB_LOGIN_COPY[selectedSource as OnlineSource]?.subtitle ||
                      `在官方登录窗口完成 ${meta.label} 认证后自动同步个人曲库。`}
                </div>
                <p className="source-hub-hint">
                  {WEB_LOGIN_COPY[selectedSource as OnlineSource]?.note ||
                    '凭证仅通过 Windows DPAPI 加密留存本机，仅用于同步你的个人曲库与合法播放权限。'}
                </p>

                <div className="source-hub-actions">
                  <button
                    className="source-hub-btn primary"
                    disabled={fallbackBusy}
                    onClick={() => void handleWebFallback()}
                  >
                    {fallbackBusy ? (
                      <Loader2 size={14} className="dock-mini-cover spinning" />
                    ) : (
                      <ExternalLink size={14} />
                    )}
                    <span>{fallbackBusy ? '等待全屏官网登录...' : '全屏打开官网登录'}</span>
                  </button>
                </div>
              </div>
            </div>
          ) : selectedSource === 'qq' ? (
            <div className="source-hub-dual-qr">
              <div className="source-hub-dual-qr-row is-trio">
                <div className="source-hub-dual-qr-card">
                  <div className="source-hub-dual-qr-label is-qq">手机 QQ 扫码</div>
                  <div className="source-hub-qr-frame is-trio">
                    <div className="source-hub-qr-box">
                      {qrLoading ? (
                        <Loader2 size={22} color="#242933" className="dock-mini-cover spinning" />
                      ) : session?.qrDataUrl ? (
                        <img
                          src={session.qrDataUrl}
                          alt="手机 QQ 登录二维码"
                          style={{ width: 122, height: 122, objectFit: 'contain' }}
                        />
                      ) : (
                        <span style={{ color: '#475569', fontSize: 10.5, padding: 8, textAlign: 'center' }}>
                          QQ 二维码加载失败
                        </span>
                      )}
                      {expired && (
                        <div className="source-hub-qr-expired">
                          <button
                            className="primary-pill-btn"
                            style={{ padding: '5px 10px', fontSize: 11 }}
                            onClick={() => void initQr('qq')}
                          >
                            <RefreshCw size={11} />
                            刷新
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                <div className="source-hub-dual-qr-card">
                  <div className="source-hub-dual-qr-label is-wx">手机微信扫码</div>
                  <div className="source-hub-qr-frame is-trio">
                    <div className="source-hub-qr-box">
                      {qrLoading ? (
                        <Loader2 size={22} color="#242933" className="dock-mini-cover spinning" />
                      ) : wxSession?.qrDataUrl ? (
                        <img
                          src={wxSession.qrDataUrl}
                          alt="手机微信登录二维码"
                          style={{ width: 122, height: 122, objectFit: 'contain' }}
                        />
                      ) : (
                        <span style={{ color: '#475569', fontSize: 10.5, padding: 8, textAlign: 'center' }}>
                          微信二维码加载失败
                        </span>
                      )}
                      {expired && (
                        <div className="source-hub-qr-expired">
                          <button
                            className="primary-pill-btn"
                            style={{ padding: '5px 10px', fontSize: 11 }}
                            onClick={() => void initQr('qq')}
                          >
                            <RefreshCw size={11} />
                            刷新
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                <div className="source-hub-dual-qr-card">
                  <div className="source-hub-dual-qr-label is-qm">QQ音乐 App 扫码</div>
                  <div className="source-hub-qr-frame is-trio">
                    <div className="source-hub-qr-box">
                      {qrLoading ? (
                        <Loader2 size={22} color="#242933" className="dock-mini-cover spinning" />
                      ) : qmAppSession?.qrDataUrl ? (
                        <img
                          src={qmAppSession.qrDataUrl}
                          alt="QQ音乐 App 登录二维码"
                          style={{ width: 122, height: 122, objectFit: 'contain' }}
                        />
                      ) : (
                        <span style={{ color: '#475569', fontSize: 10.5, padding: 8, textAlign: 'center' }}>
                          QQ音乐码加载失败
                        </span>
                      )}
                      {expired && (
                        <div className="source-hub-qr-expired">
                          <button
                            className="primary-pill-btn"
                            style={{ padding: '5px 10px', fontSize: 11 }}
                            onClick={() => void initQr('qq')}
                          >
                            <RefreshCw size={11} />
                            刷新
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </div>

              <div className="source-hub-dual-qr-meta">
                <div className="source-hub-submeta">
                  {statusText || '支持手机 QQ / 微信 / QQ音乐 App 任一应用直接扫码登录'}
                </div>
                <p className="source-hub-hint" style={{ marginTop: 4 }}>
                  三个二维码同时在线，直接使用手机 QQ、微信或 QQ音乐 App 扫一扫即可登录并同步全部歌单与收藏。
                </p>
                <div className="source-hub-actions" style={{ marginTop: 12 }}>
                  <button
                    className="source-hub-btn primary"
                    onClick={() => void initQr('qq')}
                  >
                    <RefreshCw size={13} />
                    <span>刷新二维码</span>
                  </button>
                  <button
                    className="source-hub-btn"
                    disabled={fallbackBusy}
                    onClick={() => void handleWebFallback()}
                  >
                    <ExternalLink size={13} />
                    <span>{fallbackBusy ? '登录中...' : '全屏官网登录'}</span>
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div className="source-hub-content">
              <div className="source-hub-qr-frame">
                <div className="source-hub-qr-box">
                  {qrLoading ? (
                    <Loader2 size={28} color="#242933" className="dock-mini-cover spinning" />
                  ) : session?.qrDataUrl ? (
                    <img
                      src={session.qrDataUrl}
                      alt="登录二维码"
                      style={{ width: 162, height: 162, objectFit: 'contain' }}
                    />
                  ) : (
                    <span
                      style={{ color: '#475569', fontSize: 12, padding: 14, textAlign: 'center' }}
                    >
                      暂无法展示原生二维码
                    </span>
                  )}

                  {expired && (
                    <div className="source-hub-qr-expired">
                      <button
                        className="primary-pill-btn"
                        style={{ padding: '7px 14px', fontSize: 12 }}
                        onClick={() => void initQr(selectedSource as OnlineSource)}
                      >
                        <RefreshCw size={13} />
                        刷新二维码
                      </button>
                    </div>
                  )}
                </div>
              </div>

              <div className="source-hub-info">
                <span className="source-hub-status-chip">等待扫码认证</span>
                <div className="source-hub-nickname">扫码登录 {meta.label}</div>
                <div className="source-hub-submeta">{statusText}</div>
                <p className="source-hub-hint">
                  凭证仅通过 Windows DPAPI 加密留存本机，仅用于同步你的个人曲库与合法播放权限。
                </p>

                <div className="source-hub-actions">
                  <button
                    className="source-hub-btn primary"
                    onClick={() => void initQr(selectedSource as OnlineSource)}
                  >
                    <RefreshCw size={13} />
                    <span>刷新二维码</span>
                  </button>
                  <button
                    className="source-hub-btn"
                    disabled={fallbackBusy}
                    onClick={() => void handleWebFallback()}
                  >
                    <ExternalLink size={13} />
                    <span>{fallbackBusy ? '登录中...' : '全屏官网登录'}</span>
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
