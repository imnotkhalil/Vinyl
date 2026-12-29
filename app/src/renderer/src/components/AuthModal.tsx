import React, { useCallback, useEffect, useRef, useState } from 'react'
import {
  Check,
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
  Smartphone,
  Trash2,
  User,
  X
} from 'lucide-react'
import type {
  AuthUserProfile,
  CustomSourceProtocol,
  MusicSource,
  OnlineSource,
  QrLoginSession
} from '../../../shared/types'
import { useAppStore } from '../store/useAppStore'
import { SourceBrandLogo } from './SourceBrandLogo'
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

const QR_SUPPORTED_SOURCES = new Set<OnlineSource>([
  'qq',
  'netease',
  'kugou',
  'kugou_lite',
  'qishui',
  'bodian'
])

const WEB_LOGIN_COPY: Partial<
  Record<OnlineSource, { badge: string; title: string; subtitle: string; note: string }>
> = {
  spotify: {
    badge: '系统浏览器 OAuth 2.0 授权',
    title: '登录 Spotify',
    subtitle: '将在系统默认浏览器中打开 Spotify 官方授权页，无需重复输入密码，同意后自动回调并同步歌单、喜欢与专辑。',
    note: '提示：支持个人 / Family Premium 完整音频播放，令牌仅使用 Windows DPAPI 加密存于本机。'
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
  const [statusText, setStatusText] = useState('正在生成二维码...')
  const [qrLoading, setQrLoading] = useState(false)
  const [fallbackBusySource, setFallbackBusySource] = useState<OnlineSource | null>(null)
  const [syncing, setSyncing] = useState(false)
  const [expired, setExpired] = useState(false)
  const [loginStage, setLoginStage] = useState<
    'waiting' | 'scanned' | 'connecting' | 'welcome' | 'exiting'
  >('waiting')
  const [welcomeProfile, setWelcomeProfile] = useState<{
    source: OnlineSource
    profile?: AuthUserProfile
  } | null>(null)
  const pollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const celebrateTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const celebratingRef = useRef(false)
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

  const runLoginCelebration = useCallback(
    async (target: OnlineSource, initialProfile?: AuthUserProfile) => {
      celebratingRef.current = true
      stopPolling()
      setLoginStage('connecting')
      setStatusText('正在连接账号...')
      try {
        await refreshAuthStatuses()
        const latestProfile =
          useAppStore.getState().authStatuses[target]?.profile ?? initialProfile
        await setActiveSource(target)
        void refreshSource(target)
        setWelcomeProfile({ source: target, profile: latestProfile })
        setLoginStage('welcome')
        if (celebrateTimerRef.current) clearTimeout(celebrateTimerRef.current)
        celebrateTimerRef.current = setTimeout(() => {
          setLoginStage('exiting')
          celebrateTimerRef.current = setTimeout(() => {
            celebratingRef.current = false
            setLoginStage('waiting')
            setWelcomeProfile(null)
            closeSourceHub()
          }, 320)
        }, 1150)
      } catch {
        celebratingRef.current = false
        setLoginStage('waiting')
        setWelcomeProfile(null)
        closeSourceHub()
      }
    },
    [closeSourceHub, refreshAuthStatuses, refreshSource, setActiveSource, stopPolling]
  )

  const initQr = useCallback(
    async (target: OnlineSource) => {
      stopPolling()
      const gen = ++qrGenRef.current
      pollInFlightRef.current = false
      setQrLoading(true)
      setExpired(false)
      setLoginStage('waiting')
      setWelcomeProfile(null)
      setSession(null)
      setWxSession(null)
      setStatusText(
        target === 'qq'
          ? '正在同时生成 QQ 与微信登录二维码...'
          : '正在向平台请求登录二维码...'
      )
      try {
        if (target === 'qq') {
          const [qqRes, wxRes] = await Promise.allSettled([
            window.vinylAPI.startQrLogin('qq', 'qq'),
            window.vinylAPI.startQrLogin('qq', 'wechat')
          ])
          if (gen !== qrGenRef.current) return
          const qqQr = qqRes.status === 'fulfilled' ? qqRes.value : null
          const wxQr = wxRes.status === 'fulfilled' ? wxRes.value : null
          if (!qqQr && !wxQr) {
            throw new Error('二维码暂不可用，请点击下方全屏官网登录')
          }
          setSession(qqQr)
          setWxSession(wxQr)
          setStatusText('支持手机 QQ 或微信直接扫码登录')
          setQrLoading(false)

          let qqAlive = Boolean(qqQr)
          let wxAlive = Boolean(wxQr)

          pollTimerRef.current = setInterval(async () => {
            if (pollInFlightRef.current || gen !== qrGenRef.current) return
            pollInFlightRef.current = true
            try {
              const tasks: Array<
                Promise<{
                  kind: 'qq' | 'wechat'
                  res: Awaited<ReturnType<typeof window.vinylAPI.pollQrLogin>>
                }>
              > = []
              if (qqQr && qqAlive) {
                tasks.push(
                  window.vinylAPI
                    .pollQrLogin('qq', qqQr.sessionId)
                    .then((res) => ({ kind: 'qq', res }))
                )
              }
              if (wxQr && wxAlive) {
                tasks.push(
                  window.vinylAPI
                    .pollQrLogin('qq', wxQr.sessionId)
                    .then((res) => ({ kind: 'wechat', res }))
                )
              }
              const settled = await Promise.allSettled(tasks)
              if (gen !== qrGenRef.current) return
              for (const item of settled) {
                if (item.status !== 'fulfilled') continue
                const { kind, res } = item.value
                if (res.status === 'confirmed') {
                  await runLoginCelebration('qq', res.profile)
                  return
                }
                if (res.status === 'scanned') {
                  setLoginStage('scanned')
                  setStatusText(res.message || '扫码成功！请在手机上确认。')
                } else if (res.status === 'expired' || res.status === 'error') {
                  if (kind === 'qq') qqAlive = false
                  else wxAlive = false
                  if (res.status === 'error' && res.message) {
                    setStatusText(res.message)
                  }
                }
              }
              if (!qqAlive && !wxAlive) {
                setLoginStage('waiting')
                setExpired(true)
                setStatusText('二维码已过期，请点击刷新')
                stopPolling()
              }
            } finally {
              pollInFlightRef.current = false
            }
          }, 1400)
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
            if (res.status === 'scanned') {
              setLoginStage('scanned')
              setStatusText(res.message || '扫码成功！请在手机上确认。')
            } else if (res.status === 'expired' || res.status === 'error') {
              setLoginStage('waiting')
              setStatusText(res.message)
              setExpired(true)
              stopPolling()
            } else if (res.status === 'confirmed') {
              await runLoginCelebration(target, res.profile)
            } else if (res.message) {
              setStatusText(res.message)
            }
          } catch {
            // keep polling unless expired
          } finally {
            pollInFlightRef.current = false
          }
        }, 1400)
      } catch (err) {
        if (gen !== qrGenRef.current) return
        setQrLoading(false)
        setExpired(true)
        setStatusText(err instanceof Error ? err.message : '原生二维码获取失败，可使用全屏官网登录')
      }
    },
    [runLoginCelebration, stopPolling]
  )

  useEffect(() => {
    if (celebratingRef.current) return
    if (!showSourceHub || !isOnline || isLoggedIn || !supportsQr) {
      qrGenRef.current += 1
      stopPolling()
      setSession(null)
      setWxSession(null)
      setStatusText('')
      setQrLoading(false)
      setExpired(false)
      setLoginStage('waiting')
      return
    }
    void initQr(selectedSource as OnlineSource)
    return () => {
      qrGenRef.current += 1
      stopPolling()
    }
  }, [showSourceHub, isOnline, isLoggedIn, supportsQr, selectedSource, initQr, stopPolling])

  useEffect(() => {
    return () => {
      if (celebrateTimerRef.current) clearTimeout(celebrateTimerRef.current)
    }
  }, [])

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

  const [rendered, setRendered] = useState(showSourceHub)
  const [isClosing, setIsClosing] = useState(false)

  useEffect(() => {
    if (showSourceHub) {
      setRendered(true)
      setIsClosing(false)
      return undefined
    }
    if (!rendered) return undefined
    setIsClosing(true)
    const timer = window.setTimeout(() => {
      setRendered(false)
      setIsClosing(false)
    }, 290)
    return () => window.clearTimeout(timer)
  }, [showSourceHub, rendered])

  if (!rendered) return null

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
      setEditingCustom(false)
      await runLoginCelebration('custom', {
        userId: baseUrl,
        nickname: customName.trim() || '自定义音源'
      })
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
    setFallbackBusySource(target)
    try {
      const auth = await window.vinylAPI.openWebLoginFallback(target)
      await runLoginCelebration(target, auth?.profile)
    } catch (err) {
      setStatusText(err instanceof Error ? err.message : '官方窗口登录未完成')
    } finally {
      setFallbackBusySource((cur) => (cur === target ? null : cur))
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
        await refreshAuthStatuses()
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

  const welcomeMeta = welcomeProfile ? SOURCE_META[welcomeProfile.source] : meta
  const isCelebrating = loginStage === 'welcome' || loginStage === 'exiting'
  const isHubExiting = isClosing || loginStage === 'exiting'

  return (
    <div
      className={`modal-backdrop source-hub-backdrop ${isHubExiting ? 'is-exiting' : ''}`}
      onClick={() => {
        if (!isCelebrating && !isHubExiting) closeSourceHub()
      }}
    >
      <div
        className={`source-hub-modal ${isCelebrating ? 'is-celebrating' : ''} ${
          isHubExiting ? 'is-exiting' : ''
        }`}
        style={{ '--hub-glow': meta.glowColor, '--hub-ring': meta.ringColor } as React.CSSProperties}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Full-Modal Brand-Gradient Celebration Overlay (Folia-inspired Welcome Back) */}
        {isCelebrating && welcomeProfile && (
          <div
            className="source-hub-welcome-stage"
            style={{ background: welcomeMeta.badgeBg }}
          >
            <div className="source-hub-welcome-watermark" aria-hidden="true">
              <SourceBrandLogo source={welcomeProfile.source} size={180} shape="squircle" />
            </div>
            <div className="source-hub-welcome-rings" aria-hidden="true" />
            <div className="source-hub-welcome-hero">
              <div className="source-hub-welcome-avatar-wrap">
                {welcomeProfile.profile?.avatarUrl ? (
                  <img
                    src={welcomeProfile.profile.avatarUrl}
                    alt={welcomeProfile.profile.nickname}
                    className="source-hub-welcome-avatar"
                  />
                ) : (
                  <div className="source-hub-welcome-avatar is-fallback">
                    <User size={34} strokeWidth={1.6} />
                  </div>
                )}
                <span className="source-hub-welcome-check">
                  <Check size={13} strokeWidth={3} />
                </span>
              </div>
              <div className="source-hub-welcome-copy">
                <div className="source-hub-welcome-kicker">欢迎回来</div>
                <div className="source-hub-welcome-name">
                  {welcomeProfile.profile?.nickname || `${welcomeMeta.label} 用户`}
                </div>
              </div>
            </div>
          </div>
        )}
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
                <span className="source-hub-nav-icon">
                  <SourceBrandLogo source={src} size={28} shape="squircle" />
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
              <span className="source-hub-header-badge">
                <SourceBrandLogo source={selectedSource} size={30} shape="squircle" />
              </span>
              <div>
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
                  <span className="source-hub-profile-badge">
                    <SourceBrandLogo source={selectedSource} size={24} shape="circle" />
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
                      if (await pickAndAddLocalFolder()) await setActiveSource('local')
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
                  <span className="source-hub-profile-badge">
                    <SourceBrandLogo source={selectedSource} size={24} shape="circle" />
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
            <div className="source-hub-content" key={`web-${selectedSource}`}>
              <div className={`source-hub-vinyl-stage is-brand-anim is-src-${selectedSource}`}>
                <div className="source-hub-vinyl-grooves spinning-slow" aria-hidden="true" />
                {selectedSource === 'spotify' && (
                  <div className="source-brand-fx-arcs" aria-hidden="true">
                    <span />
                    <span />
                    <span />
                  </div>
                )}
                {selectedSource === 'qishui' && (
                  <div className="source-brand-fx-bubbles" aria-hidden="true">
                    <span />
                    <span />
                    <span />
                    <span />
                    <span />
                  </div>
                )}
                {selectedSource === 'bodian' && (
                  <div className="source-brand-fx-dots" aria-hidden="true">
                    <span />
                    <span />
                    <span />
                  </div>
                )}
                {selectedSource === 'apple' && (
                  <div className="source-brand-fx-prism" aria-hidden="true" />
                )}
                <div className="source-hub-profile-avatar-wrap">
                  <div
                    className={`source-hub-profile-avatar source-hub-profile-avatar-fallback is-brand-emblem ${
                      fallbackBusySource === selectedSource ? 'is-pulsing' : ''
                    }`}
                  >
                    <SourceBrandLogo source={selectedSource} size={76} shape="squircle" />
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
                  {window.vinylAPI?.isMac
                    ? '登录凭证由 macOS 钥匙串保护。系统加密不可用时，仅在本次运行中保留。'
                    : WEB_LOGIN_COPY[selectedSource as OnlineSource]?.note ||
                      '凭证仅通过 Windows DPAPI 加密留存本机，仅用于同步你的个人曲库与合法播放权限。'}
                </p>

                <div className="source-hub-actions">
                  <button
                    className="source-hub-btn primary"
                    disabled={
                      fallbackBusySource === selectedSource &&
                      selectedSource !== 'apple' &&
                      selectedSource !== 'spotify'
                    }
                    onClick={() => void handleWebFallback()}
                  >
                    {fallbackBusySource === selectedSource ? (
                      <Loader2 size={14} className="dock-mini-cover spinning" />
                    ) : (
                      <ExternalLink size={14} />
                    )}
                    <span>
                      {fallbackBusySource === selectedSource
                        ? selectedSource === 'apple'
                          ? '登录中（点击置顶窗口）'
                          : selectedSource === 'spotify'
                            ? '等待浏览器授权（点击重试）'
                            : '等待全屏官网登录...'
                        : selectedSource === 'spotify'
                          ? '在系统浏览器中授权登录'
                          : '全屏打开官网登录'}
                    </span>
                  </button>
                </div>
              </div>
            </div>
          ) : selectedSource === 'qq' && loginStage === 'waiting' ? (
            <div className="source-hub-dual-qr source-hub-stage-copy" key="qq-dual-qr">
              <div className="source-hub-dual-qr-row">
                <div className="source-hub-dual-qr-card">
                  <div className="source-hub-dual-qr-label is-qq">手机 QQ 扫码</div>
                  <div className="source-hub-qr-frame is-src-qq">
                    <div className="source-hub-qr-box">
                      {qrLoading ? (
                        <Loader2 size={26} color="#242933" className="dock-mini-cover spinning" />
                      ) : session?.qrDataUrl ? (
                        <>
                          <img
                            src={session.qrDataUrl}
                            alt="手机 QQ 登录二维码"
                            style={{ width: 148, height: 148, objectFit: 'contain' }}
                          />
                          {!expired && <span className="source-hub-qr-beam is-qq" aria-hidden="true" />}
                        </>
                      ) : (
                        <span
                          style={{
                            color: '#475569',
                            fontSize: 11,
                            padding: 10,
                            textAlign: 'center'
                          }}
                        >
                          QQ 二维码加载失败
                        </span>
                      )}
                      {expired && (
                        <div className="source-hub-qr-expired">
                          <button
                            className="primary-pill-btn"
                            style={{ padding: '6px 12px', fontSize: 11.5 }}
                            onClick={() => void initQr('qq')}
                          >
                            <RefreshCw size={12} />
                            刷新
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                <div className="source-hub-dual-qr-card">
                  <div className="source-hub-dual-qr-label is-wx">手机微信扫码</div>
                  <div className="source-hub-qr-frame is-src-wx">
                    <div className="source-hub-qr-box">
                      {qrLoading ? (
                        <Loader2 size={26} color="#242933" className="dock-mini-cover spinning" />
                      ) : wxSession?.qrDataUrl ? (
                        <>
                          <img
                            src={wxSession.qrDataUrl}
                            alt="手机微信登录二维码"
                            style={{ width: 148, height: 148, objectFit: 'contain' }}
                          />
                          {!expired && <span className="source-hub-qr-beam is-wx" aria-hidden="true" />}
                        </>
                      ) : (
                        <span
                          style={{
                            color: '#475569',
                            fontSize: 11,
                            padding: 10,
                            textAlign: 'center'
                          }}
                        >
                          微信二维码加载失败
                        </span>
                      )}
                      {expired && (
                        <div className="source-hub-qr-expired">
                          <button
                            className="primary-pill-btn"
                            style={{ padding: '6px 12px', fontSize: 11.5 }}
                            onClick={() => void initQr('qq')}
                          >
                            <RefreshCw size={12} />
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
                  {statusText || '支持手机 QQ 或微信直接扫码登录'}
                </div>
                <p className="source-hub-hint" style={{ marginTop: 4 }}>
                  两个二维码同时在线，直接使用手机 QQ 或微信扫一扫即可登录并同步全部歌单与收藏。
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
                    disabled={fallbackBusySource === 'qq'}
                    onClick={() => void handleWebFallback()}
                  >
                    <ExternalLink size={13} />
                    <span>{fallbackBusySource === 'qq' ? '登录中...' : '全屏官网登录'}</span>
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div className="source-hub-content source-hub-qr-stage" key={`qr-${selectedSource}`}>
              <div className={`source-hub-qr-frame is-choreographed is-src-${selectedSource}`}>
                {loginStage === 'scanned' ? (
                  <div
                    className={`source-hub-stage-card is-scanned is-src-${selectedSource}`}
                    style={{ background: meta.badgeBg, color: meta.badgeColor }}
                  >
                    {selectedSource === 'kugou' ? (
                      <span className="source-brand-fx-bars" aria-hidden="true">
                        <i />
                        <i />
                        <i />
                        <i />
                        <i />
                      </span>
                    ) : (
                      <>
                        <span className="source-hub-sonar r1" aria-hidden="true" />
                        <span className="source-hub-sonar r2" aria-hidden="true" />
                        <span className="source-hub-sonar r3" aria-hidden="true" />
                      </>
                    )}
                    <Smartphone size={36} strokeWidth={1.6} className="source-hub-stage-icon" />
                  </div>
                ) : loginStage === 'connecting' ? (
                  <div
                    className={`source-hub-stage-card is-connecting is-src-${selectedSource}`}
                    style={{ background: meta.badgeBg, color: meta.badgeColor }}
                  >
                    <span className="source-hub-connect-ring" aria-hidden="true" />
                    <User size={32} strokeWidth={1.7} className="source-hub-stage-icon" />
                  </div>
                ) : (
                  <div className="source-hub-qr-box">
                    {qrLoading ? (
                      <Loader2 size={28} color="#242933" className="dock-mini-cover spinning" />
                    ) : session?.qrDataUrl ? (
                      <>
                        <img
                          src={session.qrDataUrl}
                          alt="登录二维码"
                          style={{ width: 170, height: 170, objectFit: 'contain' }}
                        />
                        {!expired && (
                          <span
                            className={`source-hub-qr-beam is-${selectedSource}`}
                            aria-hidden="true"
                          />
                        )}
                      </>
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
                )}
              </div>

              <div className="source-hub-info">
                <div key={loginStage} className="source-hub-stage-copy">
                  <div className="source-hub-nickname is-qr-headline">
                    {loginStage === 'scanned'
                      ? '扫码成功！请在手机上确认。'
                      : loginStage === 'connecting'
                        ? '正在连接账号...'
                        : `使用 ${meta.label} App 扫一扫`}
                  </div>
                  <div className="source-hub-submeta">
                    {loginStage === 'scanned'
                      ? '请在手机端点击「确认登录」以同步你的云端曲库'
                      : loginStage === 'connecting'
                        ? '正在验证登录态并准备同步歌单与专辑...'
                        : statusText}
                  </div>
                </div>

                {/* 3-Step Animated Auth Progress Indicator (Scan -> Confirm -> Connect) */}
                <div className="source-hub-stepper" aria-hidden="true">
                  <span
                    className={`source-hub-step-dot ${
                      loginStage === 'waiting' ? 'is-active' : 'is-done'
                    }`}
                    style={
                      loginStage !== 'waiting'
                        ? { background: meta.badgeBg, color: meta.badgeColor }
                        : undefined
                    }
                  >
                    {loginStage === 'waiting' ? (
                      <Smartphone size={11} />
                    ) : (
                      <Check size={11} strokeWidth={3} />
                    )}
                  </span>
                  <span
                    className={`source-hub-step-line ${
                      loginStage !== 'waiting' ? 'is-lit' : ''
                    }`}
                  />
                  <span
                    className={`source-hub-step-dot ${
                      loginStage === 'scanned'
                        ? 'is-active'
                        : loginStage === 'connecting'
                          ? 'is-done'
                          : ''
                    }`}
                    style={
                      loginStage === 'scanned' || loginStage === 'connecting'
                        ? { background: meta.badgeBg, color: meta.badgeColor }
                        : undefined
                    }
                  >
                    {loginStage === 'connecting' ? (
                      <Check size={11} strokeWidth={3} />
                    ) : (
                      <Smartphone size={11} />
                    )}
                  </span>
                  <span
                    className={`source-hub-step-line ${
                      loginStage === 'connecting' ? 'is-lit' : ''
                    }`}
                  />
                  <span
                    className={`source-hub-step-dot ${
                      loginStage === 'connecting' ? 'is-active' : ''
                    }`}
                    style={
                      loginStage === 'connecting'
                        ? { background: meta.badgeBg, color: meta.badgeColor }
                        : undefined
                    }
                  >
                    <User size={11} />
                  </span>
                </div>

                {loginStage === 'waiting' && (
                  <div className="source-hub-actions">
                    <button
                      className="source-hub-btn primary"
                      onClick={() => void initQr(selectedSource as OnlineSource)}
                    >
                      <RefreshCw size={13} />
                      <span>刷新二维码</span>
                    </button>
                    {selectedSource !== 'bodian' &&
                      selectedSource !== 'kugou' &&
                      selectedSource !== 'kugou_lite' && (
                      <button
                        className="source-hub-btn"
                        disabled={fallbackBusySource === selectedSource}
                        onClick={() => void handleWebFallback()}
                      >
                        <ExternalLink size={13} />
                        <span>
                          {fallbackBusySource === selectedSource ? '登录中...' : '全屏官网登录'}
                        </span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
