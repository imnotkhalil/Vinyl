import React, { useEffect, useState } from 'react'
import { Maximize2, Pause, Play, SkipBack, SkipForward, X } from 'lucide-react'
import { DEFAULT_PALETTE, type PlayerSnapshot } from '../../../shared/types'
import { VinylDisc } from './VinylDisc'

export const MiniWidget: React.FC = () => {
  const [snapshot, setSnapshot] = useState<PlayerSnapshot>({
    track: null,
    isPlaying: false,
    currentTime: 0,
    duration: 0,
    vinylMaterial: 'tinted',
    palette: DEFAULT_PALETTE
  })
  const [hovered, setHovered] = useState(false)
  const [sizeState, setSizeState] = useState(() => {
    const initial = Math.max(140, Math.min(360, Math.round((window.innerWidth || 260) - 40)))
    return { committedSize: initial, previewSize: initial, resizing: false }
  })

  useEffect(() => {
    if (!window.vinylAPI) return
    void window.vinylAPI.getPlayerSnapshot().then(setSnapshot)
    const unsubSnap = window.vinylAPI.onPlayerSnapshot((snap) => setSnapshot(snap))
    const unsubSize = window.vinylAPI.onMiniSizeSync((payload) => {
      setSizeState(payload)
    })
    return () => {
      unsubSnap()
      unsubSize()
    }
  }, [])

  const track = snapshot.track
  const scaleRatio = sizeState.resizing
    ? sizeState.previewSize / Math.max(1, sizeState.committedSize)
    : 1

  return (
    <div
      className="mini-cd-root"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      style={
        {
          width: '100vw',
          height: '100vh',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: 20,
          background: 'transparent',
          overflow: 'hidden',
          WebkitAppRegion: 'drag'
        } as React.CSSProperties
      }
    >
      {/* Seamless Borderless Vinyl Disc matching Player view, GPU-scaled during live resize for 120fps zero-stutter */}
      <div
        className="mini-cd-shell"
        style={{
          position: 'relative',
          width: sizeState.committedSize,
          height: sizeState.committedSize,
          flexShrink: 0,
          borderRadius: '50%',
          transform: sizeState.resizing ? `scale(${scaleRatio.toFixed(4)})` : 'none',
          transformOrigin: 'center center',
          willChange: sizeState.resizing ? 'transform' : 'auto',
          filter: 'drop-shadow(0 8px 14px rgba(0, 0, 0, 0.44))'
        }}
      >
        <VinylDisc
          track={track}
          isPlaying={snapshot.isPlaying}
          material={snapshot.vinylMaterial}
          palette={snapshot.palette}
          compact
          centerCoverUrl={track?.coverUrl ?? null}
          frameless
        />

        {/* Hover Crystal Glass Controls Overlay (drags freely anywhere outside buttons!) */}
        <div
          style={
            {
              position: 'absolute',
              inset: 0,
              borderRadius: '50%',
              background:
                'radial-gradient(circle, rgba(12, 16, 24, 0.64) 0%, rgba(10, 13, 20, 0.5) 100%)',
              backdropFilter: 'blur(8px) saturate(165%)',
              WebkitBackdropFilter: 'blur(8px) saturate(165%)',
              boxShadow: 'inset 0 0 0 1px rgba(255, 255, 255, 0.22)',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '6%',
              padding: '10%',
              opacity: hovered ? 1 : 0,
              transition: 'opacity 0.22s cubic-bezier(0.22, 1, 0.36, 1)',
              pointerEvents: hovered ? 'auto' : 'none',
              WebkitAppRegion: 'drag'
            } as React.CSSProperties
          }
        >
          <div className="no-drag" style={{ display: 'flex', gap: 6 }}>
            <button
              className="tb-icon-btn"
              style={{ borderRadius: '999px' }}
              onClick={() => window.vinylAPI?.sendRemoteCommand('openMain')}
              title="回到主窗口"
            >
              <Maximize2 size={13} />
            </button>
            <button
              className="tb-icon-btn close"
              style={{ borderRadius: '999px' }}
              onClick={() => void window.vinylAPI?.toggleMiniWidget()}
              title="关闭挂件"
            >
              <X size={13} />
            </button>
          </div>

          <div
            style={{
              fontSize: 'clamp(10.5px, 6.2vmin, 13.5px)',
              fontWeight: 600,
              letterSpacing: '-0.01em',
              maxWidth: '82%',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
              textAlign: 'center',
              color: '#f8fafc',
              textShadow: '0 1px 6px rgba(0,0,0,0.48)',
              pointerEvents: 'none'
            }}
          >
            {track?.title ?? '未在播放'}
          </div>

          <div className="no-drag" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <button
              className="tb-icon-btn"
              style={{ borderRadius: '999px' }}
              onClick={() => window.vinylAPI?.sendRemoteCommand('prev')}
              title="上一曲"
            >
              <SkipBack size={15} />
            </button>
            <button
              onClick={() => window.vinylAPI?.sendRemoteCommand('toggle')}
              title={snapshot.isPlaying ? '暂停' : '播放'}
              style={{
                width: 'clamp(30px, 19vmin, 42px)',
                height: 'clamp(30px, 19vmin, 42px)',
                borderRadius: '50%',
                background: 'linear-gradient(155deg, #ffffff 0%, #e2e8f0 100%)',
                color: '#0f172a',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                boxShadow:
                  '0 6px 16px rgba(0, 0, 0, 0.36), inset 0 1px 0 rgba(255, 255, 255, 0.95)'
              }}
            >
              {snapshot.isPlaying ? (
                <Pause size={16} fill="currentColor" />
              ) : (
                <Play size={16} fill="currentColor" style={{ marginLeft: 2 }} />
              )}
            </button>
            <button
              className="tb-icon-btn"
              style={{ borderRadius: '999px' }}
              onClick={() => window.vinylAPI?.sendRemoteCommand('next')}
              title="下一曲"
            >
              <SkipForward size={15} />
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
