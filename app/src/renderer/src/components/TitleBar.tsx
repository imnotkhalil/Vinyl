import React, { useEffect, useRef, useState } from 'react'
import {
  Maximize2,
  Minimize2,
  Minus,
  PanelTop,
  Settings,
  Square,
  Copy,
  X
} from 'lucide-react'
import { useAppStore } from '../store/useAppStore'

export const TitleBar: React.FC = () => {
  const scanProgress = useAppStore((s) => s.scanProgress)
  const isMaximized = useAppStore((s) => s.isMaximized)
  const isFullscreen = useAppStore((s) => s.isFullscreen)
  const isDynamicIslandOpen = useAppStore((s) => s.isDynamicIslandOpen)
  const availableUpdate = useAppStore((s) => s.availableUpdate)

  const setShowSettings = useAppStore((s) => s.setShowSettings)
  const setAvailableUpdate = useAppStore((s) => s.setAvailableUpdate)
  const toggleFullscreen = useAppStore((s) => s.toggleFullscreen)

  const [revealed, setRevealed] = useState(false)
  const hoveringRef = useRef(false)
  const lastPointerYRef = useRef(999)
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const isScanning = Boolean(scanProgress && !scanProgress.done)
  const availableUpdateVer =
    availableUpdate?.status === 'available' ? availableUpdate.latestVersion : null

  // Quietly check GitHub Releases (direct-first + Cloudflare Worker fallback) after startup settles
  useEffect(() => {
    let cancelled = false
    const timer = setTimeout(() => {
      void window.vinylAPI?.checkForUpdates?.(false).then((res) => {
        if (!cancelled && res) {
          setAvailableUpdate(res)
        }
      })
    }, 3500)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [setAvailableUpdate])

  useEffect(() => {
    const cancelHide = () => {
      if (hideTimerRef.current) {
        clearTimeout(hideTimerRef.current)
        hideTimerRef.current = null
      }
    }

    const scheduleHide = (delayMs: number) => {
      cancelHide()
      hideTimerRef.current = setTimeout(() => {
        if (!hoveringRef.current && lastPointerYRef.current > 46) {
          setRevealed(false)
        }
      }, delayMs)
    }

    const onMouseMove = (e: MouseEvent) => {
      lastPointerYRef.current = e.clientY
      if (e.clientY <= 38) {
        cancelHide()
        setRevealed(true)
      } else if (e.clientY > 48) {
        hoveringRef.current = false
        scheduleHide(260)
      }
    }

    // Important on Windows Electron: moving onto -webkit-app-region: drag triggers document mouseleave
    // with clientY <= 44! Keep the bar pinned when cursor is at the top drag bar; only hide when leaving elsewhere.
    const onMouseLeave = (e: MouseEvent) => {
      if (e.clientY <= 44) {
        cancelHide()
        return
      }
      hoveringRef.current = false
      lastPointerYRef.current = 999
      scheduleHide(260)
    }

    const onWindowBlur = () => {
      hoveringRef.current = false
      lastPointerYRef.current = 999
      scheduleHide(220)
    }

    window.addEventListener('mousemove', onMouseMove, { passive: true })
    document.addEventListener('mouseleave', onMouseLeave)
    window.addEventListener('blur', onWindowBlur)
    return () => {
      window.removeEventListener('mousemove', onMouseMove)
      document.removeEventListener('mouseleave', onMouseLeave)
      window.removeEventListener('blur', onWindowBlur)
      cancelHide()
    }
  }, [])

  const showBar = revealed || isScanning || (window.vinylAPI?.isMac && !isFullscreen)

  return (
    <>
      {/* Thin invisible top edge trigger strip */}
      <div
        className="titlebar-hover-zone"
        onMouseEnter={() => {
          hoveringRef.current = true
          lastPointerYRef.current = 0
          if (hideTimerRef.current) clearTimeout(hideTimerRef.current)
          setRevealed(true)
        }}
      />

      <header
        className={`titlebar ${showBar ? 'is-revealed' : 'is-hidden'}`}
        onMouseEnter={() => {
          hoveringRef.current = true
          lastPointerYRef.current = 0
          if (hideTimerRef.current) clearTimeout(hideTimerRef.current)
          setRevealed(true)
        }}
        onMouseLeave={(e) => {
          // Only unpin if cursor actually exited downward below the bar (not into drag region)
          if (e.clientY <= 44) return
          hoveringRef.current = false
          lastPointerYRef.current = e.clientY
          if (hideTimerRef.current) clearTimeout(hideTimerRef.current)
          hideTimerRef.current = setTimeout(() => {
            if (!hoveringRef.current && lastPointerYRef.current > 46) {
              setRevealed(false)
            }
          }, 240)
        }}
      >
        <div className="titlebar-left no-drag">
          {isScanning && scanProgress && (
            <span className="titlebar-scan-pill">
              扫描中 {scanProgress.scanned}/{scanProgress.total}
            </span>
          )}
        </div>

        <div className="titlebar-right no-drag">
          <button
            className={`tb-icon-btn ${isFullscreen ? 'active' : ''}`}
            onClick={() => void toggleFullscreen()}
            title={`${isFullscreen ? '退出全屏' : '全屏模式'} (${window.vinylAPI?.isMac ? '⌃⌘F' : 'F11'})`}
          >
            {isFullscreen ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
          </button>

          <button
            className={`tb-icon-btn ${isDynamicIslandOpen ? 'active' : ''}`}
            onClick={() => void window.vinylAPI?.toggleDynamicIsland()}
            title="屏幕顶部灵动岛悬浮条"
          >
            <PanelTop size={14.5} />
          </button>

          <button
            className="tb-icon-btn"
            style={{ position: 'relative' }}
            onClick={() => setShowSettings(true)}
            title={
              availableUpdateVer
                ? `设置与偏好（发现新版本 v${availableUpdateVer}）`
                : '设置与偏好'
            }
          >
            <Settings size={14.5} />
            {availableUpdateVer && <span className="tb-update-dot" aria-hidden="true" />}
          </button>

          {!window.vinylAPI?.isMac && (
            <>
              <div
                className="titlebar-ctrl-divider"
                style={{ margin: '0 4px' }}
                aria-hidden="true"
              />

              <button
                className="tb-icon-btn"
                onClick={() => void window.vinylAPI?.minimizeWindow()}
                title="最小化"
              >
                <Minus size={14.5} />
              </button>
              <button
                className="tb-icon-btn"
                onClick={() => void window.vinylAPI?.maximizeWindow()}
                title={isMaximized ? '还原' : '最大化'}
              >
                {isMaximized ? <Copy size={12.5} /> : <Square size={12.5} />}
              </button>
              <button
                className="tb-icon-btn close"
                onClick={() => void window.vinylAPI?.closeWindow()}
                title="关闭"
              >
                <X size={14.5} />
              </button>
            </>
          )}
        </div>
      </header>
    </>
  )
}
