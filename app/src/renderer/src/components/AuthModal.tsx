import React, { useCallback, useEffect, useRef, useState } from 'react'
import {
  Disc3,
  ExternalLink,
  FolderPlus,
  HardDrive,
  Loader2,
  LogOut,
  RefreshCw,
  Trash2,
  X
} from 'lucide-react'
import type { MusicSource, OnlineSource, QrLoginSession } from '../../../shared/types'
import { useAppStore } from '../store/useAppStore'
import { SOURCE_META } from './SourceSwitcherBar'
import { VinylLogo } from './VinylLogo'

const ORDERED_SOURCES: MusicSource[] = ['qq', 'netease', 'kugou', 'local']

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
  const [statusText, setStatusText] = useState('正在生成二维码...')
  const [qrLoading, setQrLoading] = useState(false)
  const [fallbackBusy, setFallbackBusy] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const [expired, setExpired] = useState(false)
  const pollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null)

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current) {
      clearInterval(pollTimerRef.current)
      pollTimerRef.current = null
    }
  }, [])

  const isOnline = selectedSource !== 'local'
  const onlineAuth = isOnline ? authStatuses[selectedSource as OnlineSource] : null
  const isLoggedIn = Boolean(onlineAuth?.loggedIn)

  const initQr = useCallback(
    async (target: OnlineSource) => {
      stopPolling()
      setQrLoading(true)
      setExpired(false)
      setSession(null)
      setStatusText('正在向平台请求登录二维码...')
      try {
        const qr = await window.vinylAPI.startQrLogin(target)
        setSession(qr)
        setStatusText(qr.message ?? '请使用手机客户端扫码登录')
        setQrLoading(false)

        pollTimerRef.current = setInterval(async () => {
          try {
            const res = await window.vinylAPI.pollQrLogin(target, qr.sessionId)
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
          }
        }, 1600)
      } catch (err) {
        setQrLoading(false)
        setExpired(true)
        setStatusText(err instanceof Error ? err.message : '原生二维码获取失败，可使用官方窗口登录')
      }
    },
    [closeSourceHub, refreshAuthStatuses, refreshSource, setActiveSource, showToast, stopPolling]
  )

  useEffect(() => {
    if (!showSourceHub || !isOnline || isLoggedIn) {
      stopPolling()
      return
    }
    void initQr(selectedSource as OnlineSource)
    return () => stopPolling()
  }, [showSourceHub, isOnline, isLoggedIn, selectedSource, initQr, stopPolling])

  if (!showSourceHub) return null

  const meta = SOURCE_META[selectedSource]

  const handleSelectSidebarSource = (src: MusicSource) => {
    setSourceHubTab(src)
    const connected = src === 'local' || Boolean(authStatuses[src]?.loggedIn)
    if (connected && src !== activeSource) {
      void setActiveSource(src)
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
                <h3>{selectedSource === 'local' ? '本地高解析曲库' : `连接至 ${meta.label}`}</h3>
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
                      <Disc3 size={36} />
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
                  已连接 · 个人云端曲库
                </span>
                <div className="source-hub-nickname">{onlineAuth.profile.nickname}</div>
                <div className="source-hub-submeta">
                  {meta.label} · UID {onlineAuth.profile.userId}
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
                  <button className="source-hub-btn danger" onClick={() => void handleLogout()}>
                    <LogOut size={14} />
                    <span>退出登录</span>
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
                    <span>{fallbackBusy ? '登录中...' : '官方窗口登录'}</span>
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
