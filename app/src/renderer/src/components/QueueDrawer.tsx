import React, { useEffect, useState } from 'react'
import { Disc3, Trash2, X } from 'lucide-react'
import { useAppStore } from '../store/useAppStore'
import { formatDuration } from '../utils/formatTime'
import { CoverArt } from './CoverArt'
import { LiveEqualizerBars } from './LiveEqualizerBars'

export const QueueDrawer: React.FC = () => {
  const show = useAppStore((s) => s.showQueueDrawer)
  const queue = useAppStore((s) => s.queue)
  const queueIndex = useAppStore((s) => s.queueIndex)
  const isPlaying = useAppStore((s) => s.isPlaying)
  const setShowQueueDrawer = useAppStore((s) => s.setShowQueueDrawer)
  const playTrackList = useAppStore((s) => s.playTrackList)
  const removeQueueIndex = useAppStore((s) => s.removeQueueIndex)
  const clearQueue = useAppStore((s) => s.clearQueue)

  const [mounted, setMounted] = useState(show)
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    if (show) {
      setMounted(true)
      const raf1 = requestAnimationFrame(() => {
        requestAnimationFrame(() => setVisible(true))
      })
      return () => cancelAnimationFrame(raf1)
    } else {
      setVisible(false)
      const timer = setTimeout(() => setMounted(false), 320)
      return () => clearTimeout(timer)
    }
  }, [show])

  if (!mounted) return null

  return (
    <div
      className={`drawer-backdrop queue-drawer-backdrop ${visible ? 'open' : ''}`}
      onClick={() => setShowQueueDrawer(false)}
    >
      <div
        className={`queue-drawer ${visible ? 'open' : ''}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="queue-drawer-header">
          <div>
            <h3 className="queue-drawer-title">播放队列</h3>
            <span className="queue-drawer-sub">共 {queue.length} 首曲目</span>
          </div>
          <div className="queue-drawer-head-actions">
            {queue.length > 0 && (
              <button
                type="button"
                className="queue-clear-btn"
                onClick={clearQueue}
                title="清空播放队列"
              >
                <Trash2 size={12.5} />
                <span>清空</span>
              </button>
            )}
            <button
              type="button"
              className="glass-circle-btn queue-close-btn"
              onClick={() => setShowQueueDrawer(false)}
              title="关闭播放队列"
            >
              <X size={15} />
            </button>
          </div>
        </div>

        {queue.length === 0 ? (
          <div className="queue-drawer-empty">
            <div className="onboarding-icon is-compact" aria-hidden="true">
              <Disc3 size={22} strokeWidth={1.6} />
            </div>
            <div className="queue-empty-title">播放队列为空</div>
            <div className="queue-empty-sub">从唱片架、探索或搜索中选择任意曲目即可开始聆听</div>
          </div>
        ) : (
          <div className="queue-drawer-list">
            {queue.map((track, idx) => {
              const active = idx === queueIndex
              return (
                <div
                  key={`${track.id}-${idx}`}
                  role="button"
                  tabIndex={0}
                  className={`queue-item-row ${active ? 'active' : ''}`}
                  onClick={() => void playTrackList(queue, idx, false)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      void playTrackList(queue, idx, false)
                    }
                  }}
                >
                  <div className="queue-item-cover">
                    <CoverArt src={track.coverUrl} alt={track.title} thumb />
                  </div>
                  <div className="queue-item-meta">
                    <div className="queue-item-title">{track.title}</div>
                    <div className="queue-item-artist">{track.artist}</div>
                  </div>
                  {active && (
                    <LiveEqualizerBars playing={isPlaying} size="sm" className="queue-item-eq" />
                  )}
                  <span className="queue-item-dur">{formatDuration(track.duration)}</span>
                  <button
                    type="button"
                    className="queue-item-remove"
                    onClick={(e) => {
                      e.stopPropagation()
                      removeQueueIndex(idx)
                    }}
                    title={`从队列中移出「${track.title}」`}
                    aria-label={`移出 ${track.title}`}
                  >
                    <X size={13} />
                  </button>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
