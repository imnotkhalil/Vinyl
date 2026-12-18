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

  const setShowSettings = useAppStore((s) => s.setShowSettings)
  const toggleFullscreen = useAppStore((s) => s.toggleFullscreen)

  const [revealed, setRevealed] = useState(false)
  const hoveringRef = useRef(false)
  const lastPointerYRef = useRef(999)
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const isScanning = Boolean(scanProgress && !scanProgress.done)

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
        if (!hoveringRef.current && lastPointerYRef.current > 62) {
          setRevealed(false)
        }
      }, delayMs)
    }

    const onMouseMove = (e: MouseEvent) => {
      lastPointerYRef.current = e.clientY
      if (e.clientY <= 54) {
        cancelHide()
        setRevealed(true)
      } else if (e.clientY > 68) {
        hoveringRef.current = false
        scheduleHide(340)
      }
    }

    // Important on Windows Electron: moving onto -webkit-app-region: drag triggers document mouseleave
    // with clientY <= 54! Keep the bar pinned when cursor is at the top drag bar; only hide when leaving elsewhere.
    const onMouseLeave = (e: MouseEvent) => {
      if (e.clientY <= 56) {
        cancelHide()
        return
      }
      hoveringRef.current = false
      lastPointerYRef.current = 999
      scheduleHide(300)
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
          if (e.clientY <= 52) return
          hoveringRef.current = false
          lastPointerYRef.current = e.clientY
          if (hideTimerRef.current) clearTimeout(hideTimerRef.current)
          hideTimerRef.current = setTimeout(() => {
            if (!hoveringRef.current && lastPointerYRef.current > 62) {
              setRevealed(false)
            }
          }, 320)
        }}
      >
        <div className="titlebar-left no-drag">
          {isScanning && scanProgress && (
            <span style={{ fontSize: 11, color: 'rgba(255,255,255,0.68)', marginLeft: 6 }}>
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
            <PanelTop size={15} />
          </button>

          <button
            className="tb-icon-btn"
            onClick={() => setShowSettings(true)}
            title="设置与账号管理"
          >
            <Settings size={15} />
          </button>

          {!window.vinylAPI?.isMac && (
            <>
              <div
                style={{ width: 1, height: 14, background: 'rgba(255,255,255,0.16)', margin: '0 4px' }}
              />

              <button
                className="tb-icon-btn"
                onClick={() => void window.vinylAPI?.minimizeWindow()}
                title="最小化"
              >
                <Minus size={15} />
              </button>
              <button
                className="tb-icon-btn"
                onClick={() => void window.vinylAPI?.maximizeWindow()}
                title={isMaximized ? '还原' : '最大化'}
              >
                {isMaximized ? <Copy size={13} /> : <Square size={13} />}
              </button>
              <button
                className="tb-icon-btn close"
                onClick={() => void window.vinylAPI?.closeWindow()}
                title="关闭"
              >
                <X size={15} />
              </button>
            </>
          )}
        </div>
      </header>
    </>
  )
}
